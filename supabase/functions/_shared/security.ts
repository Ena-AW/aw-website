// deno-lint-ignore-file no-control-regex
// Shared safety helpers for the Edge Functions: rate limits, who is calling,
// and cleaning text that people type into the website's forms.
//
// Rate limits are counted in the database (website.rate_limit_hit), per hashed
// IP address or email, so they hold across every running copy of a function.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

// deno-lint-ignore no-explicit-any
export type Db = SupabaseClient<any, any, any>;

export function serviceClient(): Db {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "website" } });
}

// The visitor's IP address, as Supabase's gateway passes it on.
export function clientIp(req: Request): string {
  const h = req.headers;
  return (h.get("cf-connecting-ip") || (h.get("x-forwarded-for") || "").split(",")[0] || h.get("x-real-ip") || "")
    .trim().slice(0, 64) || "unknown";
}

// A one-way hash, so the rate-limit table never stores IP or email addresses.
export async function hashKey(value: string): Promise<string> {
  const salt = Deno.env.get("RATE_LIMIT_SALT") || "aw-website";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${value.toLowerCase()}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type Limit = { bucket: string; key: string; max: number; seconds: number };

// Counts one hit for every limit and returns the first one that is exceeded
// (null = all fine). If the database can't be reached the request goes ahead,
// so a hiccup never blocks real candidates; the other checks still apply.
export async function overLimit(db: Db, limits: Limit[]): Promise<Limit | null> {
  for (const l of limits) {
    const { data, error } = await db.rpc("rate_limit_hit", {
      p_bucket: l.bucket, p_key: await hashKey(l.key), p_max: l.max, p_window_seconds: l.seconds,
    });
    if (error) { console.error("rate_limit_hit", error.message); continue; }
    if (data === false) return l;
  }
  return null;
}

export function tooMany(headers: Record<string, string>, limit: Limit, message?: string): Response {
  return new Response(JSON.stringify({ error: message || "Too many requests. Please wait a few minutes and try again." }), {
    status: 429,
    headers: { ...headers, "Content-Type": "application/json", "Retry-After": String(limit.seconds) },
  });
}

// 'admin', 'editor' or null: asks the database with the caller's own login, so
// the same rules as the admin panel apply (allowed domain, approved session, not locked).
export async function staffRole(req: Request): Promise<"admin" | "editor" | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(auth)) return null;
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    db: { schema: "website" },
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await asUser.rpc("staff_role");
  if (error) return null;
  return data === "admin" || data === "editor" ? data : null;
}

// Constant-time comparison, so a key can't be guessed from response times.
export function sameKey(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ------------------------------------------------------------------ text from forms
// Plain text: Unicode-normalised, invisible control and direction-override
// characters removed, spaces tidied, cut to `max` characters. Line breaks are
// kept only when `multiline` is true.
export function cleanText(value: unknown, max: number, multiline = false): string {
  let s = String(value ?? "").normalize("NFC");
  s = s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");     // zero-width and bidi overrides
  s = stripMarkup(s);
  s = multiline
    ? s.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0B-\x1F\x7F]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n")
    : s.replace(/[\x00-\x1F\x7F]+/g, " ").replace(/\s+/g, " ");
  return s.trim().slice(0, max);
}

// HTML or script markup has no place in a form answer: tags (<b>, <script …>,
// <img onerror=…>, comments) are taken out, together with what a <script> or
// <style> holds. A lone "<" as in "<5 years" is not a tag and stays.
export function stripMarkup(s: string): string {
  return s
    .replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, "")
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    .replace(/<\/?[a-z!?][^<>]*>/gi, "");
}

// Cloudflare Turnstile: asks Cloudflare whether the token from the form is good.
// With `action`, the token must also come from the widget with that action, so a
// token from another form (or another site using our key) can't be reused here.
export async function turnstileOk(secret: string, token: string, ip: string, action?: string): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: token, remoteip: ip === "unknown" ? "" : ip }),
    });
    const check = await res.json();
    if (!check.success) {
      console.warn("turnstile refused", JSON.stringify(check["error-codes"] || []));
      return false;
    }
    if (action && check.action && check.action !== action) {
      console.warn("turnstile action mismatch", check.action);
      return false;
    }
    return true;
  } catch (e) {
    console.error("turnstile unreachable", e);
    return false;
  }
}

// Names and company names: letters, marks, digits, spaces and common punctuation only.
export function looksLikeName(value: string): boolean {
  return /^[\p{L}\p{M}\p{N} .,'’&()\/-]+$/u.test(value) && /\p{L}/u.test(value);
}

export function isEmail(value: string): boolean {
  return value.length <= 200 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i.test(value);
}

// Values that go into a spreadsheet: a leading = + - @ would run as a formula
// in Google Sheets or Excel, so such values are kept as text with a leading '.
export function sheetSafe(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

// The first bytes of a file, to check it really is what its name says.
export async function fileLooksLike(file: File, kind: "cv"): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (kind === "cv") {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (ext === "pdf") return starts(0x25, 0x50, 0x44, 0x46);                            // %PDF
    if (ext === "docx") return starts(0x50, 0x4b, 0x03, 0x04);                           // zip
    if (ext === "doc") return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);    // old Word
  }
  return false;
}

// Only pages on these addresses may call the public functions from a browser.
export const SITE_ORIGINS = [/^https:\/\/(www\.)?atleanworld\.com$/, /^https:\/\/ena-aw\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
export function originAllowed(origin: string): boolean {
  return SITE_ORIGINS.some((re) => re.test(origin));
}
// The admin panel's private host (Cloud Run behind Identity-Aware Proxy, in the
// Atleable Google Cloud project), besides /admin/ on the addresses above.
export const ADMIN_ORIGINS = [/^https:\/\/aw-admin-458449481561\.europe-west1\.run\.app$/];
export function adminOriginAllowed(origin: string): boolean {
  return originAllowed(origin) || ADMIN_ORIGINS.some((re) => re.test(origin));
}
export function corsFor(req: Request, extraHeaders = "") {
  const origin = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": originAllowed(origin) ? origin : "https://atleanworld.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" + (extraHeaders ? `, ${extraHeaders}` : ""),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}
