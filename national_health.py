"""National releases used by the daily economic monitor build."""
import csv
import html
import io
import math
import re
from datetime import date
from urllib.request import urlopen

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
