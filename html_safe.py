"""Clean HTML before it goes on a public page.

Job descriptions (from Atleable / Workable or the admin editor) and Atlean
Talks articles are HTML. build.py runs them through sanitize() so that only
formatting survives: no scripts, no event handlers (onclick=…), no
javascript: links, no forms or embedded pages except YouTube / Vimeo videos.
Standard library only.
"""
import html
import re
from html.parser import HTMLParser

ALLOWED_TAGS = {
    "p", "br", "hr", "strong", "b", "em", "i", "u", "s", "sub", "sup", "small", "mark", "code", "pre",
    "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "a", "img", "figure", "figcaption",
    "span", "div", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "iframe",
}
VOID_TAGS = {"br", "hr", "img"}
# Dropped together with everything inside them.
DROP_WITH_CONTENT = {"script", "style", "noscript", "template", "object", "embed", "applet", "svg", "math",
                     "form", "textarea", "select", "button", "frameset", "frame", "head", "title", "xml"}
ALLOWED_ATTRS = {
    "*": {"class", "title", "aria-level", "dir", "lang"},
    "a": {"href", "target", "rel"},
    "img": {"src", "alt", "width", "height", "loading", "decoding", "srcset", "sizes"},
    "ol": {"start", "type"},
    "li": {"value"},
    "td": {"colspan", "rowspan"},
    "th": {"colspan", "rowspan", "scope"},
    "iframe": {"src", "width", "height", "allowfullscreen", "frameborder", "allow", "title"},
}
URL_ATTRS = {"href", "src"}
SAFE_URL_RE = re.compile(r"^(https?:|mailto:|tel:|#|/|\.{0,2}/|[^:/?#]+(?:[/?#]|$))", re.I)
VIDEO_RE = re.compile(r"^https://(www\.)?(youtube\.com/embed/|youtube-nocookie\.com/embed/|player\.vimeo\.com/video/)", re.I)
STYLE_RE = re.compile(r"^\s*text-align\s*:\s*(left|right|center|justify)\s*;?\s*$", re.I)
CLASS_RE = re.compile(r"^[\w -]{0,120}$")


def _safe_url(value, tag):
    v = html.unescape(value or "").strip()
    compact = re.sub(r"[\s\x00-\x1f\x7f]+", "", v).lower()
    if compact.startswith(("javascript:", "vbscript:", "data:", "file:")):
        return None
    if tag == "iframe":
        return v if VIDEO_RE.match(v) else None
    if not SAFE_URL_RE.match(v):
        return None
    return v


class _Cleaner(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out = []
        self.open = []          # allowed tags still open, to close them at the end
        self.dropping = 0       # depth inside a DROP_WITH_CONTENT element

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in DROP_WITH_CONTENT:
            if tag not in VOID_TAGS:
                self.dropping += 1
            return
        if self.dropping or tag not in ALLOWED_TAGS:
            return
        kept = []
        allowed = ALLOWED_ATTRS["*"] | ALLOWED_ATTRS.get(tag, set())
        for name, value in attrs:
            name = (name or "").lower()
            if name.startswith("on") or name not in allowed | {"style"}:
                continue
            value = value if value is not None else ""
            if name == "style":
                if not STYLE_RE.match(value):
                    continue
            elif name in URL_ATTRS:
                value = _safe_url(value, tag)
                if value is None:
                    continue
            elif name == "srcset":
                if re.search(r"(javascript|vbscript|data):", value, re.I):
                    continue
            elif name == "class" and not CLASS_RE.match(value):
                continue
            elif name == "target":
                value = "_blank" if value.strip().lower() == "_blank" else ""
                if not value:
                    continue
            kept.append((name, value))
        if tag == "iframe" and not any(n == "src" for n, _ in kept):
            self.dropping += 1      # an iframe that isn't a YouTube/Vimeo video: drop it
            self.open.append("__dropped_iframe__")
            return
        if tag == "a" and any(n == "target" for n, _ in kept):
            kept = [(n, v) for n, v in kept if n != "rel"] + [("rel", "noopener noreferrer")]
        text = "".join(f' {n}="{html.escape(v, quote=True)}"' if v != "" or n not in ("allowfullscreen",) else f" {n}" for n, v in kept)
        self.out.append(f"<{tag}{text}>")
        if tag not in VOID_TAGS:
            self.open.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        tag = tag.lower()
        if tag not in VOID_TAGS and self.open and self.open[-1] == tag:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in DROP_WITH_CONTENT:
            if self.dropping and tag not in VOID_TAGS:
                self.dropping -= 1
            return
        if tag == "iframe" and self.open and self.open[-1] == "__dropped_iframe__":
            self.open.pop()
            self.dropping -= 1
            return
        if self.dropping or tag not in ALLOWED_TAGS or tag in VOID_TAGS:
            return
        if tag in self.open:
            while self.open:
                t = self.open.pop()
                if t == "__dropped_iframe__":
                    continue
                self.out.append(f"</{t}>")
                if t == tag:
                    break

    def handle_data(self, data):
        if not self.dropping:
            self.out.append(html.escape(data, quote=False))

    def handle_entityref(self, name):
        if not self.dropping:
            self.out.append(html.escape(html.unescape(f"&{name};"), quote=False))

    def handle_charref(self, name):
        if not self.dropping:
            self.out.append(html.escape(html.unescape(f"&#{name};"), quote=False))

    # comments, <!doctype>, <?php …?> and CDATA are dropped
    def handle_comment(self, data): pass
    def handle_decl(self, decl): pass
    def handle_pi(self, data): pass
    def unknown_decl(self, data): pass


def safe_url(value):
    """A link or image address that is safe in href/src ("" when it isn't)."""
    return _safe_url(value, "a") or ""


def sanitize(markup):
    """Formatting-only HTML: safe to put on a public page."""
    if not markup:
        return ""
    c = _Cleaner()
    c.feed(str(markup))
    c.close()
    for t in reversed(c.open):
        if t != "__dropped_iframe__":
            c.out.append(f"</{t}>")
    return "".join(c.out)


if __name__ == "__main__":
    tests = [
        '<p onclick="x()">Hi <b>there</b><script>alert(1)</script></p>',
        '<a href="javascript:alert(1)">x</a><a href=" JaVa&#x09;script:alert(1)">y</a><a href="https://a.pt" target="_blank">ok</a>',
        '<img src="x" onerror="alert(1)"><img src="data:text/html,hi">',
        '<iframe src="https://evil.com"></iframe><iframe class="ql-video" src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>',
        '<p style="text-align:center">c</p><p style="background:url(x)">d</p><svg><script>1</script></svg>t',
        '<ol start="3"><li aria-level="1">a &amp; b &lt;c&gt;</li></ol><!-- hi --><p>unclosed',
        '<a href="/open-jobs/">rel</a> <a href="mailto:a@b.pt">m</a> <a href="foo:bar">bad</a>',
    ]
    for t in tests:
        print(sanitize(t))
