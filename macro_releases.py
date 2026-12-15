"""Published economic releases. Keep individual vintages and the previous value shown at release."""
import gzip
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

BASE = 'https://www.investing.com/economic-calendar/'
SEED = Path(__file__).with_name('data') / 'market-releases.json.gz'
# Event IDs identify the country, series and change basis independently of translated URL slugs.
EVENTS = {
    'cpi': {'USA':69, 'MEX':1192, 'CAN':70, 'GBR':727, 'DEU':128, 'FRA':112,
            'ITA':178, 'CHN':743, 'JPN':1766, 'BRA':1165, 'ZAF':599,
            'ESP':401, 'CHE':71, 'SWE':1185, 'NOR':637, 'BEL':808, 'PRT':619,
            'POL':873, 'IDN':1074, 'KOR':744, 'CHL':487, 'COL':1197, 'ARG':436,
            'PER':514, 'ISR':589, 'RUS':406, 'PHL':824, 'IRL':779},
    'consumption': {'USA':904},
    'core_ppi': {'USA':62},
    'monthly_gdp': {'CAN':123, 'GBR':1792},
    'gdp': {'USA':375, 'MEX':1147, 'DEU':131, 'FRA':113, 'BRA':858, 'CAN':1024,
            'AUS':124, 'NZL':125, 'JPN':119, 'KOR':471,
            'GBR':121, 'ESP':402, 'ITA':179, 'CHN':868, 'CHE':122, 'SWE':426,
            'NOR':443, 'NLD':1447, 'PRT':865, 'POL':879, 'IDN':1072, 'COL':1151,
            'ISR':590, 'SGP':1077, 'AUT':458, 'DNK':442, 'THA':1259},
}


def published_number(value):
    return value if type(value) in (float, int) and math.isfinite(value) else None


def parse_event(raw, event_id, frequency):
    script = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', raw, re.S)
    if not script:
        raise ValueError('Missing public release data')
    store = json.loads(script[1])['props']['pageProps']['state']['economicCalendarEventStore']
    event = store['event']
    if event['event_id'] != event_id or event['event_cycle_suffix'] != frequency:
        raise ValueError('Unexpected event or frequency')
    rows = {}
    for row in [*store['occurrences'], *store.get('closestOccurrences', {}).values()]:
        if not row or row.get('event_id') != event_id or row.get('unit') != '%':
            continue
        when = row.get('occurrence_time', '')
        if not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ', when):
            continue
        rows[str(row['occurrence_id'])] = {
            'time': when, 'period': row.get('reference_period') or '',
            **{k:published_number(row.get(k)) for k in ('actual','forecast','previous')}}
    if not rows:
        raise ValueError('Empty release history')
    return dict(title=event['long_name'],url='https://www.investing.com'+event['page_link'],rows=rows)


def releases():
    data = json.loads(gzip.decompress(SEED.read_bytes())) if SEED.exists() else {}
    def refresh(job):
        iso, metric, event_id = job
        freq = 'QoQ' if metric == 'gdp' else 'MoM'
        url = BASE+'indicator-'+str(event_id)
        try:
            with urlopen(Request(url, headers={'User-Agent':'WorldRates/1.0'}), timeout=12) as response:
                result = parse_event(response.read(4_000_000).decode(),event_id,freq)
        except Exception as error:
            print(f'Release calendar · {iso} {metric}: {error}',flush=True)
            result = None
        return iso,metric,result
    jobs = [(iso,metric,n) for metric,markets in EVENTS.items() for iso,n in markets.items()]
    with ThreadPoolExecutor(max_workers=8) as pool:
        for iso,metric,result in pool.map(refresh,jobs):
            saved = data.setdefault(iso,{}).get(metric,{})
            if result or saved:
                entry = result or saved
                data[iso][metric] = {**entry, 'rows':{**saved.get('rows',{}), **(result or {}).get('rows',{})}}
    return data


if __name__ == '__main__':
    data = releases()
    SEED.write_bytes(gzip.compress(json.dumps(data,separators=(',',':')).encode(),mtime=0))
    print(sum(map(len,data.values())), 'series')
