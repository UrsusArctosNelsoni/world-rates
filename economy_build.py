"""Build per-economy files so opening a country only downloads its own history."""
import gzip
import json
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import economy_quarters
import economy_external
import economy_risks
import economy_structural
import economy_wdi

ROOT = Path(__file__).resolve().parent
ADAPTERS = (economy_external, economy_wdi, economy_risks, economy_structural, economy_quarters)
NIIP_RATIO = "niip_gdp"
RATIO_FEED = "NIIP and nominal GDP"


def slugify(name):
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub("[^a-z0-9]+", "-", ascii_name.lower()).strip("-")


def write_json(path, content):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    temp.replace(path)


def previous_country(path):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, ValueError):
        return {}


def source_metadata(meta):
    url = meta.get("sourceUrl") or meta["source"]
    host = urlparse(url).hostname or ""
    publishers = {"imf.org": "IMF", "worldbank.org": "World Bank", "bis.org": "BIS"}
    publisher = next((v for k, v in publishers.items() if host == k or host.endswith("." + k)), host)
    label = meta["source"] if meta.get("sourceUrl") else publisher or host
    return {**meta, "sourceUrl": url, "source": label,
            "note": meta.get("note") or meta.get("methodology")}


def join_niip(country):
    series = country["series"]
    niip = series["niip"]["values"]
    gdp = series["nominal_gdp_usd_bn"]["values"]
    ratios = {}
    for year, denominator in gdp.items():
        # Match annual GDP to the year-end stock. Never sum IIP quarters.
        if not re.fullmatch(r"\d{4}", year):
            continue
        position = niip.get(year, niip.get(year + "-Q4"))
        if position is not None and denominator > 0:
            ratios[year] = round(100 * position / denominator, 6)
    return ratios


def run_adapter(adapter, countries):
    results = {}
    expected = {v["feed"] for v in adapter.SERIES.values()}
    def emit(feed, data, error=None):
        if feed not in expected:
            raise ValueError("Unexpected economic data feed " + feed)
        results[feed] = (data, str(error) if error else None)
    try:
        adapter.collect(countries, emit)
    except Exception as exc:
        # A failed upstream must not take the bond terminal or other adapters down.
        print(f"Economic source {adapter.__name__}: {exc}", flush=True)
    for feed in expected - results.keys():
        results[feed] = ({}, "Source returned no refresh result.")
    return results


def record_coverage(feeds, country):
    covered = set()
    for series in country["series"].values():
        latest = {}
        for period in series["values"]:
            quarterly = "-Q" in period
            source = series.get("quarterly", series) if quarterly else series
            feed = source["feed"]
            if feed not in feeds:
                feeds[feed] = dict(country["feeds"][feed], countries=0)
            label = "latestQuarter" if quarterly else "latestYear"
            feeds[feed][label] = max(feeds[feed].get(label, ""), period)
            covered.add(feed)
            end = period if quarterly else period + "-Q4"
            if end > latest.get(feed, ("", ""))[0]:
                latest[feed] = (end, period)
        for feed, (_, period) in latest.items():
            counts = feeds[feed].setdefault("observationPeriods", {})
            counts[period] = counts.get(period, 0) + 1
    for feed in covered:
        feeds[feed]["countries"] += 1


