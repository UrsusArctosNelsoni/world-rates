"""Public sovereign yield feeds. Maturities are years, values are percentage points."""
import calendar
import csv
import io
import json
from itertools import chain
import math
import re
from collections import defaultdict
from datetime import date, datetime
from functools import lru_cache
from threading import Lock
from urllib.request import Request, urlopen
from http.client import HTTPException

import oecd_yields
import uk_gilts
import sovereign_curves

# Keep enough daily observations for multi-year charts and year-end curve comparisons.
START = date(date.today().year - 5, 1, 1)
LONG_START = date(2007, 4, 1)
CA_SERIES = {f'BD.CDN.{y}YR.DQ.YLD': y for y in (2,3,5,7,10)}
CA_SERIES.update({'TB.CDN.30D.MID': 1/12, 'TB.CDN.60D.MID': 2/12, 'TB.CDN.90D.MID': .25,
                  'TB.CDN.180D.MID': .5, 'TB.CDN.1Y.MID': 1})
DE_TERMS = range(1,31)
DE_SERIES = '+'.join(f'R{y:02}XX' for y in DE_TERMS)
US = 'https://home.treasury.gov/api/rates/manifest.json'
TREASURY_ARCHIVE = '/resource-center/data-chart-center/interest-rates/daily-treasury-rate-archives/par-yield-curve-rates-'
CA = 'https://www.bankofcanada.ca/valet/observations/' + ','.join(CA_SERIES) + '/json?start_date=' + LONG_START.isoformat()
JP_ARCHIVE = 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv'
JP = 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv'
NO = 'https://data.norges-bank.no/api/data/GOVT_GENERIC_RATES/B..?format=csv&startPeriod=' + START.isoformat()
SE_API = 'https://api.riksbank.se/swea/v1/Observations/'
AU = 'https://www.rba.gov.au/statistics/tables/csv/f2-data.csv'
DE = ('https://api.statistiken.bundesbank.de/rest/data/BBSIS/D.I.ZAR.ZI.EUR.S1311.B.A604.'
      + DE_SERIES + '.R.A.A._Z._Z.A?format=sdmx_csv&startPeriod=' + START.isoformat())

# ECB IRS supplies harmonised long-term benchmarks used for EU convergence assessment.
# Current-currency series are expressed in each market's national currency (or euro).
ECB_BASE = 'https://data-api.ecb.europa.eu/service/data/IRS/M.'
ECB_TAIL = '.L.L40.CI.0000..N.Z?format=csvdata&startPeriod=' + START.strftime('%Y-%m')
ECB_AREAS = {
    'Austria':'AT','Belgium':'BE','Bulgaria':'BG','Croatia':'HR','Cyprus':'CY',
    'Czech Republic':'CZ','Denmark':'DK','Estonia':'EE','Finland':'FI','France':'FR',
    'Greece':'GR','Hungary':'HU','Ireland':'IE','Italy':'IT','Latvia':'LV',
    'Lithuania':'LT','Luxembourg':'LU','Malta':'MT','Netherlands':'NL','Poland':'PL',
    'Portugal':'PT','Romania':'RO','Slovakia':'SK','Slovenia':'SI','Spain':'ES',
}
MARKETS = {
    **oecd_yields.MARKETS,
    'Brazil': sovereign_curves.SOURCES['Brazil'][:2],
    'Singapore': sovereign_curves.SOURCES['Singapore'][:2],
    'United States': ('U.S. Department of the Treasury, daily Treasury par yield curve rates', US),
    'Canada': ('Bank of Canada', CA),
    'Japan': ('Ministry of Finance, Japan', JP),
    'Australia': ('Reserve Bank of Australia, Statistical Table F2', AU),
    'Norway': ('Norges Bank', NO),
    'Sweden': ('Sveriges Riksbank · Swedish government bond series', SE_API + 'SEGVB10YC/' + START.isoformat()),
    'United Kingdom': (uk_gilts.SOURCE, uk_gilts.URL),
    'Germany': ('Deutsche Bundesbank, BBSIS', DE),
    **{name: ('ECB statistics, long-term interest rates for convergence purposes', ECB_BASE + code + ECB_TAIL)
       for name, code in ECB_AREAS.items()},
}
METHODS = {
    'Brazil': sovereign_curves.SOURCES['Brazil'][2],
    'United States': 'Treasury constant-maturity yields, investment basis',
    'Canada': 'Government of Canada benchmark bond yields and secondary-market Treasury bill yields',
    'Singapore': sovereign_curves.SOURCES['Singapore'][2],
    'Japan': 'Japanese government bond constant-maturity interest rates',
    'Australia': 'Interpolated Australian government bond yields, nominal',
    'Norway': 'Generic yield on the government bill or bond closest to each residual maturity',
    'Sweden': 'Swedish government bond benchmark yields, Riksbank SWEA series (underlying source: Refinitiv)',
    'United Kingdom': 'Nominal par gilt curve estimates, Bank of England Database',
    'Germany': 'Par yields derived from the federal securities term structure, annual coupons',
}
ECB_METHOD = 'Long-term government bond yield for convergence purposes; monthly average of the representative approximately ten-year instrument. The same harmonised series is also published by Eurostat (irt_lt_mcby_m).'
_ECB_LOCK = Lock()

