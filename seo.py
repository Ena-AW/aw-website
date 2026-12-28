"""Search engine and social sharing tags, sitemap.xml and robots.txt.

build.py calls these for every page it writes:

  add_head_tags(html, path, meta)  adds the canonical URL, Open Graph / X (Twitter)
                                    tags and structured data (JSON-LD) before </head>
  sitemap_xml(entries)             every indexable page, with the date it last changed
  robots_txt()                     keeps /admin/ out of search engines

Two environment variables (set as repository variables, like SUPABASE_URL):

  SITE_URL       the live address, used in canonical links and the sitemap.
                 Default: https://atleanworld.com
  SITE_INDEXING  "on" lets search engines index the site. Anything else (the
                 default) adds <meta name="robots" content="noindex"> to every page,
                 so the GitHub Pages preview never competes with the live site in
                 Google. Set it to "on" when the new site goes live.

A page opts out of everything here with <meta name="robots" content="noindex">
in its own <head> (the admin panel does): it gets no extra tags and stays out of
the sitemap.
"""
import html as htmlmod
import json
import os
import re

SITE_URL = (os.environ.get("SITE_URL") or "https://atleanworld.com").rstrip("/")
INDEXING = os.environ.get("SITE_INDEXING", "").strip().lower() == "on"

SITE_NAME = "Atlean World"
DEFAULT_IMAGE = "media/brand/og-default.jpg"       # 1200 x 630, used when a page has no image of its own
THEME_COLOR = "#193360"

# Who Atlean World is, in the words the site already uses (About us, Terms).
# Search engines and AI assistants read this on every page, so keep it in step
# with the site and with llms.txt below.
DESCRIPTION = ("Atlean World is an international HR consultancy, part of the Atlean Business Hub, "
               "that connects multilingual talent with jobs abroad and helps companies build "
               "multicultural teams.")
DESTINATIONS = ["Portugal", "Greece", "Poland", "Bulgaria", "Cyprus"]   # the home page's "Our destinations"

ORGANIZATION = {
    "@type": "EmploymentAgency",
    "@id": SITE_URL + "/#organization",
    "name": SITE_NAME,
    "legalName": "Neptune Silhouette Unipessoal Lda",
    "url": SITE_URL + "/",
    "logo": SITE_URL + "/media/brand/Atlean-world-logo.png",
    "image": SITE_URL + "/media/brand/og-default.jpg",
    "description": DESCRIPTION,
    "slogan": "Your next job, without boundaries.",
    "email": "careers@atleanworld.com",
    "address": {
        "@type": "PostalAddress",
        "streetAddress": "Avenida de França, 140",
        "postalCode": "4760-104",
        "addressLocality": "Vila Nova de Famalicão",
        "addressCountry": "PT",
    },
    "contactPoint": {"@type": "ContactPoint", "contactType": "recruitment",
                     "email": "careers@atleanworld.com"},
    "areaServed": [{"@type": "Country", "name": c} for c in DESTINATIONS],
    "knowsAbout": ["International recruitment", "Multilingual jobs", "Jobs abroad in Europe",
                   "Customer support jobs", "Relocating for work"],
    "parentOrganization": {"@type": "Organization", "name": "Atlean Business Hub", "url": "https://atlean.pt"},
    "sameAs": [
        "https://www.linkedin.com/company/atleanworld",
        "https://www.instagram.com/atleanworld/",
        "https://www.tiktok.com/@atleanworld",
    ],
}

NOINDEX_RE = re.compile(r'<meta\s+name="robots"\s+content="[^"]*noindex', re.I)
TITLE_RE = re.compile(r"<title>(.*?)</title>", re.S)
DESC_RE = re.compile(r'<meta\s+name="description"\s+content="([^"]*)"', re.I)

COUNTRY_CODES = {
    "portugal": "PT", "greece": "GR", "poland": "PL", "bulgaria": "BG", "cyprus": "CY",
    "spain": "ES", "germany": "DE", "netherlands": "NL", "italy": "IT", "france": "FR",
}
EMPLOYMENT_TYPES = {
    "full-time": "FULL_TIME", "part-time": "PART_TIME", "contract": "CONTRACTOR",
    "contractor": "CONTRACTOR", "temporary": "TEMPORARY", "internship": "INTERN",
}


def is_noindex(html):
    return bool(NOINDEX_RE.search(html))


def url_for(path):
    """"about-us/" -> https://atleanworld.com/about-us/ ; "" -> the home page."""
    return f"{SITE_URL}/{path}"


def absolute(src):
    """A media path or a full URL (Supabase storage) -> a full URL."""
    if not src:
        return ""
    return src if re.match(r"https?://", src) else url_for(src.lstrip("/"))


