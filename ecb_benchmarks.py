"""Preserve dated ECB monthly averages independently of the daily yield-curve provider."""
import gzip
import json
from pathlib import Path
from urllib.request import urlopen
from http.client import HTTPException

from economy_build import write_json
from sources import ECB_AREAS, ECB_BASE, ECB_TAIL, ecb_snapshot, normalize

ARCHIVE = Path(__file__).parent/'data/ecb-monthly-benchmarks.json.gz'
TITLE = 'ECB · monthly average of the long-term government bond yield'
FILE = 'ecb-benchmarks.json'


def current_benchmarks():
    raw, _ = ecb_snapshot()
    result = {}
    for name, code in {**ECB_AREAS, 'Sweden':'SE'}.items():
        if code in raw:
            try:
                rows = normalize(raw[code])
            except ValueError:
                continue
            result[name] = {r['date']:r['yields'][10] for r in rows}
    return result


def attach_benchmarks(dist, yields):
    path = dist/FILE
    saved = json.loads(gzip.decompress(ARCHIVE.read_bytes()))
    try:
        if path.exists():
            previous = json.loads(path.read_text())
        else:
            with urlopen('https://world-rates-nu.vercel.app/'+FILE, timeout=10) as response:
                previous = json.load(response)
        for name, observations in previous.items():
            if name in saved:
                saved[name].update(observations)
    except (OSError, HTTPException, ValueError):
        pass
    live = current_benchmarks()
    for name, rows in live.items():
        saved.setdefault(name, {}).update(rows)
    for name, rows in saved.items():
        if name not in yields:
            continue
        code = 'SE' if name == 'Sweden' else ECB_AREAS[name]
        current = live.get(name, {})
        yields[name]['monthlyBenchmark'] = dict(source=TITLE, url=ECB_BASE+code+ECB_TAIL, values=rows,
                                                available=bool(current) and max(current)>=max(rows))
    write_json(path, saved)
