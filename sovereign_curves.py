"""National nominal government yield curves, in percentage points."""
import brazil_curve
import calendar
import csv
import io
import math
import re
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from html.parser import HTMLParser
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree as ET

BANXICO = 'https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do'
MX_TABLE = BANXICO + '?accion=consultarCuadro&idCuadro=CF300&locale=en'
SNB = 'https://data.snb.ch/api/cube/rendeiduebd/data/csv/en'
SG_TABLE = 'https://eservices.mas.gov.sg/Statistics/fdanet/BenchmarkPricesAndYields.aspx'
ITALY = 'https://a2a.bancaditalia.it/infostat/dataservices/export/EN/CSV/ALL/CUBE/BANKITALIA/DIFF/BMK0100'
SOURCES = {
    'Brazil': (brazil_curve.SOURCE, brazil_curve.URL, brazil_curve.METHOD),
    'Italy': ('Banca d’Italia · BDS BMK0100', ITALY,
              'Monthly gross yields to maturity of benchmark fixed-rate Italian Treasury bonds (BTPs) in euros.'),
    'Singapore': ('Monetary Authority of Singapore · SGS benchmark issues', SG_TABLE,
                  'Closing dealer bid yields on Singapore government benchmark bills and nominal bonds in SGD.'),
    'Spain': ('Banco de España · daily interest rates, table 1.3',
              'https://www.bde.es/webbe/es/estadisticas/otras-clasificaciones/publicaciones/tipos-interes/tipos-interes.html',
              'Daily secondary-market rates on Spanish Treasury bills and nominal government bonds. The monthly bulletin also publishes 3-month and 30-year maturity bands.'),
    'Mexico': ('Banco de México · SIE CF300', MX_TABLE,
               'On-the-run peso benchmarks. CETES use published yields. BONOS yields are calculated '
               'from dirty price, coupon and days remaining. Bond labels identify Banxico benchmark '
               'buckets (3, 5, 7, 10, 20 and 30 years) and the 12-year sustainable fixed-rate bond.'),
    'Switzerland': ('Swiss National Bank · Confederation spot rates',
                    'https://data.snb.ch/en/topics/ziredev/cube/rendeiduebd',
                    'Fitted Swiss Confederation zero-coupon spot yields in CHF. Daily observations released in batches.')
}
BILLS = {'28-days': 1/12, '91-days': .25, '182-days': .5, '364-days': 1, '2-year': 2}
BONDS = {'0 to 3': 3, '3 to 5': 5, '5 to 7': 7, '7 to 10': 10, '10 to 20': 20, '20 to 30': 30}


def get(url):
    with urlopen(url, timeout=35) as response:
        return response.read()


def bono_yield(days, price, coupon):
    """Invert the 182-day coupon, actual/360 dirty-price equation for 100 pesos face."""
    if not (days > 0 and price > 0 and coupon >= 0):
        return None
    count = math.ceil(days / 182)
    elapsed = count - days / 182
    payment = coupon * 182 / 360
    def dirty(rate):
        discount = 1 / (1 + rate * 182 / 360)
        coupons = count if abs(rate) < 1e-12 else (1 - discount**count) / (rate * 182 / 360)
        return (payment * coupons + 100 * discount**count) / discount**elapsed
    low, high = -.25, 1.0
    if not dirty(low) >= price >= dirty(high):
        return None
    for _ in range(48):
        mid = (low + high)/2
        if dirty(mid) > price:
            low = mid
        else:
            high = mid
    return round(100*(low+high)/2, 6)


