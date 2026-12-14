"""ANBIMA nominal BRL government zero rates, with SUSEP's month-end archive."""
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from urllib.parse import urlencode
from urllib.request import urlopen

SOURCE = 'ANBIMA · nominal Brazilian federal government zero curve'
URL = 'https://www.anbima.com.br/informacoes/est-termo/CZ.asp'
ARCHIVE = 'https://www.gov.br/susep/pt-br/arquivos/arquivos-ettj'
METHOD = ('BRL nominal zero-coupon yields fitted to fixed-rate federal securities. '
          'One year is 252 business days. The 9-month and, when available, 10-year '
          'points use ANBIMA’s published Svensson parameters when the vertex is omitted. '
          'Earlier comparisons use the nearest available observation on or before the target, '
          'including SUSEP month-end archives. Dates appear in the chart legend.')


def read_curve(raw):
    day, params, longest_bond = None, None, None
    points = {}
    for line in raw.decode('latin1').splitlines():
        fields = line.strip().split('@')
        if fields[:2] == ['0', 'Data de Referencia']:
            day = datetime.strptime(fields[2], '%d/%m/%Y').date()
        elif fields[:2] == ['1', 'PREFIXADOS']:
            params = tuple(map(float, fields[2:8]))
        elif fields[0] in ('2', '3') and re.fullmatch(r'[\d,]+', fields[1]):
            value = fields[3 if fields[0] == '2' else 2].strip()
            if value:
                points[int(fields[1].replace(',', '')) / 252] = float(value)
        elif fields[:2] in (['4', 'NTN-F'], ['4', 'LTN']):
            maturity = datetime.strptime(fields[3], '%m/%d/%Y').date()
            longest_bond = max(maturity, longest_bond or maturity)
    if not day or len(points) < 2 or not all(map(math.isfinite, points.values())):
        raise ValueError('Missing dated ANBIMA nominal yields')
    if params and len(params) == 6:
        b1, b2, b3, b4, l1, l2 = params
        def fitted(t):
            x, z = l1*t, l2*t
            g, h = -math.expm1(-x)/x, -math.expm1(-z)/z
            return 100*(b1+b2*g+b3*(g-math.exp(-x))+b4*(h-math.exp(-z)))
        if min(l1, l2) > 0 and all(abs(fitted(t)-v) < .001 for t,v in points.items()):
            for term in (.75, 10):
                inside = min(points) <= term <= max(points)
                backed = (term == 10 and max(points) >= 9.5 and longest_bond and
                          (longest_bond-day).days >= 3652)
                if term not in points and (inside or backed):
                    points[term] = round(fitted(term), 4)
    return day, points


def archived(month):
    year, num = month
    path = f'{ARCHIVE}/{year}/curvazero_{year}{num:02}.txt/@@download/file'
    try:
        with urlopen(path, timeout=12) as response:
            row = read_curve(response.read())
        return row if (row[0].year, row[0].month) == month else None
    except (OSError, ValueError, IndexError):
        return None


def observations(today):
    # The daily download and archived files use identical model inputs and units.
    body = urlencode({'Idioma': 'US', 'Dt_Ref': '', 'saida': 'txt'}).encode()
    with urlopen(URL.replace('CZ.asp', 'CZ-down.asp'), data=body, timeout=30) as response:
        latest = read_curve(response.read())
    if latest[0] > today:
        raise ValueError('Future ANBIMA curve date')
    yield latest
    index = today.year * 12 + today.month - 1
    months = [(n//12, n%12+1) for n in range(index-18, index)]
    with ThreadPoolExecutor(max_workers=3) as pool:
        for row in pool.map(archived, months):
            if row and row[0] < latest[0]:
                yield row
