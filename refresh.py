"""Refresh each market independently and write the yield observations."""
import gzip
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile
from http.client import HTTPException
from csv import Error as CSVError
import sovereign_curves
from sources import normalize
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
import math
from sources import ECB_BASE, ECB_TAIL, ECB_METHOD, MARKETS, metadata, observations, ecb_snapshot, european_benchmark

ROOT = Path(__file__).resolve().parent

def refresh(market, previous, loader=observations, seed=None):
    source, url = MARKETS[market]
    result = dict(previous or {}, source=source, url=url, **metadata(market))
    try:
        rows = loader(market)
        if not rows:
            raise ValueError('No dated yield observations returned.')
        for saved in (previous,seed):
            if (saved and saved.get('source') == result['source'] and saved.get('rows')
                    and saved['rows'][-1]['date'] > rows[-1]['date']):
                raise ValueError('The source response ends before the saved observation.')
        result.update(rows=rows, fetched=datetime.now(timezone.utc).isoformat(), available=True)
    except (OSError, ValueError, KeyError, TypeError, StopIteration) as error:
        print(f'{market}: {error}', file=sys.stderr)
        # Retain the descriptor of the last successful source if serving older rows.
        cached = max((s for s in (previous,seed) if s and s.get('rows')),
                     key=lambda s:s['rows'][-1]['date'], default=None)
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

def published_italy_cache():
    """Clean deployments may only have the older bundled national-curve seed."""
    with urlopen('https://world-rates-nu.vercel.app/yields.json', timeout=12) as response:
        entry = json.load(response)['Italy']
    source, url, _ = sovereign_curves.SOURCES['Italy']
    if entry.get('source') != source or entry.get('url') != url or entry.get('frequency') != 'monthly':
        raise ValueError('Unrecognised Italian curve provenance')
    rows = entry['rows']
    previous_day = ''
    for row in rows:
        day = date.fromisoformat(row['date'])
        if (day > date.today() or row['date'] <= previous_day or not row['yields']
                or not all(math.isfinite(value) for value in row['yields'].values())):
            raise ValueError('Invalid published Italian curve')
        previous_day = row['date']
    if not rows:
        raise ValueError('Empty published Italian curve')
    return entry


def refresh_market(market, previous, seed=None):
    if market not in sovereign_curves.LOADERS:
        return refresh(market, previous, seed=seed)

    source, url, method = sovereign_curves.SOURCES[market]
    snapshots = [s for s in (previous, seed) if s and s.get('source') == source and s.get('rows')]
    newest = max(snapshots, key=lambda s: s['rows'][-1]['date'], default=None)
    try:
        rows = normalize(sovereign_curves.LOADERS[market](date.today()))
        if market == 'Italy' and newest and rows[-1]['date'] < newest['rows'][-1]['date']:
            raise ValueError('Italian curve export ends before the saved observation')
        if not any(len(row['yields']) >= 2 for row in rows):
            raise ValueError('No multi-maturity curve received')
    except (OSError, ValueError, KeyError, StopIteration, BadZipFile, ParseError, HTTPException, IndexError, CSVError) as error:
        print(f'{market} national curve: {error}', file=sys.stderr)
        if newest:
            return dict(newest, available=False, notice='National curve refresh failed. Showing the last dated curve.')
        if market in ('Brazil', 'Singapore'):
            return dict(source=source, url=url, methodology=method, frequency='daily',
                        available=False, rows=[], tenors=[])
        result = refresh(market, previous, seed=seed)
        if result['rows']:
            result['notice'] = 'National curve unavailable. Showing the dated monthly 10-year benchmark.'
        return result

    cached = {}
    for prior in (seed, previous):
        if prior and prior.get('source') == source:
            cached.update({r['date']: r for r in prior['rows'] if int(r['date'][:4]) >= date.today().year-5})
    cached.update({r['date']: r for r in rows})
    rows = [cached[d] for d in sorted(cached)]
    labels = {t: 'BONO · ' + label.replace(' to ', '–') + ' years' for label,t in sovereign_curves.BONDS.items()} if market == 'Mexico' else {}
    if labels:
        labels[12] = 'BONO MS · 12 years'
    monthly = market == 'Italy'
    result = dict(source=source, url=url, methodology=method, rows=rows, available=True, tenorLabels=labels,
                frequency='monthly' if monthly else 'daily',
                periodConvention='calendar month, stored at month end' if monthly else 'observation date',
                freshnessDays=62 if monthly else 40 if market == 'Switzerland' else 7,
                fetched=datetime.now(timezone.utc).isoformat(),
                tenors=sorted({float(t) for row in rows for t in row['yields']}))

    if market == 'Brazil':
        result['historicalLookbackDays'] = 35
    if market == 'Spain':
        try:
            monthly = normalize(sovereign_curves.spain_monthly(date.today()))
            result['monthlyCurve'] = dict(rows=monthly, frequency='monthly', available=True)
        except (OSError, ValueError, StopIteration, IndexError, HTTPException, CSVError) as error:
            print(f'Spain supplementary monthly curve: {error}', file=sys.stderr)
            old = (previous or {}).get('monthlyCurve') or (seed or {}).get('monthlyCurve')
            result['monthlyCurve'] = dict(old or {'rows': [], 'frequency': 'monthly'}, available=False)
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
    curve_seeds = ROOT / 'data' / 'national-curve-fallback.json.gz'
    if curve_seeds.exists():
        seeds.update(json.loads(gzip.decompress(curve_seeds.read_bytes())))
    try:
        published = published_italy_cache()
        local = previous.get('Italy', {})
        if (local.get('source') != published['source'] or not local.get('rows')
                or local['rows'][-1]['date'] < published['rows'][-1]['date']):
            previous['Italy'] = published
    except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f'Italian published yield cache unavailable: {error}', file=sys.stderr)
    with ThreadPoolExecutor(max_workers=5) as pool:
        markets = dict(zip(MARKETS, pool.map(lambda m: refresh_market(m, previous.get(m), seed=seeds.get(m)), MARKETS)))
    payload = json.dumps(markets, allow_nan=False).replace('<', r'\u003c')
    write(cache, payload)
    for market, entry in markets.items():
        print(market, len(entry['rows']), 'observations', 'OK' if entry['available'] else 'source unavailable')

if __name__ == '__main__':
    main()
