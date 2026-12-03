// Copies Atleable's jobs into the website (website.sync_atleable_jobs) and,
// when something changed, starts the "Deploy to GitHub Pages" workflow.
//
// Who can call it:
//   * GitHub Actions every 15 minutes and Atleable itself (after a job is saved),
//     with the header  x-sync-key: <ATLEABLE_SYNC_KEY>
//   * the admin panel's "Sync from Atleable" button (a signed-in team member).
//
// POST https://<project>.supabase.co/functions/v1/atleable-sync
// Body (optional): { "rebuild": "auto" | "always" | "never" }   default "auto"
// Reply: { "added": 2, "updated": 1, "closed": 0, "rebuilt": true }
//
// Secrets: ATLEABLE_SYNC_KEY (any long random string), GITHUB_TOKEN and
// GITHUB_REPO (the same ones website-rebuild uses).
// Deploy with JWT verification off, because the key callers send no login:
//   supabase functions deploy atleable-sync --no-verify-jwt
import { clientIp, overLimit, sameKey, serviceClient, staffRole, tooMany } from "../_shared/security.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Use POST." });

  const admin = serviceClient();
  const ip = clientIp(req);

  // Rate limits: a sync every few seconds is never needed; wrong keys are limited harder.
  const limit = await overLimit(admin, [{ bucket: "sync-ip-10m", key: ip, max: 30, seconds: 600 }]);
  if (limit) return tooMany(cors, limit);

  // A machine caller with the shared key, or a signed-in website team member.
  const key = Deno.env.get("ATLEABLE_SYNC_KEY") || "";
  if (!sameKey(req.headers.get("x-sync-key") || "", key)) {
    const role = await staffRole(req);
    if (!role) {
      const failed = await overLimit(admin, [{ bucket: "sync-fail-ip-1h", key: ip, max: 10, seconds: 3600 }]);
      if (failed) return tooMany(cors, failed);
      return reply(401, { error: "Send x-sync-key, or sign in as a website team member." });
    }
    const staffLimit = await overLimit(admin, [{ bucket: "sync-staff-10m", key: ip, max: 10, seconds: 600 }]);
    if (staffLimit) return tooMany(cors, staffLimit, "Synced several times just now. Please wait a few minutes.");
  }

  const body = await req.json().catch(() => ({}));
  const mode = ["always", "never"].includes(body?.rebuild) ? body.rebuild : "auto";

  const { data: result, error } = await admin.rpc("sync_atleable_jobs");
  if (error) { console.error("sync_atleable_jobs", error); return reply(500, { error: "The sync failed. Check the function logs." }); }
  const changes = (result.added || 0) + (result.updated || 0) + (result.closed || 0);

  let rebuilt = false;
  if (mode === "always" || (mode === "auto" && changes > 0)) {
    const token = Deno.env.get("GITHUB_TOKEN");
    const repo = Deno.env.get("GITHUB_REPO") || "Ena-AW/aw-website";
    if (!token) return reply(500, { ...result, rebuilt, error: "GITHUB_TOKEN is not set in Supabase." });
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pages.yml/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "aw-website-atleable-sync",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    if (!res.ok) return reply(502, { ...result, rebuilt, error: `GitHub said ${res.status}: ${await res.text()}` });
    rebuilt = true;
  }
  return reply(200, { ...result, rebuilt });
});
