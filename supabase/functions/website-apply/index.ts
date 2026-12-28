// The apply form on every job page posts here. This function checks the
// application and forwards it, CV included, to Atleable, which puts it in the
// job's pipeline (Applied stage). Applications never go to Workable.
//
// Browser → website-apply (this function, public) → Atleable
//   POST https://aw-ats-458449481561.europe-west1.run.app/api/website/applications
//   with the header X-Website-Key, which never reaches the browser.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   ATLEABLE_WEBSITE_KEY   the key Atleable expects in X-Website-Key (required)
//   ATLEABLE_APPLY_URL     optional, to point at another Atleable address
//   TURNSTILE_SECRET       Cloudflare Turnstile secret key (required in practice):
//                          every application must carry a Turnstile token from
//                          the job page's hidden widget (action "apply"), and with
//                          this secret set the token is checked with Cloudflare
// Deploy with JWT verification off, because candidates are not signed in:
//   supabase functions deploy website-apply --no-verify-jwt
import {
  cleanText, clientIp, corsFor, fileLooksLike, isEmail, looksLikeName, originAllowed, overLimit, serviceClient, tooMany, turnstileOk,
} from "../_shared/security.ts";

const ATLEABLE_URL = Deno.env.get("ATLEABLE_APPLY_URL") ||
  "https://aw-ats-458449481561.europe-west1.run.app/api/website/applications";
const MAX_CV = 10 * 1024 * 1024;
const CV_TYPES = /\.(pdf|docx?)$/i;
const MAX_ANSWERS = 200_000;    // characters of questionnaire answers (JSON)

