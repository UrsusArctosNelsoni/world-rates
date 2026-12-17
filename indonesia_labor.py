"""National labour-force survey. Both rates use the same survey and reference period."""
import json
import os
import re
from datetime import date
from html.parser import HTMLParser
from urllib.parse import quote
from urllib.request import urlopen
from xml.etree import ElementTree

ADB = 'https://kidb.adb.org/api/v5/sdmx/data/ADB,DF_LFE/A.LUR_PT+LPR_RATE.INO'
BPS = ('https://www.bps.go.id/en/statistics-table/2/MjU2MSMy/'
       'quarterly-population-aged-15-years-and-over-according-to-type-of-activity.html')


def rate(value):
    try:
        value = float(value)
        return value if 0 <= value <= 100 else None
    except (TypeError, ValueError):
        return None


def annual(_, directory):
    with urlopen(ADB, timeout=25) as response:
        root = ElementTree.parse(response)
    rates = {}
    for series in root.findall('.//{*}Series'):
        key = series.get('INDICATOR')
        if (key not in ('LUR_PT','LPR_RATE') or
                tuple(series.get(k) for k in ('FREQ','ECONOMY_CODE','UNIT','UNIT_MULT')) != ('A','INO','PCT','0')):
            continue
        rates[key] = {o.get('TIME_PERIOD'):rate(o.get('OBS_VALUE')) for o in series.findall('{*}Obs')
                      if o.get('OBS_STATUS') == 'A' and o.get('DATA_SOURCE') == 'BPS Statistics Indonesia'
                      and o.get('REF_YEAR') == 'Calendar Year' and re.fullmatch(r'\d{4}', o.get('TIME_PERIOD',''))
                      and int(o.get('TIME_PERIOD')) < date.today().year}
    u, p = rates.get('LUR_PT',{}), rates.get('LPR_RATE',{})
    return {'IDN': {y:[u[y],p[y]] for y in u.keys() & p.keys() if None not in (u[y],p[y])}}


class TableRows(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.row, self.cell = [], [], None

    def handle_starttag(self, tag, attrs):
        if tag == 'tr':
            self.row = []
        elif tag in ('td','th'):
            self.cell = []

    def handle_data(self, text):
        if self.cell is not None:
            self.cell.append(text)

    def handle_endtag(self, tag):
        if tag in ('td','th') and self.cell is not None:
            self.row.append(' '.join(' '.join(self.cell).split()))
            self.cell = None
        elif tag == 'tr' and self.row:
            self.rows.append(self.row)


def national_table(html):
    parser = TableRows()
    parser.feed(html)
    months = ['February','May','August','November']
    result = {}
    year, columns, rates = None, None, {}
    for row in parser.rows:
        heading = ' '.join(row)
        if 'Quarterly Population aged 15 years and over according to type of activity'.lower() in heading.lower():
            years = re.findall(r'\b20\d{2}\b', heading)
            year, columns, rates = (years[-1] if len(years)==1 else None), None, {}
        if all(m in row for m in months) and year:
            columns = [row.index(m)-len(row) for m in months]
        if not columns or len(row)<5:
            continue
        label = row[0].lower()
        for kind, name in [('u','tingkat pengangguran terbuka'), ('p','tingkat partisipasi angkatan kerja')]:
            if name in label and '%' in label:
                rates[kind] = [rate(row[i]) for i in columns]
        if rates.keys() == {'u','p'}:
            for month,u,p in zip(('02','05','08','11'),rates['u'],rates['p']):
                period = year+'-'+month
                if None not in (u,p) and period <= date.today().isoformat()[:7]:
                    result[period] = [u,p]
    if not result:
        raise ValueError('No national quarterly unemployment and participation rates in BPS table 2561')
    return result


def api_table(data):
    if data.get('status') != 'OK' or [str(v['val']) for v in data.get('var', [])] != ['2561']:
        raise ValueError('BPS national table 2561 unavailable')
    subvar, = data['turvar']
    rows = {}
    months = {'februari':'02','mei':'05','agustus':'08','november':'11'}
    for category in data['vervar']:
        label = category['label'].lower()
        if 'tingkat pengangguran terbuka' in label:
            kind = 'u'
        elif 'tingkat partisipasi angkatan kerja' in label:
            kind = 'p'
        else:
            continue
        for year in data['tahun']:
            for month in data['turtahun']:
                m = months.get(month['label'].lower().strip())
                if not m or not re.fullmatch(r'\d{4}', str(year['label'])):
                    continue
                period = str(year['label'])+'-'+m
                key = ''.join(str(x) for x in (category['val'], 2561, subvar['val'], year['val'], month['val']))
                value = rate(data['datacontent'].get(key))
                if value is not None and period <= date.today().isoformat()[:7]:
                    rows.setdefault(period,{})[kind] = value
    pairs = {p:[v['u'],v['p']] for p,v in rows.items() if v.keys() == {'u','p'}}
    if not pairs:
        raise ValueError('BPS table had no matched national survey rates')
    return pairs


def quarterly(_, directory):
    key = os.environ.get('BPS_API_KEY')
    if key:
        url = 'https://webapi.bps.go.id/v1/api/list/model/data/domain/0000/var/2561/lang/ind/key/'+quote(key, safe='')
        try:
            with urlopen(url, timeout=25) as response:
                return {'IDN': api_table(json.load(response))}
        except (OSError, ValueError, KeyError) as exc:
            # The issuer includes the credential in its URL. Keep that URL out of logs.
            print('BPS national data API unavailable ('+type(exc).__name__+'); checking the public table.', flush=True)
    with urlopen(BPS, timeout=20) as response:
        rows = national_table(response.read().decode('utf-8'))
    return {'IDN':rows}
