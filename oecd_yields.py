"""OECD monthly 10-year government benchmarks, retrieved through FRED."""
import calendar
import csv
import io
import math
import sys
from html.parser import HTMLParser
from http.client import HTTPException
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
    return monthly_rows(((row['observation_date'], row[series]) for row in reader), today)


def monthly_rows(pairs, today, start=date.min):
    data = {}
    for label, value in pairs:
        period = date.fromisoformat(label)
        if period.day != 1:
            raise ValueError('Expected FRED monthly period labels')
        day = period.replace(day=calendar.monthrange(period.year, period.month)[1])
        if day < start or day > today or value in (None, '.', ''):
            continue
        number = float(value)
        if not math.isfinite(number) or data.setdefault(day, number) != number:
            raise ValueError('Invalid monthly 10Y observation')
    if not data:
        raise ValueError('No monthly 10Y observations returned')
    return [{'date': day.isoformat(), 'yields': {10: value}} for day,value in sorted(data.items())]


class FredTable(HTMLParser):
    """Read the two-cell metadata and observation rows from FRED's series table."""
    def __init__(self):
        super().__init__()
        self.observations = []
        self.metadata = {}
        self.table = None
        self.row = []
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == 'table':
            attrs = dict(attrs)
            if attrs.get('id') == 'data-table-observations':
                self.table = 'data'
            elif attrs.get('aria-label', '').startswith('metadata - '):
                self.table = 'metadata'
        if self.table and tag == 'tr':
            self.row = []
        if self.table and tag in ('td', 'th'):
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append(''.join(self.cell).strip())
            self.cell = None
        elif tag == 'tr' and len(self.row) == 2:
            key, value = self.row
            if self.table == 'metadata':
                self.metadata[key] = value
            elif self.table == 'data' and key != 'DATE':
                self.observations.append((key, value))
        elif tag == 'table':
            self.table = None


def table_observations(raw, series, today, start):
    table = FredTable()
    table.feed(raw)
    table.close()
    if (table.metadata.get('Series ID') != series or
            table.metadata.get('Frequency') != 'Monthly' or
            table.metadata.get('Units') != 'Percent'):
        raise ValueError('Unexpected FRED table series, frequency or units')
    # A truncated or paginated table can contain valid older rows. Require the
    # publisher's final period before marking this alternative download successful.
    latest = table.metadata.get('Date Range', '').split(' to ')[-1]
    if not table.observations or table.observations[-1][0] != latest:
        raise ValueError('Incomplete FRED observations table')
    return monthly_rows(table.observations, today, start)


def download(url):
    with urlopen(url, timeout=25) as response:
        raw = response.read(1_000_001)
    if len(raw) > 1_000_000:
        raise ValueError('Unexpected OECD 10Y file size')
    return raw.decode('utf-8-sig')


def observations(market):
    series = IDS[market]
    today = date.today()
    start = date(today.year - 5, 1, 1)
    url = BASE + series + '&cosd=' + start.isoformat()
    try:
        return parse(download(url), series, today)
    except (OSError, HTTPException, ValueError, csv.Error) as error:
        if market not in ('Chile', 'New Zealand'):
            raise ValueError(f'{series}: {error}') from error
        print(f'{series}: CSV unavailable ({error}), trying FRED series table', file=sys.stderr)
    try:
        raw = download('https://fred.stlouisfed.org/data/' + series + '.txt')
        return table_observations(raw, series, today, start)
    except (OSError, HTTPException, ValueError) as error:
        raise ValueError(f'{series}: FRED table unavailable ({error})') from error