def jsonld(data):
    text = json.dumps({"@context": "https://schema.org", **data}, ensure_ascii=False, indent=1)
    return '<script type="application/ld+json">\n' + text.replace("</", "<\\/") + "\n</script>"


def breadcrumbs(items):
    return {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i, "name": name, "item": url_for(path)}
            for i, (name, path) in enumerate(items, 1)
        ],
    }


def page_label(title):
    """"About Us — Atlean World" -> "About Us"."""
    return re.split(r"\s+[—|]\s+", title)[0].strip()


def add_head_tags(html, path, meta=None):
    """Add canonical, social and structured data tags to one page.

    path   the page's address below the site root: "", "about-us/", "my-post/"
    meta   optional extras: type ("website" / "article" / "job"), image,
           published, modified, author, section, breadcrumbs, job (a job dict)
    """
    if is_noindex(html):
        return html
    meta = meta or {}
    m = TITLE_RE.search(html)
    title = htmlmod.unescape(m.group(1).strip()) if m else SITE_NAME
    m = DESC_RE.search(html)
    desc = htmlmod.unescape(m.group(1)) if m else ""
    url = url_for(path)
    kind = meta.get("type", "website")
    image = absolute(meta.get("image")) or absolute(DEFAULT_IMAGE)
    label = meta.get("headline") or (page_label(title) if path else title)
    e = lambda s: htmlmod.escape(str(s), quote=True)

    tags = []
    if not INDEXING:
        tags.append('<meta name="robots" content="noindex, nofollow">')
    tags += [
        f'<link rel="canonical" href="{e(url)}">',
        f'<meta name="theme-color" content="{THEME_COLOR}">',
        f'<meta property="og:site_name" content="{SITE_NAME}">',
        '<meta property="og:locale" content="en_GB">',
        f'<meta property="og:type" content="{"article" if kind == "article" else "website"}">',
        f'<meta property="og:url" content="{e(url)}">',
         f'<meta property="og:title" content="{e(label)}">',
    ]
    if desc:
        tags.append(f'<meta property="og:description" content="{e(desc)}">')
    tags.append(f'<meta property="og:image" content="{e(image)}">')
    if image == absolute(DEFAULT_IMAGE):
        tags += ['<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
                 f'<meta property="og:image:alt" content="{SITE_NAME}">']
    tags.append('<meta name="twitter:card" content="summary_large_image">')
    if kind == "article":
        if meta.get("published"):
            tags.append(f'<meta property="article:published_time" content="{e(meta["published"])}">')
        if meta.get("modified"):
            tags.append(f'<meta property="article:modified_time" content="{e(meta["modified"])}">')
        if meta.get("section"):
            tags.append(f'<meta property="article:section" content="{e(meta["section"])}">')

    # structured data: what Google reads to show rich results
    # The organization goes on every page, so a crawler that lands on any one of
    # them (a job, an article) learns who publishes it.
    graph = [ORGANIZATION]
    if path == "":
        graph.append({"@type": "WebSite", "@id": SITE_URL + "/#website", "name": SITE_NAME,
                      "url": SITE_URL + "/", "publisher": {"@id": ORGANIZATION["@id"]}})
    else:
        graph.append(breadcrumbs(meta.get("breadcrumbs") or [("Home", ""), (label, path)]))
    if kind == "article":
        article = {
            "@type": "BlogPosting",
            "headline": label[:110],
            "description": desc,
            "image": [image],
            "mainEntityOfPage": url,
            "publisher": {"@id": ORGANIZATION["@id"], "@type": "Organization", "name": SITE_NAME,
                          "logo": {"@type": "ImageObject", "url": ORGANIZATION["logo"]}},
        }
        if meta.get("published"):
            article["datePublished"] = meta["published"]
            article["dateModified"] = meta.get("modified") or meta["published"]
        if meta.get("author"):
            article["author"] = {"@type": "Person", "name": meta["author"]}
        else:
            article["author"] = {"@id": ORGANIZATION["@id"], "@type": "Organization", "name": SITE_NAME}
        if meta.get("section"):
            article["articleSection"] = meta["section"]
        graph.append(article)
    if kind == "job" and meta.get("job"):
        graph.append(job_posting(meta["job"], url))
    faq = faq_page(html, url)
    if faq:
        graph.append(faq)
    tags += [jsonld(g) for g in graph]

    block = "\n<!-- seo (added by build.py, see seo.py) -->\n" + "\n".join(tags) + "\n"
    return html.replace("</head>", block + "</head>", 1)


FAQ_RE = re.compile(r'<details[^>]*\bdata-faq\b[^>]*>\s*<summary[^>]*>(.*?)</summary>(.*?)</details>', re.S)


def text_of(fragment):
    """HTML -> plain text with single spaces."""
    text = re.sub(r"<[^>]+>", " ", fragment)
    text = re.sub(r"\s+", " ", htmlmod.unescape(text)).strip()
    return re.sub(r" ([.,;:!?])", r"\1", text)


