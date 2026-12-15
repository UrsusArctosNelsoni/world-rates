"""Historical forecast vintage from IMF Fiscal Monitor, 15 April 2026, pp. 38–40."""
import csv
import io
import re
import subprocess
from datetime import date
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen
from pathlib import Path

SOURCE = "https://www.imf.org/-/media/files/publications/fiscal-monitor/2026/april/english/msa.pdf"
FILE = Path(__file__).with_name("data") / "fiscal-structural-apr2026.csv"
SERIES = {"projected_r_g": {"unit": "pp"}, "gross_financing_need": {"unit": "% of GDP"}}
FEED = "IMF Fiscal Monitor structural tables"
BASE = "https://www.imf.org/-/media/files/publications/fiscal-monitor"
ALIASES = {"Hong Kong SAR": "HKG", "Korea": "KOR", "The Netherlands": "NLD",
           "Slovak Republic": "SVK", "Russian Federation": "RUS", "Türkiye": "TUR",
           "Congo, Democratic": "COD", "Congo, Republic of": "COG",
           "Côte d’Ivoire": "CIV", "Kyrgyz Republic": "KGZ", "Lao P.D.R.": "LAO"}

def describe(year, month, horizon, url):
    edition = f"{month.title()} {year}"
    for key, label, note in (
        ("projected_r_g", f"Projected interest rate minus growth, {horizon}",
         "One differential for the full forecast horizon. The year shown identifies its start. Tables A23–A25."),
        ("gross_financing_need", f"Gross public financing need, {year}",
         "Projected deficit plus maturing government debt, as a share of GDP. Table A24 IMF staff projections only."),
    ):
        SERIES[key].update(label=f"{label} ({edition} forecast)", note=f"{note} Source vintage: {edition}.",
                           source=url, feed=FEED, group="Fragility indicators")

describe(2026, "april", "2026–31", SOURCE)

def editions(today):
    for year in (today.year, today.year - 1):
        for number, month in ((10, "october"), (4, "april")):
            if (2026, 4) <= (year, number) <= (today.year, today.month):
                yield year, month

def extract(text, year, month, countries):
    """Reject an edition unless its headers, footnotes and all three tables match."""
    names = {name: iso for iso, name in countries.items()}
    names.update(ALIASES)
    chunks = re.split(r"Table A(?:23|24|25)\. [^\n]*: Structural Fiscal Indicators", text)
    if len(chunks) != 4:
        raise ValueError("Expected three structural tables")
    horizon = f"{year}–{str(year+5)[-2:]}"
    values = {}
    for table, chunk in enumerate(chunks[1:], 23):
        sections = re.split(r"(?m)^ *Average +(?=[–0-9])", chunk, maxsplit=1)
        if len(sections) != 2:
            raise ValueError(f"A{table}: missing summary row")
        header, body = sections
        rows, sources, notes = body.partition("Sources:")
        compact = " ".join(header.split())
        if not sources or horizon not in compact or "Rate–Growth" not in compact:
            raise ValueError(f"A{table}: forecast header changed")
        if not re.search(rf"(?:Fiscal Monitor|International Monetary Fund)\s*\|\s*{month} {year}", text, re.I):
            raise ValueError("Unverified edition date")
        if table == 24 and ("Gross" not in compact or "Financing" not in compact
                            or f"{year}4" not in compact or "Data are from IMF staff projections." not in notes):
            raise ValueError("A24 financing need definition changed")
        # A matching total column count alone cannot detect reordered columns.
        # Compare left-to-right header anchors before indexing a numeric row.
        for tokens in (("Pension", "Health Care", "Projected Interest", "Nonresident"),
                       (("Gross", "Debt to", "Projected Interest") if table != 25 else
                        ("Average", "Projected Interest", "Nonresident"))):
            offsets = []
            for token in tokens:
                positions = [line.index(token) for line in header.splitlines() if token in line]
                if not positions:
                    raise ValueError(f"A{table}: missing header {token}")
                offsets.append(min(positions))
            if offsets != sorted(offsets):
                raise ValueError(f"A{table}: column order changed")
        parsed = 0
        for line in rows.splitlines():
            cells = re.split(r"\s{2,}", line.strip())
            if len(cells) < 2:
                continue
            name = re.sub(r"\d+$", "", cells[0])
            iso = names.get(name)
            if not iso or iso not in countries:
                continue
            nums = [n.replace(". . .", "...") for n in cells[1:]]
            if len(nums) != (11 if table == 25 else 12) or not all(
                    re.fullmatch(r"(?:[–-]?\d+\.\d+|\.\.\.)", n) for n in nums):
                raise ValueError(f"A{table}: column mismatch for {name}")
            parsed += 1
            selected = {"projected_r_g": nums[6 if table == 25 else 7]}
            if table == 24:
                selected["gross_financing_need"] = nums[4]
            data = {k: {str(year): float(v.replace("–", "-"))} for k, v in selected.items() if v != "..."}
            if data:
                values[iso] = data
        if len(countries) > 100 and parsed < 20:
            raise ValueError(f"A{table}: insufficient recognized countries")
    return values, horizon

