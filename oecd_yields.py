"""OECD monthly 10-year government benchmarks, retrieved through FRED."""
import calendar
import csv
import io
import math
from datetime import date
from urllib.request import urlopen

CODES = {'South Korea':'KR', 'New Zealand':'NZ', 'Mexico':'MX',
         'South Africa':'ZA', 'Chile':'CL', 'Israel':'IL', 'Switzerland':'CH'}
METHOD = 'OECD Main Economic Indicators, long-term government bond yields, 10-year main benchmark; monthly observation'
BASE = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='
SOURCE = 'OECD, Main Economic Indicators via FRED (Federal Reserve Bank of St. Louis)'
IDS = {market:'IRLTLT01' + code + 'M156N' for market, code in CODES.items()}
IDS['India'] = 'INDIRLTLT01STM'
MARKETS = {market:(SOURCE, 'https://fred.stlouisfed.org/series/' + series) for market, series in IDS.items()}


def parse(raw, series, today=None):
    today = today or date.today()
    reader = csv.DictReader(io.StringIO(raw.lstrip('\ufeff')))
    if not {'observation_date', series}.issubset(reader.fieldnames or []):
        raise ValueError('OECD 10Y CSV shape changed')
    data = {}
    for row in reader:
        period = date.fromisoformat(row['observation_date'])
        if period.day != 1:
            raise ValueError('Expected FRED monthly period labels')
        day = period.replace(day=calendar.monthrange(period.year, period.month)[1])
        value = row[series]
        if day > today or value in (None, '.', ''):
            continue
        number = float(value)
        if not math.isfinite(number) or data.setdefault(day, number) != number:
            raise ValueError('Invalid monthly 10Y observation')
    if not data:
        raise ValueError('No monthly 10Y observations returned')
    return [{'date': day.isoformat(), 'yields': {10: value}} for day,value in sorted(data.items())]


def observations(market):
    series = IDS[market]
    url = BASE + series + '&cosd=' + str(date.today().year - 5) + '-01-01'
    with urlopen(url, timeout=25) as response:
        raw = response.read(1_000_001)
    if len(raw) > 1_000_000:
        raise ValueError('Unexpected OECD 10Y file size')
    return parse(raw.decode('utf-8-sig'), series)
