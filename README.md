# AW Website

Source for atleanworld.com (moving off WordPress).

## Claude skills

- `.claude/skills/apple-design` from [emilkowalski/skills](https://github.com/emilkowalski/skills) (MIT, commit 715c180).

## How the site is built

Plain HTML, CSS and JavaScript. No framework.

| Folder | What's in it |
| --- | --- |
| `src/pages/` | One HTML file per page. `src/pages/about-us/index.html` becomes `/about-us/`. |
| `src/partials/` | `header.html` and `footer.html`, shared by every page. |
| `assets/css`, `assets/js` | `site.css` / `site.js` for every page, plus one file per page (e.g. `home.css`). |
| `data/` | Content the admin panel will manage later (e.g. `spotlight-jobs.json`, `posts.json`). |
| `src/templates/post.html` | The layout of one Atlean Talks article. Every published post becomes `/<slug>/`. |
| `media/` | Logos, images and videos. |

In a page, `<!-- include:header -->` and `<!-- include:footer -->` insert the shared parts,
`<!-- nav: home -->` on the first line marks the current menu item, and `{{root}}` is the path back to the site root.

Atlean Talks: build.py reads the posts from `data/posts.json` (later from Supabase), writes the list into `/atleantalks/` and one page per post at its old WordPress address.

Old WordPress addresses: `data/redirects.json` maps old addresses that still get Google traffic (from the Search Console export of November 2026) to their new page. Old job ads go to Open Jobs, filtered by language when the old address names one. `build.py` turns each entry into a small page that forwards the visitor, because GitHub Pages can't do server redirects. Addresses that aren't listed are caught by rules in `404.html` (`/jobs/…`, `/job-location/…`, `/category/…`, `/tag/…`, `/author/…`). Blog posts kept their addresses, so they need no redirect.

Blog images from WordPress live in `wp-content/uploads/` at their old paths, so `https://atleanworld.com/wp-content/uploads/…` keeps working after the switch (`tools/import_wp_images.py`).

Page not found: `src/pages/404.html` (styles in `assets/css/404.css`). GitHub Pages shows it for any address that doesn't exist; `static/.htaccess` does the same on an Apache/cPanel host. Because it can appear at any depth, its links are absolute, built from `SITE_BASE` (set automatically by the Pages workflow).

Preview locally: `python build.py --serve`, then open http://localhost:8000.

Every push to `main` builds the site and publishes it to GitHub Pages (`.github/workflows/pages.yml`).

## SEO (`seo.py`)

`build.py` runs every page through `seo.py`, which adds before `</head>`:

- a canonical link and Open Graph / X tags (title and description come from the page's own `<title>` and `<meta name="description">`; the share image is the article cover or `media/brand/og-default.jpg`),
- structured data: the organization (EmploymentAgency) on every page, WebSite on the home page, BlogPosting on every article, breadcrumbs everywhere else, `seo.job_posting()` for the job pages (Google for Jobs, with pay read from the Salary field), and FAQPage for any page with `<details data-faq>` questions (the FAQ page, `src/pages/faq/`).

It also writes `sitemap.xml`, `robots.txt` (which keeps `/admin/` out and names the AI search crawlers, `seo.AI_CRAWLERS`, as welcome) and `llms.txt`, a plain summary of Atlean World with the current jobs and articles for AI assistants. The company facts used there and in the structured data are `seo.DESCRIPTION`, `seo.DESTINATIONS` and `seo.ORGANIZATION`: keep them in step with the site. A page with `<meta name="robots" content="noindex">` in its head is skipped and left out of the sitemap.

Two repository variables (Settings → Secrets and variables → Actions → Variables):

| Variable | What it does |
| --- | --- |
| `SITE_URL` | The live address for canonical links and the sitemap. Default `https://atleanworld.com`. |
| `SITE_INDEXING` | Set to `on` at go-live. Until then every page says `noindex`, so the preview never competes with the live site in Google. |

At go-live: set `SITE_INDEXING=on`, then submit `https://atleanworld.com/sitemap.xml` in Google Search Console.

## Cookie banner and visit counter

- `assets/js/consent.js` (loaded from the footer on every public page) shows the cookie banner on a first visit and reopens it from **Cookie settings** in the footer. Essential storage is always on; the optional groups (Analytics, Marketing) are off until the visitor allows them. The choice is kept in `localStorage` (`aw-consent`) for 12 months; raise `VERSION` to ask everyone again. Any third-party tool added later must wait for consent: `<script type="text/plain" data-consent="analytics" src="…">` or `window.awConsent.onAllow('analytics', fn)`, and be listed in the Privacy Policy (`#cookies`).
- `assets/js/track.js` counts page views for the admin's **Analytics** tab, without cookies or browser storage, through the `website-track` Edge Function into `website.page_views` (no IP stored, visitor = daily salted hash, rows kept 13 months). Setup: run `supabase/migrations/20270101190000_website_analytics.sql`, set the secret `ANALYTICS_SALT` (a long random string), then `supabase functions deploy website-track --no-verify-jwt`.

## Admin panel (`/admin/`)

Sign in with Google, using an Atlean account. Tabs: **Jobs**, **Atlean Talks**, **Home page** (the 3–5 spotlight jobs, in order), **Social media** (planner for Instagram, Facebook and LinkedIn: calendar, list, composer with previews), **Media**, **Analytics** (visits to the site) and **Users** (admins only).

Article authors get their photo from `media/team/web/<first-last>.webp` when the name matches ("Pedro Maia" → `pedro-maia.webp`); it can be switched off per article.

- Data lives in the Atleable Supabase project, in its own `website` schema (`supabase/migrations/`), so it never touches Atleable's tables. Row-level security lets visitors read only published jobs and articles; only people listed under Users can change anything.
- Media files go to the public `media` storage bucket, in folders (logos, images, videos, documents, blog).
- Saving anything calls the `website-rebuild` Edge Function (`supabase/functions/`), which starts the GitHub Pages workflow. The site updates in about a minute.
- `build.py` reads jobs and articles from Supabase when the repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set (Settings → Secrets and variables → Actions → Variables); otherwise it uses the JSON files in `data/`.
- `assets/vendor/supabase` (supabase-js 2.45.4, MIT) and `assets/vendor/quill` (Quill 2.0.2, BSD-3) are kept in the repo, so the panel doesn't depend on a CDN.

## Jobs from Atleable

Atleable's jobs are in the same Supabase database (`public.jobs`), so the website reads them directly. No API between the two is needed, and nothing in Atleable's tables changes.

- `website.sync_atleable_jobs()` (`supabase/migrations/20261116150000_atleable_jobs_sync.sql`) copies jobs published in Atleable into `website.jobs`. Edits to the title, description, location, employment type and work model follow; when a job is archived, unpublished or deleted in Atleable it is closed on the website.
- Which jobs go on the site is set in `website.atleable_rule()`: `mkt` (the current setting: only published jobs of the MKT client), `all` (every published job) or `manual` (copied in as drafts).
- Applications never go to Workable: the job page's apply form sends the CV to the job's pipeline in Atleable (`website.jobs.atleable_id` is Atleable's job id).
- Position, language, salary, web address and spotlight are set in the admin panel and never overwritten. Setting a job to Closed in the admin hides it until its state changes in Atleable.
- The `atleable-sync` Edge Function runs the sync and rebuilds the site when something changed. It is called every 15 minutes by `.github/workflows/atleable-sync.yml`, by the **Sync from Atleable** button in the admin's Jobs tab, and, if you want jobs to appear right away, by Atleable after it saves a job:

  ```
  POST https://<project>.supabase.co/functions/v1/atleable-sync
  x-sync-key: <ATLEABLE_SYNC_KEY>
  ```

  It replies `{"added": 1, "updated": 0, "closed": 0, "rebuilt": true}`.

Setup, once:

1. Apply the migration and deploy the function with `supabase functions deploy atleable-sync --no-verify-jwt`.
2. Supabase → Edge Functions → Secrets: add `ATLEABLE_SYNC_KEY` (a long random string). `GITHUB_TOKEN` and `GITHUB_REPO` are already there for `website-rebuild`.
3. GitHub → Settings → Secrets and variables → Actions: add the secret `ATLEABLE_SYNC_KEY` with the same value. The repository variable `SUPABASE_URL` must be set.

## Job pages and the apply form

Every published job gets a page at `/jobs/<slug>/`, built from `src/templates/job.html` in the layout of the job description reference (opening with the title, a photo of the country from `media/destinations/` and the key facts; a sticky section bar; one chapter per part of the description; the apply form; the blue closing). Styles in `assets/css/job.css`, script in `assets/js/job.js`.

City photos come from `data/city-photos.json`, a small Unsplash library per city (Lisbon, Porto, Braga, Athens, Thessaloniki, Sofia, Gdańsk, Limassol, Paris), hotlinked from images.unsplash.com as Unsplash asks. Jobs in the same city take turns, so two Lisbon jobs open on different photos; chapters 2 and 3 get the next photos of the city, and the photographers are credited at the bottom of the page. A job in a town without its own photos (e.g. Viana do Castelo) uses its country's photos. To add photos, add entries to that file. `build.py` splits the Atleable description into chapters at its dividers ("::::::") and headings (an `<h3>` or a short bold line such as "Requirements" or "What we offer:"), and drops empty spacer lines.

The apply form never goes to Workable. It posts the CV and details to the `website-apply` Edge Function, which checks them (and the Cloudflare Turnstile anti-bot check) and forwards them to Atleable, server to server:

```
POST https://aw-ats-458449481561.europe-west1.run.app/api/website/applications
X-Website-Key: <ATLEABLE_WEBSITE_KEY>
```

Atleable puts the application in the job's Applied stage. Jobs added by hand in the admin (not from Atleable) show their apply link instead.

Setup, once:

1. Deploy the function: `supabase functions deploy website-apply --no-verify-jwt`.
2. Supabase → Edge Functions → Secrets: add `ATLEABLE_WEBSITE_KEY` (the key Atleable gave) and `TURNSTILE_SECRET` (the Turnstile secret key for site key `0x4AAAAAAEj9k0XBclhf6p7N`).
3. Cloudflare Turnstile: the site's hostnames must include `atleanworld.com` and `ena-aw.github.io` (preview).


## Social media publishing (Facebook and Instagram)

The admin's **Social media** tab plans posts, carousels, reels and stories. The `social-publish` Edge Function sends each scheduled one to the Atlean World Facebook Page and Instagram when its time comes, and writes the links (or the error) back to the post. pg_cron calls it every 5 minutes (`supabase/migrations/20261117160000_social_publishing.sql`). LinkedIn is not connected yet: its part of a post is skipped and the other networks still go out.

- Meta access is a Business Manager **system user** token, which does not expire, with `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish` and `business_management`. The Instagram account must be a business account linked to the Facebook Page.
- Instagram takes only JPEG photos between 4:5 and 1.91:1. Other photos are converted and cropped once and kept in the media bucket under `social/ig/`. Videos must be MP4. If Instagram is still processing a video, the post stays scheduled and the next run publishes it.
- A post that fails on one network can be scheduled again: networks it already went out on are skipped.

Setup:

1. Supabase → Edge Functions → Secrets: `META_SYSTEM_TOKEN` (the token), and `META_PAGE_ID` only if the token reaches more than one Page.
2. Deploy with `supabase functions deploy social-publish --no-verify-jwt` and apply the migration. It creates the Vault secrets `project_url` and `social_cron_key` (the key pg_cron sends) if they are missing.
3. Admin → Social media → Accounts → **Connect** on Facebook or Instagram (the first scheduled run also connects by itself).

## Security

### Forms (apply form and Employer Solutions form)

Both forms are checked twice: in the browser (`assets/js/job.js`, `assets/js/employer.js`) for quick feedback, and again in their Edge Function, which has the final say.

- **Apply form → `website-apply`**: names may only use letters and common punctuation; email, phone (with country code) and LinkedIn link must match their format; invisible and direction-override characters are removed; the CV must be a real PDF or Word file (its first bytes are checked, not only its name) under 10 MB; questionnaire answers must be JSON and are cut to size.
- **Employer form → `website-contact`** (new): the same cleaning, a fixed list for "Hires per month", at most 2 links in the message, and values that would run as a formula in Google Sheets or Excel (starting with `=`, `+`, `-`, `@`) are kept as text. It then forwards the message to the same Google Apps Script as before.
- Both have a hidden "leave empty" field for bots and Cloudflare Turnstile, and only accept browsers on atleanworld.com (and the GitHub Pages preview).
- On the apply form Turnstile runs **hidden** (`data-appearance="interaction-only"`, action `apply`): candidates see nothing unless Cloudflare needs a click, and `website-apply` refuses an application without a token, or with a token from another form. Keep `TURNSTILE_SECRET` set, or tokens are not checked with Cloudflare (the function logs an error). The Employer Solutions form keeps the visible widget.
- Any HTML or script tags typed into a field are taken out on the server (`stripMarkup` in `supabase/functions/_shared/security.ts`), on top of the cleaning above.
- Rate limits (counted in `website.rate_limit_hit`): apply 5 per IP per 10 min, 30 per IP per day, 3 per email per job per day, 10 per email per day; employer form 3 per IP per 10 min, 10 per IP per day, 3 per email per day.
- Both forms use floating labels (label inside the box, moving up when the field is used). The label comes after its field in the HTML on purpose, so CSS can follow the field's state.

**Finish the employer form setup** (the Apps Script address is public in the old code, so bots could still post to it directly):

1. Supabase → Edge Functions → Secrets: add `CONTACT_FORWARD_KEY` with a long random value.
2. In the Apps Script, at the top of `doPost(e)`, refuse anything without that key:

   ```js
   var data = JSON.parse(e.postData.contents);
   var KEY = PropertiesService.getScriptProperties().getProperty('CONTACT_FORWARD_KEY');
   if (!KEY || data.key !== KEY) {
     return ContentService.createTextOutput('forbidden');
   }
   delete data.key;
   // …the rest stays as it is. The website already checked the Turnstile token,
   // so a Turnstile check in the script can be removed.
   ```

   and save the same value under Project Settings → Script Properties → `CONTACT_FORWARD_KEY`. Deploy a new version of the web app (same address).

Until the key is set, `website-contact` passes the Turnstile token on to the Apps Script exactly as the form did before, so nothing breaks.

### Rate limits

Every Edge Function counts requests per visitor in `website.rate_limits` (hashed IP or email, never the raw address), through `website.rate_limit_hit()`. Shared code: `supabase/functions/_shared/security.ts`.

| Function | Limit |
| --- | --- |
| `website-apply` | 5 per IP per 10 min, 30 per IP per day, 3 per email per job per day |
| `website-contact` | 3 per IP per 10 min, 10 per IP per day, 3 per email per day |
| `atleable-sync` | 30 per IP per 10 min; 10 wrong keys per IP per hour; 10 admin syncs per 10 min |
| `website-rebuild` | 40 per IP per 10 min, team members only |
| `social-publish` | cron 20 per 10 min; team 60 per 10 min; 20 refused calls per IP per hour |
| `social-oauth` | 20 per IP per 10 min |

Over the limit the function answers `429` with a `Retry-After` header and a friendly message.

### Admin sign-in

- Only `@atleanworld.com` and `@atlean.ai` Google accounts. The list is `website.allowed_login_domains()` in the database and `ALLOWED_DOMAINS` in `assets/js/admin.js`; change both to allow another domain.
- After Google sign-in the panel calls `website.admin_login()`, which approves that login session for 12 hours (renewed while the panel is open). It refuses, and logs in `website.login_attempts`:
  - accounts outside the allowed domains or not under Users;
  - more than 5 new sign-ins for one account in 15 minutes (the account is then locked for 30 minutes; an admin can unlock it under Users);
  - more than 20 sign-ins, or 5 refused ones, from one network in 15 minutes.
- Row-level security uses `website.is_staff()`, which now also requires an approved, unexpired session, an allowed domain and no lock. So a Google login that skipped the panel's check still can't read or change anything, and the Edge Functions ask the database the same question (`website.staff_role()`).
- Signing out ends the session's approval (`website.admin_logout()`).
- Supabase also limits sign-ins for the whole project: Authentication → Rate Limits.

### Private admin address (Identity-Aware Proxy)

Like most companies' internal tools, the admin panel can sit behind an identity gate, so people outside Atlean never even receive the page or its code. It runs as the Cloud Run service `aw-admin` in Atleable's Google Cloud project, with Google's Identity-Aware Proxy in front: Google asks for an `@atleanworld.com` or `@atlean.ai` account before anything loads. The panel's own sign-in, the checks above and row-level security all stay as they are behind it.

- `build.py` writes the panel on its own to `_admin/` (its files plus `admin-host/`: an nginx server that adds no-framing, script and other security headers).
- `.github/workflows/admin.yml` builds that container and deploys it on every push to `main`, signing in to Google Cloud without a stored key (Workload Identity Federation).
- One-time setup: run `tools/setup-admin-gate.sh` in Google Cloud Shell with Atleable's project selected, add the three `GCP_…` repository variables it prints, and add `https://aw-admin-458449481561.europe-west1.run.app/admin/` to Supabase → Authentication → URL Configuration → Redirect URLs. Redeploy `social-oauth` so LinkedIn/TikTok connections return to the new address.
- Once the panel works there, set the repository variable `ADMIN_URL` to that address. The public site then has no admin at all: `atleanworld.com/admin/` is the normal "page not found", robots.txt doesn't mention it, and the panel's scripts leave the site. Staff open the private address (bookmark it). To undo, delete `ADMIN_URL` and rerun the Pages workflow.
- Google always shows its own sign-in to someone who isn't signed in: a site can't see a visitor's Google accounts without asking Google. A custom "access denied" page needs a paid Google security subscription, so outsiders who find the private address see Google's plain "You don't have access".
- Who may pass the gate: Cloud Run → `aw-admin` → Security, or `gcloud iap web add-iam-policy-binding … --member user:name@atleanworld.com`. The panel's Users tab still decides who has website access.
- Also turn on mandatory 2-Step Verification for all accounts in Google Workspace Admin → Security → 2-Step Verification.

### Content shown on the site

`build.py` passes every job description and Atlean Talks article through `html_safe.py`, which keeps formatting only (paragraphs, headings, lists, links, images, YouTube/Vimeo videos) and removes scripts, event handlers, `javascript:` links, forms and other embeds. The admin panel escapes everything it shows.

### AI and prompt injection

No part of the website sends visitor input to an AI model. If one is added later (for example, summarising applications), treat the text from the forms and from CVs as data: keep it apart from the instructions, never let it choose tools or actions, and check the model's output before using it.