def python_pdf_text(binary):
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise ValueError("Install requirements-structural.txt or Poppler") from exc
    try:
        reader = PdfReader(io.BytesIO(binary))
        pages = reader.pages[-3:]
        # These landscape tables are printed sideways on portrait pages. The
        # running footer is upright and identifies the publication vintage.
        text = [pages[0].extract_text(extraction_mode="layout")]
        for page in pages:
            page.rotate(90)
            page.transfer_rotation_to_content()
            text.append(page.extract_text(extraction_mode="layout"))
        return "\n".join(text)
    except Exception as exc:
        raise ValueError("Could not extract IMF structural appendix tables") from exc

OCTOBER_2026 = "https://www.imf.org/en/publications/fm/issues/2026/10/05/fiscal-monitor-october-2026"


class AppendixLinks(HTMLParser):
    def __init__(self, issue):
        super().__init__()
        self.issue = issue
        self.href = ""
        self.label = []
        self.pdfs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.href = dict(attrs).get("href") or ""
            self.label = []

    def handle_data(self, data):
        if self.href:
            self.label.append(data)

    def handle_endtag(self, tag):
        if tag != "a" or not self.href:
            return
        url = urljoin(self.issue, self.href)
        parts = urlsplit(url)
        label = " ".join(" ".join(self.label).lower().split())
        if (parts.scheme == "https" and parts.hostname in {"www.imf.org", "imf.org"}
                and parts.path.lower().endswith(".pdf")
                and ("statistical appendix" in label or parts.path.lower().endswith("/msa.pdf"))):
            self.pdfs.append(url)
        self.href = ""


def appendix_binary(year, month):
    url = f"{BASE}/{year}/{month}/english/msa.pdf"
    try:
        with urlopen(url, timeout=8) as response:
            return response.read(8_000_001), url
    except HTTPError as exc:
        if exc.code != 404 or (year, month) != (2026, "october"):
            raise
    links = AppendixLinks(OCTOBER_2026)
    with urlopen(OCTOBER_2026, timeout=8) as response:
        links.feed(response.read(2_000_000).decode("utf-8-sig"))
    links.close()
    for alternate in dict.fromkeys(links.pdfs):
        if alternate != url:
            with urlopen(alternate, timeout=8) as response:
                return response.read(8_000_001), alternate
    raise ValueError("No downloadable structural appendix found on the IMF October issue page")


def fetch(year, month, countries):
    binary, url = appendix_binary(year, month)
    if len(binary) > 8_000_000 or not binary.startswith(b"%PDF-"):
        raise ValueError("Expected IMF appendix PDF")
    try:
        proc = subprocess.run(["pdftotext", "-layout", "-", "-"], input=binary, capture_output=True,
                              timeout=12, check=True)
        text = proc.stdout.decode()
    except FileNotFoundError:
        text = python_pdf_text(binary)
    values, horizon = extract(text, year, month, countries)
    return values, horizon, url

def collect(countries, emit):
    failures = []
    for year, month in list(editions(date.today()))[:2]:
        try:
            values, horizon, url = fetch(year, month, countries)
        except (OSError, HTTPException, ValueError, subprocess.SubprocessError) as exc:
            failures.append(f"{month.title()} {year}: {exc}")
            continue
        describe(year, month, horizon, url)
        emit(FEED, values, "; ".join(failures) or None)
        return
    describe(2026, "april", "2026–31", SOURCE)
    with FILE.open(encoding="utf-8", newline="") as stream:
        data = {row["iso"]: {key: {"2026": float(row[key])} for key in SERIES if row[key]}
                for row in csv.DictReader(stream) if row["iso"] in countries}
    emit(FEED, data, "Using archived April 2026 values. " + "; ".join(failures))
