// The website's visit counter. assets/js/track.js sends one note per page view;
// this function checks it and writes a row to website.page_views for the admin's
// Analytics tab.
//
// Nothing that identifies a person is kept: the IP address is only used, together
// with the browser name, a secret salt and today's date, to make a one-way
// "visitor" hash, so a person counts once a day and can't be followed across days.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   ANALYTICS_SALT   recommended: a long random string (falls back to RATE_LIMIT_SALT)
// Deploy with JWT verification off, because visitors are not signed in:
//   supabase functions deploy website-track --no-verify-jwt
import { clientIp, corsFor, originAllowed, overLimit, serviceClient } from "../_shared/security.ts";

const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|go-http|java\//i;

async function visitorHash(ip: string, ua: string): Promise<string> {
  const salt = Deno.env.get("ANALYTICS_SALT") || Deno.env.get("RATE_LIMIT_SALT") || "aw-website";
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Lisbon" });
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${day}:${ip}:${ua}`));
  return Array.from(new Uint8Array(bytes).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const done = (status = 204) => new Response(null, { status, headers: cors });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return done(405);
  const origin = req.headers.get("Origin") || "";
  if (!originAllowed(origin) || /localhost|127\.0\.0\.1/.test(origin)) return done(403);
  const ua = (req.headers.get("user-agent") || "").slice(0, 400);
  if (!ua || BOTS.test(ua)) return done();

  let raw: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 2000) return done(413);
    raw = JSON.parse(text);
  } catch {
    return done(400);
  }

  const path = String(raw.p || "").split(/[?#]/)[0].slice(0, 200);
  if (!/^\/[\p{L}\p{N}\/._~%-]*$/u.test(path) || /^\/(admin|aw-website\/admin)(\/|$)/.test(path)) return done(422);
  const referrer = String(raw.r || "").toLowerCase().slice(0, 100);
  const source = String(raw.s || "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 60);
  const width = Number(raw.w) || 0;
  const device = width <= 0 ? null : width < 640 ? "phone" : width < 1024 ? "tablet" : "desktop";
  const country = (req.headers.get("cf-ipcountry") || req.headers.get("x-country") || "").toUpperCase();

  const db = serviceClient();
  const ip = clientIp(req);
  if (await overLimit(db, [{ bucket: "track-ip-10m", key: ip, max: 200, seconds: 600 }])) return done(429);

  const { error } = await db.from("page_views").insert({
    path,
    referrer: /^[a-z0-9.-]+\.[a-z]{2,}$/.test(referrer) ? referrer.replace(/^www\./, "") : null,
    source: source || null,
    device,
    country: /^[A-Z]{2}$/.test(country) && country !== "XX" && country !== "T1" ? country : null,
    visitor: await visitorHash(ip, ua),
  });
  if (error) console.error("page_views insert", error.message);
  return done();
});
