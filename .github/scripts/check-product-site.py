"""Check the self-contained Pages artifact, including fragments and CSS assets."""
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2] / "product-site"


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.links = []
        self.errors = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        ident = attrs.get("id")
        if ident:
            if ident in self.ids:
                self.errors.append(f"duplicate id #{ident}")
            self.ids.add(ident)
        self.links.extend(value for key in ("href", "src") if (value := attrs.get(key)))


def check_asset(origin, reference):
    url = urlsplit(reference)
    if url.scheme or url.netloc:
        return
    if url.path.startswith("/"):
        raise ValueError(f"{reference} escapes the Pages project URL")
    target = (origin.parent / unquote(url.path)).resolve() if url.path else origin
    if target.is_dir():
        target = target / "index.html"
    if not target.is_relative_to(ROOT) or not target.is_file():
        raise ValueError(f"missing local file {reference}")
    if url.fragment and target.suffix == ".html":
        target_page = pages.get(target)
        if target_page is None or unquote(url.fragment) not in target_page.ids:
            raise ValueError(f"missing fragment {reference}")


pages = {}
references = {}
problems = []
for document in sorted(ROOT.rglob("*.html")):
    page = Page()
    page.feed(document.read_text(encoding="utf-8"))
    page.close()
    pages[document] = page
    references[document] = page.links
    problems.extend(f"{document.name}: {error}" for error in page.errors)
for stylesheet in sorted(ROOT.rglob("*.css")):
    css = stylesheet.read_text(encoding="utf-8")
    references[stylesheet] = [match[1].strip().strip("\"'") for match in re.finditer(r"url\(([^)]+)\)", css, re.I)]
if ROOT / "index.html" not in pages:
    problems.append("missing product-site/index.html")
for origin, links in references.items():
    for link in links:
        try:
            check_asset(origin, link)
        except ValueError as exc:
            problems.append(f"{origin.relative_to(ROOT)}: {exc}")
if problems:
    raise SystemExit("\n".join(problems))
print(f"Verified {len(pages)} HTML page(s) and their local resources.")
