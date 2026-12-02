"""Refresh each market independently and produce an offline-capable preview."""
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from sources import MARKETS, observations

ROOT = Path(__file__).resolve().parent

def refresh(market, previous, loader=observations):
    source, url = MARKETS[market]
    result = dict(previous or {}, source=source, url=url)
    try:
        rows = loader(market)
        result.update(rows=rows, fetched=datetime.now(timezone.utc).isoformat(), available=True)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f'{market}: {error}', file=sys.stderr)
        result.update(available=False)
        result.setdefault('rows', [])
    return result

def write(path, body):
    with NamedTemporaryFile(mode='w', dir=ROOT, delete=False, encoding='utf-8') as output:
        output.write(body)
    os.replace(output.name, path)

def main():
    cache = ROOT / 'observations.json'
    previous = json.loads(cache.read_text()) if cache.exists() else {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        markets = dict(zip(MARKETS, pool.map(lambda m: refresh(m, previous.get(m)), MARKETS)))
    payload = json.dumps(markets, allow_nan=False).replace('<', r'\u003c')
    write(cache, payload)
    write(ROOT / 'preview.html', (ROOT / 'dashboard.html').read_text().replace('<!--DATA-->', payload))
    for market, entry in markets.items():
        print(market, len(entry['rows']), 'observations', 'OK' if entry['available'] else 'source unavailable')

if __name__ == '__main__':
    main()