def metadata(market):
    monthly = market in ECB_AREAS or market in oecd_yields.MARKETS
    return {**({'freshnessDays': 9} if market == 'Australia' else {}),
            'frequency': 'monthly' if monthly else 'daily',
            'methodology': oecd_yields.METHOD if market in oecd_yields.MARKETS else ECB_METHOD if monthly else METHODS[market],
            'periodConvention': 'calendar month, stored at month end' if monthly else 'observation date'}

def download(url):
    with urlopen(url, timeout=65) as response:
        return response.read().decode('cp932' if url == JP else 'utf-8-sig')

def number(value):
    if value is None or value in ('', '-', '.', 'NA', 'N/A'):
        return None
    result = float(value)
    return result if math.isfinite(result) else None

def normalize(records, start=START):
    """Drop missing cells, preserve negative yields and keep dates chronological."""
    result = {}
    for day, cells in records:
        if not start <= day <= date.today():
            continue
        values = {}
        for tenor, value in cells.items():
            observation = number(value)
            if observation is not None:
                values[int(tenor) if float(tenor).is_integer() else tenor] = observation
        if values:
            result.setdefault(day.isoformat(), {}).update(values)
    if not result:
        raise ValueError('No valid observations in the requested period')
    return [{'date': day, 'yields': result[day]} for day in sorted(result)]

def read_us(raw):
    reader = csv.DictReader(io.StringIO(raw))
    tenors = {}
    for label in reader.fieldnames or []:
        parts = label.strip().lower().split()
        if len(parts) == 2 and parts[1] in ('mo', 'month', 'yr'):
            n = float(parts[0])
            tenors[label] = int(n) if parts[1] == 'yr' else n / 12
    if 10 not in tenors.values():
        raise ValueError('Treasury ten-year column missing')
    for row in reader:
        yield datetime.strptime(row.get('Date') or row['date'], '%m/%d/%Y').date(), {t:row[k] for k,t in tenors.items()}

def treasury_observations():
    manifest = json.loads(download(US))
    paths = {entry['path'] for entry in manifest['artifacts']}
    periods = ['1990-2023'] + [str(year) for year in range(2024, date.fromisoformat(manifest['effective_date']).year + 1)]
    records = []
    for period in periods:
        path = TREASURY_ARCHIVE + period + '.csv'
        if path not in paths:
            raise ValueError('Missing Treasury annual archive for ' + period)
        records.extend(read_us(download('https://home.treasury.gov' + path)))
    return normalize(records, LONG_START)

def read_canada(raw):
    for row in json.loads(raw)['observations']:
        yield date.fromisoformat(row['d']), {tenor:row.get(key,{}).get('v') for key,tenor in CA_SERIES.items()}

def read_japan(raw):
    reader = csv.reader(io.StringIO(raw))
    headers = next(row for row in reader if row and row[0].strip() == 'Date')
    indexes = {i:int(cell[:-1]) for i,cell in enumerate(headers) if cell.endswith('Y') and cell[:-1].isdigit()}
    for row in reader:
        if row and row[0][:4].isdigit():
            day = datetime.strptime(row[0], '%Y/%m/%d').date()
            yield day, {tenor:row[i] for i,tenor in indexes.items() if i<len(row)}

def read_australia(raw):
    reader = csv.reader(io.StringIO(raw))
    headers = next(row for row in reader if row and row[0].strip() == 'Series ID')
    indexes = {i: int(m[1]) for i, code in enumerate(headers) if (m := re.fullmatch(r'FCMYGBAG(\d+)D', code))}
    if 10 not in indexes.values():
        raise ValueError('RBA nominal government benchmark columns are missing')
    for row in reader:
        if row and row[0] and row[0][0].isdigit():
            yield datetime.strptime(row[0], '%d-%b-%Y').date(), {t:row[i] for i,t in indexes.items() if i<len(row)}

