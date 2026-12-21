"""National releases used by the daily economic monitor build."""
import csv
import html
import io
import math
import re
from datetime import date
from http.client import HTTPException
from urllib.request import Request, urlopen

NZ_INDEX = 'https://www.stats.govt.nz/indicators/gross-domestic-product-gdp/'


def page(url):
    with urlopen(url, timeout=30) as response:
        return html.unescape(response.read().decode('utf-8')).replace(r'\/', '/')


def nz_growth(_, directory):
    if 'NZL' not in directory:
        return {}
    months = {'march': 3, 'june': 6, 'september': 9, 'december': 12}
    releases = re.findall(r'/information-releases/gross-domestic-product-(march|june|september|december)-(\d{4})-quarter/', page(NZ_INDEX))
    end = date.today()
    candidates = [(year, months[month], month) for month, year in releases
                  if (int(year), months[month]) <= (end.year, end.month)]
    if not candidates:
        raise ValueError('Stats NZ GDP release missing')
    year, _, month = max(candidates)
    slug = f'gross-domestic-product-{month}-{year}-quarter'
    release = page('https://www.stats.govt.nz/information-releases/'+slug+'/')
    path = re.search(r'(/assets/Uploads/[\w./%-]+/'+slug+r'\.csv)\b', release)
    if not path:
        raise ValueError('Stats NZ GDP observations missing')
    levels = {}
    with urlopen('https://www.stats.govt.nz'+path[1], timeout=60) as response:
        for row in csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig')):
            if (row['Series_reference'] != 'SNEQ.SG01RSC00B01' or row['UNITS'] != 'Dollars'
                    or row['Group'] != 'Series, GDP(P), Chain volume, Seasonally adjusted, Total'
                    or row['STATUS'] not in ('FINAL', 'REVISED', 'PROVISIONAL') or not row['Data_value']):
                continue
            y, m = row['Period'].split('.')
            if m in ('03','06','09','12') and (int(y), int(m)) <= (end.year, end.month):
                value = float(row['Data_value'])
                if math.isfinite(value) and value > 0:
                    levels[f'{y}-Q{int(m)//3}'] = value
    return {'NZL': {p: 100*(v/levels[prior]-1) for p,v in levels.items()
                    if (prior := str(int(p[:4])-1)+p[4:]) in levels}}


OECD_ACCOUNTS = 'https://sdmx.oecd.org/public/rest/data/OECD.SDD.NAD,'
NAAG = (OECD_ACCOUNTS + 'DSD_NAAG_VI@DF_NAAG_EXP,1.0/'
        'A..LES13_FD4+B9S13..PT_B1GQ.NAAG_VI?format=csvfile')
KOR_B9 = (OECD_ACCOUNTS + 'DSD_NASEC10@DF_TABLE12_BAL,1.1/'
          'A.KOR.S13...B9.......?format=csvfile')
KOR_GDP = ('https://api.imf.org/external/sdmx/2.1/data/IMF.STA,'
           'QNEA/KOR.B1GQ.V.NSA.XDC.Q?startPeriod=1980-Q1&detail=dataonly')


def oecd_rows(url):
    req = Request(url, headers={'User-Agent': 'Mozilla/5.0 (World Rates economic data)'})
    with urlopen(req, timeout=45) as response:
        yield from csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig'))


def fiscal_release():
    # Both measures come from the same OECD table. Materialize a complete release
    # before either monitor consumes it, including on a mid-download failure.
    chapter = (OECD_ACCOUNTS + 'DSD_NAAG_VI@DF_NAAG_VI,1.0/'
               'A..LES13_FD4+LES13_FD3+B9S13..PT_B1GQ.?dimensionAtObservation=AllDimensions&format=csvfilewithlabels')
    for url in (NAAG, chapter):
        try:
            rows = list(oecd_rows(url))
            if {'B9S13', 'LES13_FD4'} <= {r.get('MEASURE') for r in rows}:
                return rows
        except (OSError, HTTPException, csv.Error):
            if url == chapter:
                raise
    raise ValueError('OECD fiscal release does not contain both requested measures')


def reported_fiscal(metric, directory, rows):
    measure, transaction = ('LES13_FD4', 'LE') if metric == 'debt' else ('B9S13', 'B9')
    result = {}
    for r in rows:
        iso, year = r['REF_AREA'], r['TIME_PERIOD']
        if (iso not in directory or not year.isdigit() or int(year) >= date.today().year
                or r['MEASURE'] != measure or r['TRANSACTION'] != transaction
                or (r['FREQ'], r['SECTOR'], r['UNIT_MEASURE'], r['UNIT_MULT']) != ('A','S13','PT_B1GQ','0')
                or r['OBS_STATUS'] not in ('A', 'P') or not r['OBS_VALUE']):
            continue
        value = float(r['OBS_VALUE'])
        if math.isfinite(value):
            result.setdefault(iso, {})[year] = value
    return result


def korean_balance(_, directory):
    # The OECD marks its derived 2025 percent ratio as estimated. Use its reported
    # B9 amount in KRW and all four observed nominal-GDP quarters instead.
    from economy_risks import read_feed
    from quarterly_fiscal import percent
    if 'KOR' not in directory:
        return {}
    gdp = {}
    for row in csv.DictReader(io.StringIO(read_feed(KOR_GDP, 'text/csv').decode('utf-8-sig'))):
        if (row['COUNTRY'], row['INDICATOR'], row['PRICE_TYPE'], row['S_ADJUSTMENT'],
                row['TYPE_OF_TRANSFORMATION'], row['FREQUENCY']) == ('KOR','B1GQ','V','NSA','XDC','Q') and row['OBS_VALUE']:
            gdp[row['TIME_PERIOD']] = float(row['OBS_VALUE'])
    values = {}
    for row in oecd_rows(KOR_B9):
        year = row['TIME_PERIOD']
        if (not year.isdigit() or int(year) >= date.today().year or row['OBS_STATUS'] not in ('A','P')
                or (row['FREQ'], row['REF_AREA'], row['SECTOR'], row['TRANSACTION'], row['UNIT_MEASURE'],
                    row['CURRENCY'], row['PRICE_BASE'], row['TRANSFORMATION'], row['TABLE_IDENTIFIER'])
                != ('A','KOR','S13','B9','XDC','KRW','V','N','T0200')
                or not row['UNIT_MULT'].isdigit() or not row['OBS_VALUE']):
            continue
        quarters = [gdp.get(f'{year}-Q{q}', 0) for q in range(1,5)]
        if all(v > 0 and math.isfinite(v) for v in quarters):
            ratio = percent(float(row['OBS_VALUE']) * 10**int(row['UNIT_MULT']), sum(quarters))
            if ratio is not None:
                values[year] = ratio
    return {'KOR': values}