def faq_page(html, url):
    """schema.org FAQPage from the questions on a page: each one is a
    <details data-faq><summary>question</summary> answer </details>.
    The page itself is the only place the text lives, so the markup can't drift
    from what people read."""
    items = FAQ_RE.findall(html)
    if not items:
        return None
    return {
        "@type": "FAQPage",
        "url": url,
        "mainEntity": [
            {"@type": "Question", "name": text_of(q),
             "acceptedAnswer": {"@type": "Answer", "text": text_of(a)}}
            for q, a in items
        ],
    }


MONEY_RE = re.compile(r"(?:€|eur\b)\s*(\d+(?:[.,\s]\d{3})*)|(\d+(?:[.,\s]\d{3})*)\s*(?:€|eur\b)", re.I)


def base_salary(text):
    """"€1,200 + bonus" or "1.200€ - 1.400€" -> schema.org MonetaryAmount, or None.
    The admin field is free text with no period, so amounts under 10,000 are
    read as monthly gross pay and bigger ones as yearly."""
    amounts = []
    for m in MONEY_RE.finditer(text or ""):
        digits = re.sub(r"\D", "", m.group(1) or m.group(2))
        if digits:
            amounts.append(int(digits))
    amounts = [a for a in amounts if a >= 100][:2]
    if not amounts:
        return None
    words = (text or "").lower()
    if re.search(r"\b(year|annual|yearly|p\.?a\.?)\b", words):
        unit = "YEAR"
    elif re.search(r"\b(hour|hourly)\b", words):
        unit = "HOUR"
    else:
        unit = "MONTH" if max(amounts) < 10000 else "YEAR"
    value = {"@type": "QuantitativeValue", "unitText": unit}
    if len(amounts) == 2 and amounts[0] != amounts[1]:
        value["minValue"], value["maxValue"] = min(amounts), max(amounts)
    else:
        value["value"] = amounts[0]
    return {"@type": "MonetaryAmount", "currency": "EUR", "value": value}


def job_posting(job, url):
    """schema.org JobPosting for one job page (/jobs/<slug>/), from a row of the
    website.jobs table. This is what lets jobs show up in Google's job search.
    Google requires title, description, datePosted, hiringOrganization and
    jobLocation; validThrough and baseSalary are recommended."""
    # A job in several places reads "Athens, Greece · Lisbon, Portugal" and
    # gets one Place for each (Google takes a list).
    places = []
    for loc in (job.get("location") or "").split(" · ") or [""]:
        city, _, ctry = loc.rpartition(",")
        ctry = (ctry or job.get("country") or "").strip()
        c = COUNTRY_CODES.get(ctry.lower(), ctry)
        places.append({"@type": "Place", "address": {
            "@type": "PostalAddress", "addressLocality": city.strip() or ctry, "addressCountry": c}})
    city, _, country = (job.get("location") or "").split(" · ")[0].rpartition(",")
    country = (country or job.get("country") or "").strip()
    data = {
        "@type": "JobPosting",
        "title": job["title"],
        "description": job.get("description") or job["title"],
        "datePosted": (job.get("created_at") or job.get("datePosted") or job.get("updated_at") or "")[:10],
        "url": url,
        "identifier": {"@type": "PropertyValue", "name": SITE_NAME, "value": job.get("atleable_id") or job["slug"]},
        "hiringOrganization": {"@type": "Organization", "name": SITE_NAME, "sameAs": SITE_URL + "/",
                               "logo": ORGANIZATION["logo"]},
        "industry": "Staffing and recruiting",
        "jobLocation": places[0] if len(places) == 1 else places,
        # true when people apply on the job page itself, false when "Apply" leads elsewhere
        "directApply": not job.get("apply_url"),
    }
    etype = EMPLOYMENT_TYPES.get((job.get("employment_type") or job.get("employmentType") or "").strip().lower())
    if etype:
        data["employmentType"] = etype
    if (job.get("work_model") or job.get("workModel") or "").strip().lower() == "remote":
        data["jobLocationType"] = "TELECOMMUTE"
        data["applicantLocationRequirements"] = {"@type": "Country", "name": country}
    if job.get("valid_through"):
        data["validThrough"] = job["valid_through"]
    if job.get("language"):
        data["skills"] = f"Fluent {job['language']}"
    if job.get("position"):
        data["occupationalCategory"] = job["position"]
    salary = base_salary(job.get("salary"))
    if salary:
        data["baseSalary"] = salary
    if not data["datePosted"]:
        del data["datePosted"]
    return data


