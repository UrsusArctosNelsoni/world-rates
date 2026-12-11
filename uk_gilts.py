"""UK daily nominal par gilt yields, Bank of England Database (OGL v3).

Series are fitted yields in percent, across 5, 10 and 20 years. Source attribution:
Contains Bank of England Database information licensed under the Open Government
Licence v3.0. Database terms: https://www.bankofengland.co.uk/legal
"""
import csv
import io
import math
from datetime import date, datetime
from urllib.request import Request, urlopen

SOURCE = 'Bank of England Database · nominal par gilt yields · OGL v3.0'
CODES = {'IUDSNPY': 5, 'IUDMNPY': 10, 'IUDLNPY': 20}
URL = ('https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?'
       'csv.x=yes&Datefrom=01/Jan/2015&Dateto=now&SeriesCodes=IUDSNPY,IUDMNPY,IUDLNPY'
       '&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N')


def parse_gilt_csv(raw, today=None):
    """Return dated observations; exclude holidays, missing tenors and future days."""
    today = today or date.today()
    reader = csv.DictReader(io.StringIO(raw.lstrip('\ufeff')))
    if not {'DATE', *CODES}.issubset(reader.fieldnames or []):
        raise ValueError('UK gilt CSV header missing nominal par series')
    records = {}
    for row in reader:
        day = datetime.strptime(row['DATE'], '%d %b %Y').date()
        if day > today:
            continue
        values = {}
        for code, years in CODES.items():
            raw_value = (row[code] or '').strip()
            if raw_value in ('', '..', '.', 'n/a', 'N/A'):
                continue
            value = float(raw_value)
            if not math.isfinite(value):
                raise ValueError('Invalid UK gilt yield')
            values[years] = value
        if values and records.setdefault(day, values) != values:
            raise ValueError('Conflicting UK gilt observations on one date')
    if not records:
        raise ValueError('No usable UK gilt observations')
    return [{'date': day.isoformat(), 'yields': values} for day, values in sorted(records.items())]


def observations():
    req = Request(URL, headers={'User-Agent': 'World-Rates/1.0 (+https://github.com/UrsusArctosNelsoni/world-rates)',
                                'Accept': 'text/csv'})
    with urlopen(req, timeout=28) as response:
        raw = response.read(4_000_001)
    if len(raw) > 4_000_000:
        raise ValueError('Unexpected UK gilt export size')
    return parse_gilt_csv(raw.decode('utf-8-sig'))
