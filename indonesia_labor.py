"""National labour-force survey. Both rates use the same survey and reference period."""
import csv
import json
import os
import re
from datetime import date
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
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


def bps_quarterly():
    key = os.environ.get('BPS_API_KEY')
    if key:
        url = 'https://webapi.bps.go.id/v1/api/list/model/data/domain/0000/var/2561/lang/ind/key/'+quote(key, safe='')
        try:
            with urlopen(url, timeout=25) as response:
                return api_table(json.load(response))
        except (OSError, ValueError, KeyError) as exc:
            # The issuer includes the credential in its URL. Keep that URL out of logs.
            print('BPS national data API unavailable ('+type(exc).__name__+'); checking the public table.', flush=True)
    with urlopen(BPS, timeout=20) as response:
        rows = national_table(response.read().decode('utf-8'))
    return rows


ARCHIVE = 'https://researchlab.koranperdjoeangan.com'
SEARCH = ARCHIVE + '/wp-json/wp/v2/search?search=Sakernas&subtype=dataset&per_page=100'
MONTHS = {'februari':'02', 'mei':'05', 'agustus':'08', 'november':'11'}
SOURCE_ERRORS = (OSError, HTTPException, ValueError, KeyError)


def archive_release():
    with urlopen(SEARCH, timeout=20) as response:
        index = json.load(response)
    candidates = {}
    for item in index:
        url = item['url']
        match = re.fullmatch(re.escape(ARCHIVE) + r'/dataset/dataset-ketenagakerjaan-indonesia-sakernas-([a-z]+)-(20\d{2})/', url)
        if match and match[1] in MONTHS and item.get('subtype') == 'dataset':
            period = match[2] + '-' + MONTHS[match[1]]
            if period <= date.today().isoformat()[:7]:
                candidates[period] = (url, match[1]+' '+match[2])
    if not candidates:
        raise ValueError('No dated national Sakernas dataset in the research archive')
    period = max(candidates)
    url, survey = candidates[period]
    with urlopen(url, timeout=20) as response:
        page = response.read().decode('utf-8')
    return period, archive_pair(page, survey), url


def archive_pair(page, survey):
    # Check the national scope, survey month and link to the original BPS release.
    title = re.search(r'<h1[^>]*>(.*?)</h1>', page, re.I | re.S)
    if (not title or not re.fullmatch(r'Dataset Ketenagakerjaan Indonesia\s*[—–-]\s*Sakernas\s+' + re.escape(survey),
                                      title[1].strip(), re.I)
            or not re.search(r'href=["\']https://www\.bps\.go\.id/(?:id|en)/pressrelease/', page)
            or not re.search(r'Periode data:\s*(?:</strong>)?\s*' + re.escape(survey) + r'\s*\(Sakernas\)', page, re.I)):
        raise ValueError('Unverified national Sakernas release')
    summary = re.search(r'Ringkasan indikator\s*</h2>\s*(<table\b.*?</table>)', page, re.I | re.S)
    if not summary:
        raise ValueError('National indicator summary missing')
    parser = TableRows()
    parser.feed(summary[1])
    values = {}
    labels = {'angkatan kerja':r'([\d.,]+)% dari penduduk usia kerja',
              'pengangguran terbuka':r'TPT ([\d.,]+)%'}
    for row in parser.rows:
        if len(row) != 3 or row[0].lower() not in labels:
            continue
        label = row[0].lower()
        match = re.fullmatch(labels[label], row[2], re.I)
        value = rate(match[1].replace(',', '.')) if match else None
        if value is None or label in values:
            raise ValueError('Invalid national survey percentage')
        values[label] = value
    if values.keys() != labels.keys():
        raise ValueError('Incomplete national survey rate pair')
    return [values['pengangguran terbuka'], values['angkatan kerja']]


def quarterly(previous, directory):
    rows = dict(previous.get('values', {}).get('IDN', {}))
    mirrors = dict(previous.get('archiveUrls', {}))
    with Path(__file__).with_name('data').joinpath('indonesia-sakernas.csv').open() as stream:
        baseline = max(r['period'] for r in csv.DictReader(stream) if '-' in r['period'])
    required = max(rows.keys() | {baseline})
    try:
        fresh = bps_quarterly()
    except SOURCE_ERRORS:
        fresh = {}
    for period in fresh:
        mirrors.pop(period, None)
    try:
        period, pair, url = archive_release()
        if period not in fresh:
            fresh[period] = pair
            mirrors[period] = url
    except SOURCE_ERRORS:
        pass
    if not fresh or max(fresh) < required:
        raise ValueError('Could not verify the latest saved national survey month')
    return dict(values={'IDN': {**rows, **fresh}}, archiveUrls=mirrors, cached=False)
