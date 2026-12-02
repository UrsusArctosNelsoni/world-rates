"""Official benchmark observations. All yields are percentage points."""
import csv
import io
import json
import math
from datetime import date
from urllib.request import urlopen

US = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2,DGS5,DGS10,DGS30'
CA = 'https://www.bankofcanada.ca/valet/observations/BD.CDN.2YR.DQ.YLD,BD.CDN.5YR.DQ.YLD,BD.CDN.10YR.DQ.YLD/json?recent=90'
MARKETS = {'United States': ('Federal Reserve Board via FRED', US),
           'Canada': ('Bank of Canada', CA)}

def observations(market):
    url = MARKETS[market][1]
    with urlopen(url, timeout=90) as response:
        raw = response.read().decode('utf-8-sig')
    if market == 'Canada':
        records = json.loads(raw)['observations']
        rows = [(r['d'], {y: r.get(f'BD.CDN.{y}YR.DQ.YLD', {}).get('v') for y in (2, 5, 10)}) for r in records]
    else:
        records = csv.DictReader(io.StringIO(raw))
        rows = [(r['observation_date'], {y: r.get(f'DGS{y}') for y in (2, 5, 10, 30)}) for r in records]
    clean = {}
    for day, values in rows:
        if date.fromisoformat(day) > date.today():
            continue
        valid = {y: float(v) for y, v in values.items() if v not in ('', '.', None) and math.isfinite(float(v))}
        if valid:
            clean[day] = valid
    if not clean:
        raise ValueError('No usable observations')
    return [{'date': day, 'yields': clean[day]} for day in sorted(clean)[-90:]]
