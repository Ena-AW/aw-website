// The Employer Solutions contact form posts here. This function checks and
// cleans the message, applies rate limits, and forwards it to the Google Apps
// Script that the form used before (which saves it and emails the team).
//
// Browser → website-contact (this function, public) → Google Apps Script web app
//
// Secrets (Supabase → Edge Functions → Secrets):
//   CONTACT_FORWARD_URL   optional, the Apps Script web app address (defaults to the current one)
//   CONTACT_FORWARD_KEY   optional but recommended: a long random string. When set, this
//                         function checks the Cloudflare Turnstile token itself and sends
//                         the key to the Apps Script instead of the token. Add the same key to
//                         the Apps Script (see README, "Employer form") so that it refuses
//                         messages that did not come through here.
//   TURNSTILE_SECRET      Cloudflare Turnstile secret key (the same one website-apply uses)
// Deploy with JWT verification off, because visitors are not signed in:
//   supabase functions deploy website-contact --no-verify-jwt
import {
  cleanText, clientIp, corsFor, isEmail, looksLikeName, originAllowed, overLimit, serviceClient, sheetSafe, tooMany,
} from "../_shared/security.ts";

const FORWARD_URL = Deno.env.get("CONTACT_FORWARD_URL") ||
  "https://script.google.com/macros/s/AKfycbzsn7ejoJuRe6M5EpQfV4BzVbTyTi4ICkZ-d83IgpxQpOCykjvAfZ8E3wOn1lYqL_MtGw/exec";
const HIRES = ["1-5", "6-15", "16-30", "30+"];

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  const fail = (status: number, error: string, field?: string) => reply(status, field ? { error, field } : { error });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail(405, "Use POST.");
  const origin = req.headers.get("Origin");
  if (origin && !originAllowed(origin)) return fail(403, "Messages are only accepted from atleanworld.com.");
  if (Number(req.headers.get("content-length") || 0) > 20_000) return fail(413, "Your message is too long.");

  const db = serviceClient();
  const ip = clientIp(req);
  const ipLimit = await overLimit(db, [
    { bucket: "contact-ip-10m", key: ip, max: 3, seconds: 600 },
    { bucket: "contact-ip-day", key: ip, max: 10, seconds: 86400 },
  ]);
  if (ipLimit) return tooMany(cors, ipLimit, "You have sent several messages in a short time. Please wait a few minutes and try again.");

  let raw: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 20_000) return fail(413, "Your message is too long.");
    raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not an object");
  } catch {
    return fail(400, "The form could not be read. Please try again.");
  }

  // Bots fill in every field; people never see this one.
  if (cleanText(raw.website, 200)) return reply(200, { ok: true });

  const name = cleanText(raw.name, 120);
  if (name.length < 2 || name.length > 80 || !looksLikeName(name)) return fail(422, "Please enter your name.", "name");
  const email = cleanText(raw.email, 200).toLowerCase();
  if (!isEmail(email) || email.length > 100) return fail(422, "Please enter a valid email address.", "email");
  let phone = cleanText(raw.phone, 40).replace(/[\s().-]/g, "");
  if (phone && !/^\+?\d{6,16}$/.test(phone)) return fail(422, "Use numbers only for the phone, with an optional + at the start.", "phone");
  phone = sheetSafe(phone);   // a leading + stays text in the sheet
  const jobTitle = cleanText(raw.jobTitle, 120);
  if (jobTitle.length > 80) return fail(422, "Please shorten your job title.", "jobTitle");
  const company = cleanText(raw.company, 150);
  if (company.length < 2 || company.length > 100) return fail(422, "Please enter your company name.", "company");
  const hires = cleanText(raw.hiresPerMonth, 10);
  if (!HIRES.includes(hires)) return fail(422, "Please choose how many hires per month.", "hiresPerMonth");
  const positions = cleanText(raw.positions, 200);
  if (positions.length < 2 || positions.length > 150) return fail(422, "Please tell us which positions you want to fill.", "positions");
  const message = cleanText(raw.message, 1000, true);
  if (message.length > 800) return fail(422, "Please keep your message under 800 characters.", "message");
  // Links are the usual payload of contact-form spam.
  if ((message.match(/https?:\/\/|www\./gi) || []).length > 2) return fail(422, "Please remove the links from your message.", "message");
  const token = cleanText(raw["cf-turnstile-response"], 4096);
  if (!token) return fail(422, "Please complete the verification above.", "captcha");

  const emailLimit = await overLimit(db, [{ bucket: "contact-email-day", key: email, max: 3, seconds: 86400 }]);
  if (emailLimit) return tooMany(cors, emailLimit, "We already have your message. We’ll be in touch shortly.");

  const forwardKey = Deno.env.get("CONTACT_FORWARD_KEY") || "";
  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET");
  if (forwardKey && turnstileSecret) {
    const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: turnstileSecret, response: token, remoteip: ip === "unknown" ? "" : ip }),
    }).then((r) => r.json()).catch(() => ({ success: false }));
    if (!check.success) return fail(422, "The verification failed. Please try again.", "captcha");
  }

  const pageUrl = cleanText(raw.pageUrl, 300);
  const out: Record<string, string> = {
    name: sheetSafe(name), email: sheetSafe(email), phone, jobTitle: sheetSafe(jobTitle), company: sheetSafe(company),
    hiresPerMonth: hires, positions: sheetSafe(positions), message: sheetSafe(message),
    tipo: "employer-solutions-lead",
    pageUrl: /^https:\/\/(www\.)?(atleanworld\.com|ena-aw\.github\.io)\//.test(pageUrl) ? pageUrl : "",
    submittedAt: new Date().toISOString(),
  };
  // With a key, the Apps Script trusts this function; without one it still gets the
  // Turnstile token, exactly as before, and checks it itself.
  if (forwardKey) out.key = forwardKey;
  else out["cf-turnstile-response"] = token;

  try {
    const res = await fetch(FORWARD_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(out),
      redirect: "follow",
    });
    if (!res.ok) {
      console.error("apps script said", res.status, (await res.text()).slice(0, 300));
      return fail(502, "Something went wrong. Please try again.");
    }
  } catch (e) {
    console.error("apps script unreachable", e);
    return fail(502, "Something went wrong. Please try again.");
  }
  return reply(200, { ok: true });
});
