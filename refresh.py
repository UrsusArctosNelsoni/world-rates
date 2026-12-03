"""Refresh each market independently and produce an offline-capable preview."""
import gzip
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from sources import ECB_BASE, ECB_TAIL, ECB_METHOD, MARKETS, metadata, observations, ecb_snapshot, european_benchmark

ROOT = Path(__file__).resolve().parent

def refresh(market, previous, loader=observations, seed=None):
    source, url = MARKETS[market]
    result = dict(previous or {}, source=source, url=url, **metadata(market))
    try:
        rows = loader(market)
        result.update(rows=rows, fetched=datetime.now(timezone.utc).isoformat(), available=True)
    except (OSError, ValueError, KeyError, TypeError, StopIteration) as error:
        print(f'{market}: {error}', file=sys.stderr)
        # Retain the descriptor of the last successful source if serving older rows.
        cached = previous if previous and previous.get('rows') else seed
        result = dict(result, **(cached or {}))
        if seed and cached is seed:
            result['notice'] = 'Live source unavailable. Showing the dated fallback snapshot distributed with this app.'
        result.update(available=False)
        result.setdefault('rows', [])
        if market == 'Sweden' and not (result['rows'] and result.get('frequency') == 'daily'):
            try:
                fallback = european_benchmark('SE')
                result.update(source='ECB statistics, long-term interest rates for convergence purposes',
                              url=ECB_BASE + 'SE' + ECB_TAIL, frequency='monthly', methodology=ECB_METHOD,
                              periodConvention='calendar month, stored at month end',
                              rows=fallback, fetched=datetime.now(timezone.utc).isoformat(), available=True,
                              notice='Monthly benchmark shown while the daily Riksbank curve is unavailable.')
            except (OSError, ValueError, KeyError) as fallback_error:
                print(f'{market} monthly fallback: {fallback_error}', file=sys.stderr)
    else:
        result.pop('notice', None)
    result["tenors"] = sorted({float(t) for row in result["rows"] for t in row["yields"]})
    return result

def write(path, body):
    with NamedTemporaryFile(mode='w', dir=ROOT, delete=False, encoding='utf-8') as output:
        output.write(body)
    os.replace(output.name, path)

def main():
    ecb_snapshot.cache_clear()
    cache = ROOT / 'observations.json'
    previous = json.loads(cache.read_text()) if cache.exists() else {}
    seed_path = ROOT / 'data' / 'yield-fallback.json.gz'
    seeds = json.loads(gzip.decompress(seed_path.read_bytes())) if seed_path.exists() else {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        markets = dict(zip(MARKETS, pool.map(lambda m: refresh(m, previous.get(m), seed=seeds.get(m)), MARKETS)))
    payload = json.dumps(markets, allow_nan=False).replace('<', r'\u003c')
    write(cache, payload)
    legacy = {market: markets[market] for market in ('United States', 'Canada')}
    legacy_payload = json.dumps(legacy, allow_nan=False).replace('<', r'\u003c')
    write(ROOT / 'preview.html', (ROOT / 'dashboard.html').read_text().replace('<!--DATA-->', legacy_payload))
    for market, entry in markets.items():
        print(market, len(entry['rows']), 'observations', 'OK' if entry['available'] else 'source unavailable')

if __name__ == '__main__':
    main()