def build_economy(output, adapters=ADAPTERS, directory=None):
    directory = directory or json.loads((ROOT / "data/economies.json").read_text())
    countries = {iso: name for iso, (_, name) in directory.items()}
    output.mkdir(parents=True, exist_ok=True)
    checked = datetime.now(timezone.utc).isoformat()
    results = {}
    with ThreadPoolExecutor(max_workers=len(adapters)) as executor:
        for result in executor.map(lambda adapter: run_adapter(adapter, countries), adapters):
            results.update(result)
    schema = {key: source_metadata(meta) for adapter in adapters for key, meta in adapter.SERIES.items()}
    schema[NIIP_RATIO] = dict(label="Net international investment position / GDP",
        group="Fragility indicators", unit="%", source="IMF IIP and World Bank GDP",
        sourceUrl="https://data.imf.org/Datasets/IIP", feed=RATIO_FEED,
        note="Year-end external assets less liabilities divided by annual GDP in current US dollars, times 100.")
    dependencies = [schema["niip"]["feed"], schema["nominal_gdp_usd_bn"]["feed"]]
    ratio_error = "One or more inputs failed to refresh." if any(results[f][1] for f in dependencies) else None
    results[RATIO_FEED] = ({}, ratio_error)
    feeds = {}
    labels = {"bop": "IMF balance of payments", "iip": "IMF international investment position",
              RATIO_FEED: "Net international investment position / GDP"}
    labels.update({v["feed"]: v["label"] for v in schema.values() if v["feed"].startswith("wdi_")})
    for feed, (payload, error) in results.items():
        status = "down" if error else "ok"
        detail = error
        if feed == economy_structural.FEED and error and payload:
            status = "archived"
            detail = "Showing an earlier IMF Fiscal Monitor edition. " + error
        feeds[feed] = {"status": status, "checkedAt": checked, "detail": detail,
                       "countries": 0, "label": labels.get(feed, feed)}
    # Clean deployments have no previous country files. Retain the observed WDI
    # calibration history on an outage, with its original years and cached status.
    archive = {}
    archived_keys = {'ca_gdp': economy_wdi.CURRENT_ACCOUNT, 'nominal_gdp_usd_bn': economy_wdi.GDP}
    if any(results.get('wdi_' + key, ({}, None))[1] for key in archived_keys):
        with gzip.open(ROOT / 'data/wdi-external-baseline.json.gz', 'rt') as raw:
            archive = json.load(raw)
    catalog = {}
    for iso, (iso2, name) in directory.items():
        slug = slugify(name)
        path = output / (slug + ".json")
        previous = previous_country(path)
        country = {"iso": iso, "name": name, "series": {}, "feeds": {}}
        for feed, (payload, error) in results.items():
            old_check = previous.get("feeds", {}).get(feed, {})
            country["feeds"][feed] = {**{k: v for k, v in feeds[feed].items() if k not in ("countries",)},
                "successAt": old_check.get("successAt") if error else checked, "cached": False}
        for key, meta in schema.items():
            if key == NIIP_RATIO:
                continue
            payload, error = results[meta["feed"]]
            incoming = payload.get(iso, {}).get(key, {})
            if error and not (meta["feed"] == economy_structural.FEED and payload):
                cached = previous.get("series", {}).get(key, {}).get("values", {})
                if key in archived_keys:
                    raw = archive.get(archived_keys[key], {}).get(iso, {})
                    cached = {**economy_wdi._transform(key, raw), **cached}
                if cached.keys() - incoming.keys():
                    country["feeds"][meta["feed"]]["cached"] = True
                incoming = {**cached, **incoming}
            country["series"][key] = {**meta, "values": incoming}
        country["series"][NIIP_RATIO] = {**schema[NIIP_RATIO], "values": join_niip(country)}
        country["feeds"][RATIO_FEED]["cached"] = any(country["feeds"][f]["cached"] for f in dependencies)
        if economy_quarters.GDP in results:
            economy_quarters.add_quarters(country, previous)
        record_coverage(feeds, country)
        catalog[slug] = {"name": name, "iso": iso, "iso2": iso2}
        write_json(path, country)
    write_json(output / "index.json", {"checkedAt": checked, "countries": catalog, "feeds": feeds})
    for feed, result in feeds.items():
        print(f"Economic Environment · {feed}: {result['status']} · {result['countries']} economies"
              + (f" · {result['detail']}" if result['detail'] else ""), flush=True)


if __name__ == "__main__":
    build_economy(ROOT / "dist/economy")
