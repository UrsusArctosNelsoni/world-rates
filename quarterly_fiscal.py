"""Quarterly general government net lending (+) / borrowing (-), percent of GDP."""
import csv
import io
import json
from pathlib import Path
from urllib.request import Request, urlopen
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from urllib.error import HTTPError
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from economy_external import API
from economy_risks import number, read_feed


def csv_rows(url):
    return csv.DictReader(io.StringIO(read_feed(url, 'text/csv').decode('utf-8-sig')))


def percent(balance, gdp):
    numerator, denominator = number(balance), number(gdp)
    if numerator is not None and denominator is not None and denominator > 0:
        return round(100 * numerator / denominator, 6)


def bea(countries, start):
    if 'USA' not in countries:
        return {}
    code = 'AD01RC1Q027SBEA'
    values = {}
    for row in csv_rows('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + code + ',GDP'):
        day = date.fromisoformat(row['observation_date'])
        ratio = percent(row[code], row['GDP'])
        if day.day == 1 and day.month in (1, 4, 7, 10) and ratio is not None:
            values[f'{day.year}-Q{day.month // 3 + 1}'] = ratio
    return {'USA': values}


def nominal_gdp(start):
    path = API + 'QNEA/.B1GQ.V.NSA.XDC.Q?startPeriod='+start+'-Q1&detail=dataonly'
    return {(r['COUNTRY'], r['TIME_PERIOD']): r['OBS_VALUE'] for r in csv_rows(path)
            if (r['INDICATOR'], r['PRICE_TYPE'], r['S_ADJUSTMENT'], r['TYPE_OF_TRANSFORMATION'],
                r['FREQUENCY']) == ('B1GQ', 'V', 'NSA', 'XDC', 'Q')}


JAPAN_GGO = 'https://www.esri.cao.go.jp/en/sna/sddsplus/tables/ggo.xlsx'


def japan_budget(countries, start):
    if 'JPN' not in countries:
        return {}
    from openpyxl import load_workbook
    raw = read_feed(JAPAN_GGO, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    book = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    try:
        rows = list(book['GGO'].values)
    finally:
        book.close()
    if ('General Government Operations' not in str(rows[0][0]) or
            rows[1][0] != '(Billion Yen)'):
        raise ValueError('Unexpected Cabinet Office sector or monetary units')
    header = next(r for r in rows if any(re.fullmatch(r'\d{4}Q[1-4]', str(c)) for c in r))
    balance, = [r for r in rows if str(r[0]).strip().lower() == 'net lending/borrowing']
    gdp = nominal_gdp(start)
    result = {}
    for label, amount in zip(header, balance):
        if not re.fullmatch(r'\d{4}Q[1-4]', str(label)) or label[:4] < start or number(amount) is None:
            continue
        period = label.replace('Q', '-Q')
        ratio = percent(float(amount) * 1e9, gdp.get(('JPN', period)))
        if ratio is not None:
            result[period] = ratio
    return verified_balances({'JPN': result})


def oecd_budget(countries, start):
    # The IDC exchange uses ISO2 areas. Monetary observations use the declared power of ten.
    directory = json.loads((Path(__file__).parent/'data/economies.json').read_text())
    areas = {code: iso for iso, (code, _) in directory.items() if iso in countries}
    path = ('https://sdmx.oecd.org/public/rest/v1/data/OECD.SDD.NAD,DSD_NASEC1_IDC@DF_TABLE801_IDC,1.0/'
            'Q.N...S13....B9..........?format=csvfile&startPeriod='+start+'-Q1')
    gdp = nominal_gdp(start)
    result = {}
    req = Request(path, headers={'User-Agent': 'Mozilla/5.0 (World Rates economic data)'})
    with urlopen(req, timeout=45) as response:
        for r in csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig')):
            iso = areas.get(r['REF_AREA'])
            if (not iso or r['OBS_STATUS'] not in ('A', 'P') or
                    (r['FREQ'], r['ADJUSTMENT'], r['REF_SECTOR'], r['STO'], r['UNIT_MEASURE'], r['PRICES'],
                     r['TRANSFORMATION']) != ('Q', 'N', 'S13', 'B9', 'XDC', 'V', 'N')):
                continue
            p, value = r['TIME_PERIOD'], number(r['OBS_VALUE'])
            if value is not None and r['UNIT_MULT'].isdigit():
                ratio = percent(value * 10**int(r['UNIT_MULT']), gdp.get((iso, p)))
                if ratio is not None:
                    result.setdefault(iso, {})[p] = ratio
    return verified_balances(result)


def verified_balances(values):
    # A fiscal flow more than ten times quarterly GDP signals incompatible upstream
    # monetary units. Quarantine that provider's country series, including its cache.
    return {iso: periods for iso, periods in values.items()
            if all(abs(v) < 1000 for v in periods.values())}


def imf_budget(countries, start):
    path = API + 'QGFS/.SOO.S13.GNLB_T_XDC.Q?startPeriod=' + start + '-Q1&detail=dataonly'
    with ThreadPoolExecutor(max_workers=2) as pool:
        output = pool.submit(nominal_gdp, start)
        balances = csv_rows(path)
        gdp = output.result()
    values = {}
    for r in balances:
        area, period = r['COUNTRY'], r['TIME_PERIOD']
        iso = {'KOS': 'XKX', 'G163': 'EMU'}.get(area, area)
        if iso not in countries or (r['ACCOUNTS'], r['SECTOR'], r['INDICATOR'], r['FREQUENCY']) != (
                'SOO', 'S13', 'GNLB_T_XDC', 'Q'):
            continue
        ratio = percent(r['OBS_VALUE'], gdp.get((area, period)))
        if ratio is not None:
            values.setdefault(iso, {})[period] = ratio
    return verified_balances(values)


INEGI = 'https://www.inegi.org.mx/contenidos/saladeprensa/boletines'
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def inegi_budget_table(blob):
    with ZipFile(io.BytesIO(blob)) as doc:
        body = ElementTree.fromstring(doc.read('word/document.xml')).find(W + 'body')
    def text(element):
        return ''.join(t.text or '' for t in element.iter(W + 't')).strip()
    caption = []
    for element in body:
        if element.tag == W + 'p':
            caption.append(text(element))
            continue
        if element.tag != W + 'tbl':
            continue
        title = ' '.join(caption).lower()
        caption = []
        if 'financiamiento de la inversión' not in title or 'porcentaje' not in title:
            continue
        match = re.search(r'(primer|segundo|tercer|cuarto) trimestre de (\d{4})', title)
        rows = [[text(c) for c in row.findall(W + 'tc')] for row in element.findall(W + 'tr')]
        for row in rows[1:]:
            if not any('préstamo neto' in cell.lower() for cell in row):
                continue
            headers = rows[0]
            # The header merges the row number and concept. Align the sector columns from the right.
            position = next(i for i, cell in enumerate(headers) if 'S.13' in cell and 'gobierno general' in cell.lower())
            value = number(row[position - len(headers)].replace('−', '-'))
            if match and value is not None:
                quarter = ('primer', 'segundo', 'tercer', 'cuarto').index(match[1]) + 1
                return f'{match[2]}-Q{quarter}', value
    raise ValueError('Missing INEGI sector financing table')


def inegi(countries, start):
    if 'MEX' not in countries:
        return {}
    today = date.today()
    # The quarterly CSIT bulletins use this publication series from 2026 onwards.
    editions = [(year, month) for year in range(max(2026, int(start)), today.year + 1)
                for month in (2, 5, 8, 11) if (year, month) <= (today.year, today.month)]
    def release(edition):
        year, month = edition
        url = f'{INEGI}/{year}/sit/csit{year}_{month:02}.docx'
        try:
            raw = read_feed(url, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
            if raw.lstrip().startswith(b'<'):
                return None  # The publisher also serves HTML for unpublished bulletins.
            return inegi_budget_table(raw)
        except HTTPError as error:
            if error.code != 404:
                raise
        except BadZipFile as error:
            raise ValueError('Invalid INEGI bulletin') from error
    with ThreadPoolExecutor(max_workers=4) as pool:
        values = dict(row for row in pool.map(release, editions) if row is not None)
    return {'MEX': values}