def sitemap_xml(entries):
    """entries: list of (path, lastmod or None)."""
    rows = []
    for path, lastmod in sorted(entries, key=lambda x: (x[0] != "", x[0])):
        row = f"  <url><loc>{htmlmod.escape(url_for(path))}</loc>"
        if lastmod:
            row += f"<lastmod>{lastmod}</lastmod>"
        rows.append(row + "</url>")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(rows) + "\n</urlset>\n")


# AI search and assistant crawlers, named so it is plain that they are welcome
# (the "*" group already lets them in; a crawler that finds its own name reads
# only that group, so it repeats the /admin/ rule).
AI_CRAWLERS = [
    "GPTBot", "OAI-SearchBot", "ChatGPT-User",                  # OpenAI / ChatGPT
    "ClaudeBot", "Claude-SearchBot", "Claude-User",             # Anthropic / Claude
    "PerplexityBot", "Perplexity-User",                         # Perplexity
    "Google-Extended",                                          # Google Gemini
    "Applebot", "Applebot-Extended",                            # Apple
    "Bingbot",                                                  # Bing and Microsoft Copilot
    "meta-externalagent",                                       # Meta AI
    "Amazonbot", "DuckAssistBot", "MistralAI-User", "CCBot",
]


def robots_txt(hide_admin=False):
    """hide_admin: the admin lives on its private host, so robots.txt doesn't mention /admin/."""
    lines = ["# atleanworld.com"]
    if INDEXING:
        lines += ["User-agent: *"] + ([] if hide_admin else ["Disallow: /admin/"]) + ["Allow: /", "",
                  "# AI search and assistants: welcome. A summary of the site is at /llms.txt"]
        lines += [f"User-agent: {name}" for name in AI_CRAWLERS]
        lines += ([] if hide_admin else ["Disallow: /admin/"]) + ["Allow: /"]
    else:
        lines += ["User-agent: *", "# Preview build: SITE_INDEXING is not \"on\", so nothing is indexed yet.", "Disallow: /"]
    lines += ["", f"Sitemap: {SITE_URL}/sitemap.xml", ""]
    return "\n".join(lines)


def llms_txt(jobs, posts):
    """/llms.txt (llmstxt.org): a plain summary of who Atlean World is and links
    to the pages that matter, for AI assistants. Rebuilt with the site, so the
    job list is always the current one."""
    lines = [
        f"# {SITE_NAME}",
        "",
        f"> {DESCRIPTION} Candidates apply for free on the job page of atleanworld.com.",
        "",
        "Key facts:",
        "",
        "- Company: Atlean World, run by Neptune Silhouette Unipessoal Lda, part of the Atlean Business Hub (https://atlean.pt).",
        "- Based at Avenida de França, 140, 4760-104 Vila Nova de Famalicão, Portugal.",
        "- What we do: international recruitment. We connect candidates who speak one or more languages with jobs abroad, "
        "and help companies hire multicultural teams.",
        f"- Destinations with open roles: {', '.join(DESTINATIONS)}.",
        "- A team of more than 50 recruiters, working in more than 20 languages and 20 countries, "
        "with more than 1,000 positions available every month.",
        "- Candidates never pay: we do not charge for applying or for our recruitment services.",
        "- How to apply: open a job at https://atleanworld.com/open-jobs/ and send the form on its page "
        "(name, email, phone, optional LinkedIn, CV in PDF or Word, and the job's questions).",
        "- Contact: careers@atleanworld.com",
        "",
        "## Main pages",
        "",
        f"- [Open jobs]({url_for('open-jobs/')}): every job we are hiring for now",
        f"- [Frequently asked questions]({url_for('faq/')}): how applying works, costs, destinations and your data",
        f"- [Employer Solutions]({url_for('employer-solutions/')}): how we recruit for companies, and a contact form",
        f"- [About us]({url_for('about-us/')}): mission, values and the team",
        f"- [Atlean Talks]({url_for('atleantalks/')}): articles on working and living abroad",
        "",
    ]
    if jobs:
        lines += ["## Open jobs", ""]
        for job in jobs:
            bits = [b for b in (job.get("location"), job.get("language") and f"{job['language']} speakers",
                                job.get("work_model"), job.get("employment_type")) if b]
            lines.append(f"- [{job['title']}]({url_for('jobs/' + job['slug'] + '/')}): {', '.join(bits)}")
        lines.append("")
    if posts:
        lines += ["## Atlean Talks articles", ""]
        for post in posts:
            excerpt = text_of(post.get("excerpt") or "")
            lines.append(f"- [{text_of(post['title'])}]({url_for(post['slug'] + '/')})" + (f": {excerpt}" if excerpt else ""))
        lines.append("")
    lines += ["## Optional", "",
              f"- [Privacy Policy]({url_for('privacy-policy/')})",
              f"- [Terms and Conditions]({url_for('terms-and-conditions/')})",
              f"- [Sitemap]({url_for('sitemap.xml')})", ""]
    return "\n".join(lines)
