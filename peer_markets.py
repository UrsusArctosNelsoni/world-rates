"""Compact peer characteristics for the country spread tables."""
import json
from datetime import date
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen

from economy_build import write_json
from global_fx import CODES

CLASSIFICATIONS = "https://api.worldbank.org/v2/country?format=json&per_page=400"
BASELINE = Path(__file__).parent / "data" / "peer-classifications.json"


def classifications():
    # Keep the December 2026 World Bank snapshot available during API outages.
    baseline = json.loads(BASELINE.read_text())
    try:
        with urlopen(CLASSIFICATIONS, timeout=10) as response:
            page, countries = json.load(response)
        if int(page["pages"]) == 1:
            baseline.update({c["id"]: [c["region"]["id"], c["incomeLevel"]["id"]]
                             for c in countries if c["region"]["id"] != "NA"})
    except (OSError, HTTPException, ValueError, KeyError, TypeError) as exc:
        print("Peer classifications · using bundled World Bank snapshot:", exc, flush=True)
    return baseline


def build_peer_markets(economy_dir, output):
    directory = json.loads((economy_dir / "index.json").read_text())["countries"]
    groups = classifications()
    year = date.today().year
    peers = {}
    for slug, item in directory.items():
        country = json.loads((economy_dir / (slug + ".json")).read_text())
        values = country["series"]["nominal_gdp_usd_bn"]["values"]
        region, income = groups.get(item["iso"], [None, None])
        peers[slug] = {"region": region, "income": income, "currency": CODES.get(item["iso2"]),
                       "gdp": {str(y): values[str(y)] for y in range(year-3, year+1)
                               if str(y) in values and values[str(y)] is not None and values[str(y)] > 0}}
    write_json(output, peers)
