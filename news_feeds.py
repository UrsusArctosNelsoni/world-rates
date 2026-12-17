"""Build the headline index from publisher RSS, RDF and Atom feeds."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from http.client import HTTPException
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

FEEDS = (
    ("Federal Reserve", "Central banks", "United States",
     "https://www.federalreserve.gov/feeds/press_monetary.xml"),
    ("European Central Bank", "Central banks", "Euro area",
     "https://www.ecb.europa.eu/rss/press.html"),
    ("Bank of Japan", "Central banks", "Japan",
     "https://www.boj.or.jp/en/rss/whatsnew.xml"),
    ("Bank of Canada", "Central banks", "Canada",
     "https://www.bankofcanada.ca/content_type/press-releases/feed/"),
    ("Bank of England", "Central banks", "United Kingdom",
     "https://www.bankofengland.co.uk/rss/news"),
    ("Reserve Bank of Australia", "Central banks", "Australia",
     "https://www.rba.gov.au/rss/rss-cb-media-releases.xml"),
    ("Bank for International Settlements", "Financial stability", "Global",
     "https://www.bis.org/doclist/all_pressrels.rss"),
    ("Bureau of Economic Analysis", "Economic releases", "United States",
     "https://apps.bea.gov/rss/rss.xml"),
    ("Eurostat", "Economic releases", "European Union",
     "https://ec.europa.eu/eurostat/en/search?_estatsearchportlet_WAR_estatsearchportlet_collection=CAT_PREREL&_estatsearchportlet_WAR_estatsearchportlet_theme=PER_ECOFIN&p_p_id=estatsearchportlet_WAR_estatsearchportlet&p_p_lifecycle=2&p_p_mode=view&p_p_resource_id=atom&p_p_state=maximized"),
    ("Statistics Canada", "Economic releases", "Canada",
     "https://www150.statcan.gc.ca/n1/rss/dai-quo/0-eng.atom"),
    ("BBC Business", "Business news", "Global",
     "https://feeds.bbci.co.uk/news/business/rss.xml"),
    ("Agência Brasil · Economia", "Business news", "Brazil",
     "https://agenciabrasil.ebc.com.br/rss/economia/feed.xml"),
    ("Banco de México · CETES", "Economic releases", "Mexico",
     "https://www.banxico.org.mx/rsscb/rss?BMXC_canal=cetes&BMXC_idioma=en"),
)
MAX_BYTES = 4_000_000
WINDOW = timedelta(days=30)


def download(url):
    with urlopen(Request(url, headers={"User-Agent": "WorldRates/1.0"}), timeout=15) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("Feed exceeds size limit")
    return data


def timestamp(text):
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        dt = parsedate_to_datetime(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def headlines(raw, url, now, *, syndicated=False):
    """Retain the newest dated headline per article link across the last 30 days."""
    root = ET.fromstring(raw)
    entries = [node for node in root.iter() if node.tag.rsplit("}", 1)[-1] in {"entry", "item"}]
    articles = {}
    validated = 0
    for entry in entries:
        fields = {}
        href = ""
        for node in entry:
            key = node.tag.rsplit("}", 1)[-1]
            value = " ".join("".join(node.itertext()).split())
            if value:
                fields.setdefault(key, value)
            if key == "link" and node.get("rel", "alternate") == "alternate":
                href = node.get("href") or value or href
        title = fields.get("title")
        if not href or not title:
            continue
        try:
            link = urljoin(url, href)
            parts = urlsplit(link)
            if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username:
                continue
            date_text = next((fields[k] for k in ("published", "pubDate", "date", "updated") if k in fields), "")
            published = timestamp(date_text)
        except (TypeError, ValueError, OverflowError):
            continue
        validated += 1
        if not now - WINDOW <= published <= now:
            continue
        stamp = published.isoformat(timespec="seconds")
        if link not in articles or stamp > articles[link]["published"]:
            articles[link] = {"title": title, "url": link, "published": stamp}
            if syndicated and fields.get("source"):
                publisher = fields["source"]
                articles[link].update(publisher=publisher, title=title.removesuffix(" - " + publisher))
    if not validated and not (syndicated and root.tag == "rss" and root.find("channel") is not None and not entries):
        raise ValueError("No dated article links in publisher response")
    return sorted(articles.values(), key=lambda item: item["published"], reverse=True)[:100 if syndicated else 30]


def build_news(path, fetch=download, now=None):
    now = now or datetime.now(timezone.utc)
    try:
        previous = json.loads(path.read_text())["sources"]
    except (OSError, ValueError, KeyError):
        previous = {}
    cutoff = (now - WINDOW).isoformat(timespec="seconds")

    def refresh(spec):
        name, topic, market, url = spec
        source = dict(topic=topic, market=market, url=url)
        try:
            items = headlines(fetch(url), url, now)
            source.update(status="ok", lastSuccess=now.isoformat(), items=items)
        except (OSError, ValueError, HTTPException, ET.ParseError, LookupError) as error:
            print(f"News feed · {name}: {error}", flush=True)
            saved = previous.get(name, {})
            items = [item for item in saved.get("items", []) if item["published"] >= cutoff]
            source.update(status="unavailable", lastSuccess=saved.get("lastSuccess"), items=items)
        return name, source

    with ThreadPoolExecutor(max_workers=7) as pool:
        sources = dict(pool.map(refresh, FEEDS))
    snapshot = {"checkedAt": now.isoformat(), "sources": sources}
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as out:
        json.dump(snapshot, out, ensure_ascii=False, separators=(",", ":"))
    Path(out.name).replace(path)
    return snapshot