def mexico_records(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as book:
        strings = [''.join(el.itertext()) for el in ET.fromstring(book.read('xl/sharedStrings.xml'))]
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
    dates, inputs, records = {}, defaultdict(dict), defaultdict(dict)
    for row in sheet.iterfind('.//{*}row'):
        cells = {}
        for cell in row.iterfind('{*}c'):
            val = cell.findtext('{*}v')
            if val is not None:
                cells[cell.attrib['r'].rstrip('0123456789')] = strings[int(val)] if cell.get('t') == 's' else val
        if not dates:
            dates = {col:datetime.strptime(v,'%m/%d/%Y').date() for col,v in cells.items()
                     if re.fullmatch(r'\d\d/\d\d/\d{4}',v)}
            continue
        label = cells.get('B','').strip(' \u2003\u2002●')
        bill = re.fullmatch(r'Cetes \(Bills\) (\S+) - Yield', label)
        bond = re.fullmatch(r'Bonos \((?:Notes|Bonds)\) (\d+ to \d+) years - (Dirty price|Current coupon|Days to maturity)',label)
        sustainable = re.fullmatch(r'Bonos MS 12 year - (Dirty price|Current coupon|Days to maturity)', label)
        if not (bill or bond or sustainable):
            continue
        for col,day in dates.items():
            val = cells.get(col,'')
            if not re.fullmatch(r'-?\d+(?:\.\d+)?',val):
                continue
            if bill and bill[1] in BILLS:
                records[day][BILLS[bill[1]]] = float(val)
            elif bond or sustainable:
                term, field = (BONDS[bond[1]],bond[2]) if bond else (12,sustainable[1])
                inputs[day,term][field] = float(val)
    for (day,term),fields in inputs.items():
        if len(fields) == 3:
            rate = bono_yield(fields['Days to maturity'],fields['Dirty price'],fields['Current coupon'])
            if rate is not None:
                records[day][term] = rate
    if not any(10 in points and any(t<1 for t in points) for points in records.values()):
        raise ValueError('Banxico export contained no matched bill and benchmark bond observations')
    return records.items()


def mexico(today):
    # SIE permits up to 253 calendar days per daily table export.
    start = today - timedelta(days=750)
    while start <= today:
        end = min(today,start+timedelta(days=239))
        millis = lambda d: (d-date(1970,1,1)).days*86400000+12*3600000
        url = MX_TABLE+'&'+urlencode({'formatoXLS.x':1,'fechaInicio':millis(start),'fechaFin':millis(end)})
        yield from mexico_records(get(url))
        start = end+timedelta(days=1)


def swiss(today):
    url = SNB+'?'+urlencode({'dimSel':'D0(CHF)','fromDate':f'{today.year-5}-01-01'})
    lines = get(url).decode('utf-8-sig').splitlines()
    reader = csv.DictReader(lines[lines.index('"Date";"D0";"D1";"Value"'):],delimiter=';')
    for row in reader:
        tenor = re.fullmatch(r'(\d+)J',row['D1'])
        if row['D0']=='CHF' and tenor and row['Value']:
            yield date.fromisoformat(row['Date']),{int(tenor[1]):float(row['Value'])}

BDE = 'https://www.bde.es/webbe/es/estadisticas/compartido/datos/csv/'
SPANISH_MONTHS = 'ENE FEB MAR ABR MAY JUN JUL AGO SEP OCT NOV DIC'.split()
SPANISH_TABLES = {
    'be2206': {'00088A00094': .25, '00172A00192': .5, '00345A00376': 1},
    'be2207': {'00912A01277': 3, '01643A02007': 5, '03467A03832': 10,
               '05292A05657': 15, '10737A11132': 30},
}


def spain_monthly(today):
    for table, buckets in SPANISH_TABLES.items():
        reader = csv.reader(io.StringIO(get(BDE + table + '.csv').decode('latin1')))
        columns = next(reader)
        indexes = {next(i for i, key in enumerate(columns) if key.endswith(code + 'TIRMEP.M')): term
                   for code, term in buckets.items()}
        for row in reader:
            period = row[0].split() if row else []
            if len(period) != 2 or period[0] not in SPANISH_MONTHS:
                continue
            year, month = int(period[1]), SPANISH_MONTHS.index(period[0]) + 1
            day = date(year, month, calendar.monthrange(year, month)[1])
            points = {term: float(row[i]) for i, term in indexes.items()
                      if re.fullmatch(r'-?\d+(?:\.\d+)?', row[i])}
            if points:
                yield day, points


def spain(today):
    codes = {'D_DTES00S7': .5, 'D_DTES00U7': 1, 'D_G0B1F0ZN': 3, 'D_G0B1F0ZO': 5,
             'D_G0B1F0ZP': 10, 'D_G0B1F0ZQ': 15}
    reader = csv.reader(io.StringIO(get(BDE + 'ti_1_3.csv').decode('latin1')))
    columns = next(reader)
    indexes = {columns.index(code): term for code, term in codes.items()}
    for row in reader:
        parts = row[0].split() if row else []
        if len(parts) != 3 or not parts[0].isdigit() or parts[1] not in SPANISH_MONTHS:
            continue
        day = date(int(parts[2]), SPANISH_MONTHS.index(parts[1]) + 1, int(parts[0]))
        yield day, {term: float(row[i]) for i, term in indexes.items()
                    if re.fullmatch(r'-?\d+(?:\.\d+)?', row[i])}


def italy(today):
    with zipfile.ZipFile(io.BytesIO(get(ITALY))) as book:
        def table(name):
            return csv.DictReader(io.StringIO(book.read(name).decode('utf-8-sig')), delimiter=';')
        terms = {}
        for row in table('BMK0100_LEGEND.csv'):
            label = row.get('Description') or ''
            match = re.fullmatch(r'Gross yield of benchmark (\d+)-year BTP', label)
            if match:
                terms[row['Code']] = int(match[1])
        if 10 not in terms.values():
            raise ValueError('Italian BTP benchmark series missing')
        for row in table('BMK0100_DATA.csv'):
            if re.fullmatch(r'\d{4}/\d{2}/\d{2}', row['DATA_OSS'] or ''):
                yield datetime.strptime(row['DATA_OSS'], '%Y/%m/%d').date(), {
                    term: float(row[code]) for code, term in terms.items() if row[code]}


class MASDownloadForm(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields = {}
        self.select = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        name = attrs.get('name', '')
        if tag == 'select':
            self.select = name
        elif tag == 'option' and self.select and 'selected' in attrs:
            self.fields[self.select] = attrs['value']
        elif tag == 'input' and name and attrs.get('type') == 'hidden':
            self.fields[name] = attrs.get('value', '')
        elif tag == 'input' and name.endswith('YieldCheckBox'):
            self.fields[name] = 'on'

    def handle_endtag(self, tag):
        if tag == 'select':
            self.select = None


def singapore(today):
    form = MASDownloadForm()
    form.feed(get(SG_TABLE).decode('utf-8-sig'))
    if not any(k.endswith('BondYieldCheckBox') for k in form.fields):
        raise ValueError('MAS yield selection missing')
    for key, value in {'StartYearDropDownList': today.year - 5, 'StartMonthDropDownList': 1,
                       'EndYearDropDownList': today.year, 'EndMonthDropDownList': today.month,
                       'FrequencyDropDownList': 'D', 'DownloadButton': 'Download'}.items():
        form.fields['ctl00$ContentPlaceHolder1$' + key] = value
    with urlopen(SG_TABLE, data=urlencode(form.fields).encode(), timeout=45) as response:
        reader = csv.reader(io.StringIO(response.read().decode('utf-8-sig')))
    headers = next(row for row in reader if any('Bond Yield' in cell for cell in row))
    terms = {i: int(m[1]) / (12 if m[2] == 'Month' else 1)
             for i, cell in enumerate(headers)
             if (m := re.search(r'(\d+)-(Month|Year) (?:T-Bill|Bond) Yield$', cell))}
    year = month = None
    for row in reader:
        if len(row) != len(headers) or not row[2].isdigit():
            continue
        year = int(row[0]) if row[0] else year
        month = list(calendar.month_abbr).index(row[1]) if row[1] else month
        yield date(year, month, int(row[2])), {term: float(row[i]) for i, term in terms.items()
                                              if re.fullmatch(r'-?\d+(?:\.\d+)?', row[i])}


LOADERS = {'Brazil': brazil_curve.observations, 'Mexico': mexico, 'Switzerland': swiss, 'Spain': spain, 'Singapore': singapore, 'Italy': italy}