// Screening answers arrive as JSON: keep only plain text values, trimmed and cut to size.
function cleanAnswers(raw: string): string | null {
  if (!raw) return "";
  if (raw.length > MAX_ANSWERS) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 4) return null;
    if (typeof v === "string") return cleanText(v, 5000, true);   // a paragraph answer: 5,000 at most
    if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => walk(x, depth + 1));
    if (typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 50)) out[cleanText(k, 200)] = walk(x, depth + 1);
      return out;
    }
    return null;
  };
  return JSON.stringify(walk(data, 0));
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  const fail = (status: number, error: string, field?: string) => reply(status, field ? { error, field } : { error });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail(405, "Use POST.");
  const origin = req.headers.get("Origin");
  if (origin && !originAllowed(origin)) return fail(403, "Applications are only accepted from atleanworld.com.");
  if (Number(req.headers.get("content-length") || 0) > MAX_CV + 1024 * 1024) {
    return fail(413, "Your CV is larger than 10 MB. Please send a smaller file.", "cv");
  }

  // ---- rate limits per visitor (IP address): a few applications a few minutes apart is plenty
  const db = serviceClient();
  const ip = clientIp(req);
  const ipLimit = await overLimit(db, [
    { bucket: "apply-ip-10m", key: ip, max: 5, seconds: 600 },
    { bucket: "apply-ip-day", key: ip, max: 30, seconds: 86400 },
  ]);
  if (ipLimit) return tooMany(cors, ipLimit, "You have sent several applications in a short time. Please wait a few minutes and try again.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "The form could not be read. Please try again.");
  }
  const text = (name: string, max = 500) => cleanText(form.get(name), max);

  // Bots fill in every field, people never see this one.
  if (text("website")) return reply(201, { created: true });

  // ---- basic checks (Atleable checks again and has the final say)
  const jobId = text("job_id");
  if (!/^\d+$/.test(jobId)) return fail(422, "This job can’t take applications here.", "job_id");
  const name = text("name", 200);
  if (name.length < 2 || name.length > 120 || !looksLikeName(name)) return fail(422, "Please enter your full name (letters only).", "name");
  const email = text("email", 300).toLowerCase();
  if (!isEmail(email)) return fail(422, "Please enter a valid email address.", "email");
  const phone = text("phone").replace(/[\s().-]/g, "");
  if (!/^\+\d{6,16}$/.test(phone)) return fail(422, "Please enter your phone number with the country code.", "phone");
  const linkedin = text("linkedin_url", 400);
  if (linkedin && (linkedin.length > 300 || !/^(https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\/in\/[\p{L}\p{N}_%.-]+\/?(\?[^\s<>"']*)?$/iu.test(linkedin))) {
    return fail(422, "Use your LinkedIn profile link (linkedin.com/in/…) or leave it empty.", "linkedin_url");
  }
  const cv = form.get("cv");
  if (!(cv instanceof File) || cv.size === 0) return fail(422, "Please attach your CV.", "cv");
  if (!CV_TYPES.test(cv.name)) return fail(422, "Your CV must be a PDF or Word file (.pdf, .doc, .docx).", "cv");
  if (cv.size > MAX_CV) return fail(413, "Your CV is larger than 10 MB. Please send a smaller file.", "cv");
  if (!(await fileLooksLike(cv, "cv"))) return fail(422, "This file doesn’t look like a PDF or Word document. Please attach your CV again.", "cv");
  const cvName = cleanText(cv.name, 150).replace(/[\\/:*?"<>|]+/g, "_") || "cv.pdf";
  const answers = cleanAnswers(String(form.get("answers") ?? ""));
  if (answers === null) return fail(422, "Some answers could not be read. Please reload the page and try again.");
  // The ids of the screening questions the job page asked (Atleable then
  // holds the applicant to the required ones among them).
  const shown = text("questions_shown", 1500).replace(/\s+/g, "");
  if (shown && !/^[\w-]{1,40}(,[\w-]{1,40}){0,49}$/.test(shown)) {
    return fail(422, "Some answers could not be read. Please reload the page and try again.");
  }
  const consentAt = text("consent_at", 40);
  if (consentAt && (isNaN(Date.parse(consentAt)) || Math.abs(Date.now() - Date.parse(consentAt)) > 86400_000)) {
    return fail(422, "Please tick the box to agree to how we use your data.", "consent");
  }

  // ---- one candidate, one job: at most 3 tries a day (repeated clicks, bots using one address);
  //      one address, any jobs: at most 10 a day
  const emailLimit = await overLimit(db, [
    { bucket: "apply-email-job", key: `${email}|${jobId}`, max: 3, seconds: 86400 },
    { bucket: "apply-email-day", key: email, max: 10, seconds: 86400 },
  ]);
  if (emailLimit) {
    return tooMany(cors, emailLimit, emailLimit.bucket === "apply-email-job"
      ? "We already have your application for this job. A recruiter will contact you soon."
      : "You have applied to several jobs today. Please wait until tomorrow to send more applications.");
  }
  if (text("consent") !== "true") return fail(422, "Please tick the box to agree to how we use your data.", "consent");

  // ---- anti-bot check (Cloudflare Turnstile, hidden on the job page)
  const token = text("cf-turnstile-response", 4096);
  if (!token) return fail(422, "The security check didn’t load. Please reload the page and try again.", "captcha");
  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET");
  if (!turnstileSecret) console.error("TURNSTILE_SECRET is not set: applications are not checked for bots");
  else if (!(await turnstileOk(turnstileSecret, token, ip, "apply"))) {
    return fail(422, "The security check failed. Please reload the page and try again.", "captcha");
  }

  // ---- the job must be published on the website (so the form can't target other Atleable jobs)
  const { data: job } = await db.from("jobs").select("id").eq("atleable_id", jobId).eq("status", "published").maybeSingle();
  if (!job) return fail(409, "Sorry, this job is no longer open for applications.", "job_id");

  const key = Deno.env.get("ATLEABLE_WEBSITE_KEY");
  if (!key) {
    console.error("ATLEABLE_WEBSITE_KEY is not set");
    return fail(503, "Applications are paused for a moment. Please try again later.");
  }

  // ---- forward to Atleable
  const out = new FormData();
  out.set("job_id", jobId);
  out.set("name", name);
  out.set("email", email);
  out.set("phone", phone);
  if (linkedin) out.set("linkedin_url", linkedin);
  if (answers) out.set("answers", answers);
  if (shown) out.set("questions_shown", shown);
  out.set("consent", "true");
  out.set("consent_text", text("consent_text", 2000));
  out.set("consent_at", consentAt || new Date().toISOString());
  out.set("cv", cv, cvName);

  const send = () => fetch(ATLEABLE_URL, { method: "POST", headers: { "X-Website-Key": key }, body: out });
  let res: Response;
  try {
    res = await send();
    if (res.status === 502) res = await send();   // the CV couldn't be stored: Atleable asks for one retry
  } catch (e) {
    console.error("atleable unreachable", e);
    return fail(502, "We couldn’t send your application just now. Please try again in a minute.");
  }
  const body = await res.json().catch(() => ({}));

  if (res.ok) return reply(res.status === 201 ? 201 : 200, { created: body.created !== false, application_id: body.application_id });
  console.error("atleable said", res.status, body);
  if (res.status === 422 || res.status === 413) return fail(res.status, body.error || "Please check the form.", body.field);
  if (res.status === 404 || res.status === 409) return fail(409, "Sorry, this job is no longer open for applications.", "job_id");
  // 401 / 503 / anything else: our setup, not the candidate's fault
  return fail(502, "We couldn’t send your application just now. Please try again in a minute.");
});
