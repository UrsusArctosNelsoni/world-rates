"""Build the MXN pressure pilot's independently refreshed market series."""
import csv
import io
import json
import math
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen

from oecd_yields import FredTable

FRED = "https://fred.stlouisfed.org/"
BANXICO = "https://www.banxico.org.mx/SieInternet/"
CETES = BANXICO + "consultaSerieGrafica.do?s=SF43936,CF107,5&versionSerie=&l=es"
FRED_SERIES = {"spot": "DEXMXUS", "dollar": "DTWEXBGS", "us_bill": "DGS1MO"}
UNITS = {"spot": "MXN per USD", "dollar": "Jan 2006 = 100", "mx_bill": "%", "us_bill": "%"}
ERRORS = (OSError, HTTPException, ValueError, TypeError, KeyError, csv.Error)


def download(url):
    with urlopen(url, timeout=20) as response:
        body = response.read(4_000_001)
    if len(body) > 4_000_000:
        raise ValueError("Source payload exceeds expected size")
    return body.decode("utf-8-sig")


def observations(pairs, today, positive=False):
    values = {}
    for label, raw in pairs:
        day = date.fromisoformat(label)
        if isinstance(raw, str):
            raw = raw.strip()
        if day > today or raw in (None, "", ".", -989898):
            continue
        value = float(raw)
        if not math.isfinite(value) or (positive and value <= 0):
            raise ValueError("Invalid market observation")
        if values.setdefault(label, value) != value:
            raise ValueError("Conflicting observations for " + label)
    if not values:
        raise ValueError("Empty market series")
    return sorted(values.items())


class DailyFredTable(FredTable):
    """FRED publishes the long tail of the HTML table in an extra-rows div."""
    extra = False

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag == "div" and dict(attrs).get("id") == "extra-rows":
            self.extra = True

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag == "div":
            self.extra = False

    def handle_data(self, data):
        super().handle_data(data)
        if self.extra:
            self.observations.extend(line.strip().split("|") for line in data.split("#") if line.strip())


def fetch_rows(key, today):
    if key == "mx_bill":
        data = json.loads(download(CETES))
        if data.get("serie") != "SF43936" or data.get("unidades") != "Porcentajes":
            raise ValueError("Unexpected CETES series")
        return observations(data["valores"], today)

    series = FRED_SERIES[key]
    positive = key in ("spot", "dollar")
    try:
        reader = csv.DictReader(io.StringIO(download(FRED + "graph/fredgraph.csv?id=" + series)))
        if reader.fieldnames != ["observation_date", series]:
            raise ValueError("Unexpected FRED CSV columns")
        return observations(((r["observation_date"], r[series]) for r in reader), today, positive)
    except ERRORS:
        table = DailyFredTable()
        table.feed(download(FRED + "data/" + series + ".txt"))
        table.close()
        end = table.metadata.get("Date Range", "").split(" to ")[-1]
        if (table.metadata.get("Series ID") != series or table.metadata.get("Frequency") != "Daily"
                or not table.observations or table.observations[-1][0] != end):
            raise ValueError("Incomplete or unexpected FRED table")
        return observations(table.observations, today, positive)


def refresh_series(key, previous, checked):
    today = date.fromisoformat(checked[:10])
    cetes = key == "mx_bill"
    entry = {"source": "Banco de México · CETES 28-day auction" if cetes else "Federal Reserve via FRED · " + FRED_SERIES[key],
             "url": BANXICO + "generaSerieGrafica.do?s=SF43936,CF107,5&l=es" if cetes else FRED + "series/" + FRED_SERIES[key],
             "frequency": "weekly" if cetes else "daily", "unit": UNITS[key], "checkedAt": checked}
    try:
        rows = fetch_rows(key, today)
        cached = previous.get("rows", [])
        if cached and rows[-1][0] < cached[-1][0]:
            raise ValueError("Publisher returned an older endpoint")
        entry.update(rows=rows, fetchedAt=checked, status="ok")
    except ERRORS as e:
        entry.update(rows=previous.get("rows", []), fetchedAt=previous.get("fetchedAt"),
                     status="down", error=str(e)[:200])
    if entry["rows"]:
        last = entry["rows"][-1][0]
        days = (today - date.fromisoformat(last)).days
        entry.update(latestDate=last, ageDays=days)
        if entry["status"] == "ok" and days > 14:
            entry["status"] = "stale"
    return entry


def build_mexico_fx(output_path):
    """Write a complete snapshot atomically. Failed feeds retain any saved rows."""
    path = Path(output_path)
    try:
        old = json.loads(path.read_text()).get("series", {})
    except (OSError, ValueError):
        old = {}
    checked = datetime.now(timezone.utc).isoformat()
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = {key: pool.submit(refresh_series, key, old.get(key, {}), checked) for key in UNITS}
        snapshot = {"checkedAt": checked, "series": {key: job.result() for key, job in tasks.items()}}
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        temp = handle.name
        try:
            json.dump(snapshot, handle, allow_nan=False, separators=(",", ":"))
            handle.flush()
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)
    return snapshot
