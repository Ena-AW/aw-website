// Starts the "Deploy to GitHub Pages" workflow, so the public site picks up
// what was just saved in the admin panel (about a minute).
// Needs the secrets GITHUB_TOKEN (fine-grained token, this repo only,
// "Actions: read and write") and GITHUB_REPO ("Ena-AW/aw-website").
import { clientIp, overLimit, serviceClient, staffRole, tooMany } from "../_shared/security.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (req.method !== "POST") return reply(405, { error: "Use POST." });

  const admin = serviceClient();
  const ip = clientIp(req);
  const limit = await overLimit(admin, [{ bucket: "rebuild-ip-10m", key: ip, max: 40, seconds: 600 }]);
  if (limit) return tooMany(cors, limit, "Saved. Many updates just now: the website will catch up with the next one.");

  // Only website team members, signed in through an approved session (website.staff_role()).
  if (!(await staffRole(req))) return reply(401, { error: "Please sign in again." });

  const token = Deno.env.get("GITHUB_TOKEN");
  const repo = Deno.env.get("GITHUB_REPO") || "Ena-AW/aw-website";
  if (!token) return reply(500, { error: "GITHUB_TOKEN is not set in Supabase." });

  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pages.yml/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "aw-website-admin",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (!res.ok) return reply(502, { error: `GitHub said ${res.status}: ${await res.text()}` });
  return reply(200, { ok: true });
});