def read_germany(raw):
    for row in csv.DictReader(io.StringIO(raw), delimiter=';'):
        tenor = int(row['BBK_SEIS_MATURITY'][1:3])
        yield date.fromisoformat(row['TIME_PERIOD']), {tenor:row['OBS_VALUE']}

def read_norway(raw):
    for row in csv.DictReader(io.StringIO(raw), delimiter=';'):
        key = row['TENOR']
        if key.endswith('M'):
            tenor = int(key[:-1]) / 12
        elif key.endswith('Y'):
            tenor = int(key[:-1])
        else:
            continue
        if float(tenor).is_integer():
            tenor = int(tenor)
        yield date.fromisoformat(row['TIME_PERIOD']), {tenor: row['OBS_VALUE']}

def swedish_observations():
    # Four requests per build, below the unauthenticated five-per-minute limit.
    records = []
    for years in (2, 5, 7, 10):
        url = SE_API + f'SEGVB{years}YC/' + START.isoformat()
        for row in json.loads(download(url)):
            records.append((date.fromisoformat(row['date']), {years: row['value']}))
    return normalize(records)

def read_europe(raw):
    grouped = defaultdict(list)
    for row in csv.DictReader(io.StringIO(raw)):
        if (row['REF_AREA'] in ECB_AREAS.values() or row['REF_AREA'] == 'SE') and row.get('OBS_VALUE'):
            year, month = map(int, row['TIME_PERIOD'].split('-'))
            end = date(year, month, calendar.monthrange(year,month)[1])
            grouped[row['REF_AREA']].append((end, {10:row['OBS_VALUE']}))
    return grouped

def eurostat_benchmarks():
    url = ('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/irt_lt_mcby_m'
           '?freq=M&int_rt=MCBY&sinceTimePeriod=' + START.strftime('%Y-%m'))
    data = json.loads(download(url))
    dims = data['dimension']
    if (data['id'] != ['freq', 'int_rt', 'geo', 'time'] or data['size'][:2] != [1, 1]
            or set(dims['int_rt']['category']['index']) != {'MCBY'}):
        raise ValueError('Unexpected Eurostat convergence series')
    grouped = defaultdict(list)
    for area, i in dims['geo']['category']['index'].items():
        code = 'GR' if area == 'EL' else area
        if code not in ECB_AREAS.values() and code != 'SE':
            continue
        for month, j in dims['time']['category']['index'].items():
            value = data['value'].get(str(i * data['size'][-1] + j))
            if isinstance(value, (int, float)) and math.isfinite(value):
                year, m = map(int, month.split('-'))
                grouped[code].append((date(year, m, calendar.monthrange(year,m)[1]), {10:value}))
    if not grouped:
        raise ValueError('No Eurostat convergence observations')
    return grouped


@lru_cache(maxsize=1)
def ecb_snapshot():
    # Eurostat republishes the same monthly EMU convergence criterion series.
    try:
        request = Request(ECB_BASE + ECB_TAIL, headers={'Accept': 'text/csv', 'User-Agent': 'WorldRates/1.0'})
        with urlopen(request, timeout=40) as response:
            data = read_europe(response.read().decode('utf-8-sig'))
        if not data:
            raise ValueError('Empty ECB convergence release')
        return data, None
    except (OSError, HTTPException, ValueError, KeyError) as error:
        try:
            return eurostat_benchmarks(), None
        except (OSError, HTTPException, ValueError, KeyError) as alternate:
            return {}, f'{error}; Eurostat: {alternate}'

READERS = {'United States': read_us, 'Canada': read_canada, 'Japan': read_japan,
           'Australia': read_australia, 'Germany': read_germany, 'Norway': read_norway}

def european_benchmark(code):
    with _ECB_LOCK:
        data, error = ecb_snapshot()
    if error:
        raise ValueError('ECB convergence feed: ' + error)
    return normalize(data.get(code, []))

def observations(market):
    if market == 'Singapore':
        return normalize(sovereign_curves.singapore(date.today()))
    if market == 'United States':
        return treasury_observations()
    if market == 'Japan':
        archive = read_japan(download(JP_ARCHIVE))
        current = list(read_japan(download(JP)))
        if not current:
            raise ValueError('No dated rows in the current Japanese yield file')
        return normalize(chain(archive, current), LONG_START)
    if market in oecd_yields.MARKETS:
        return oecd_yields.observations(market)
    if market == 'United Kingdom':
        return uk_gilts.observations()
    if market == 'Sweden':
        return swedish_observations()
    if market in ECB_AREAS:
        return european_benchmark(ECB_AREAS[market])
    start = LONG_START if market in ('United States', 'Japan', 'Australia', 'Canada') else START
    return normalize(READERS[market](download(MARKETS[market][1])), start)
