"""Refresh the public, attributed sovereign YTM curves once per build."""
import json
import math
from datetime import date
from urllib.request import urlopen

BASE = 'https://atlantisdatasolutions.com'
ALIASES = {'Korea (South)': 'South Korea', 'Slovak Republic': 'Slovakia',
           'Croatia (Hrvatska)': 'Croatia', "Cote D'Ivoire (Ivory Coast)": "Côte d'Ivoire"}


def fetch(path):
    with urlopen(BASE + path, timeout=20) as response:
        return json.load(response)


def normalize(quotes, catalogue, today):
    markets = {}
    for item in catalogue['curves']:
        key = item['source_key']
        if item['family'] != 'sovereign' or key == 'Euro Area (ECB AAA)':
            continue
        latest = quotes['countries'].get(key, {})
        day = latest.get('date')
        if not day or not item.get('currency') or date.fromisoformat(day) > today:
            continue
        rates = {t: y for t,y in latest.get('key_rates', {}).items()
                 if float(t) > 0 and isinstance(y, (float,int)) and math.isfinite(y)}
        if len(rates) < 2:
            continue
        markets[ALIASES.get(key, key)] = {'id': item['curve_id'], 'currency': item['currency'],
                                          'date': day, 'yields': rates}
    if not markets:
        raise ValueError('No dated sovereign curves')
    return markets


def build(path):
    previous = json.loads(path.read_text()) if path.exists() else {}
    try:
        markets = normalize(fetch('/v1/curves/sovereign'), fetch('/v1/curves?family=sovereign'), date.today())
        # Retain a dated country curve if one issuer temporarily disappears.
        for name, cached in previous.get('markets', {}).items():
            if name not in markets or cached['date'] > markets[name]['date']:
                markets[name] = cached
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print('Sovereign curve source unavailable:', exc)
        markets = previous.get('markets', {})
    try:
        dates = sorted({date.fromisoformat(d).isoformat() for d in fetch('/api/sovereign-curves/dates')['dates']})
    except (OSError, ValueError, KeyError, TypeError):
        dates = previous.get('dates', [])
    data = {'source': 'Atlantis Data Solutions', 'url': BASE+'/sovereign-yield-curves',
            'terms': 'Attribution required for re-distribution.', 'markets': markets, 'dates': dates}
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')))
