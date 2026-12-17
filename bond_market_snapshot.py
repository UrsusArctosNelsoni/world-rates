"""Dated World Government Bonds overview and country snapshots, in display units."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from html import unescape
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen
import csv
import gzip
import json
import math
import re
import sys

BASE = 'https://www.worldgovernmentbonds.com'
SEED = Path(__file__).parent / 'data' / 'bond-market-snapshot.json.gz'
FAILURES = (OSError, HTTPException, ValueError, KeyError, IndexError, TypeError)


def request(path, page='/', body=None):
    headers = {'User-Agent': 'Mozilla/5.0', 'Referer': BASE + page}
    payload = None
    if body is not None:
        headers.update({'Content-Type': 'application/json; charset=UTF-8', 'Origin': BASE})
        payload = json.dumps(body).encode()
    with urlopen(Request(BASE + path, data=payload, headers=headers), timeout=15) as response:
        return response.read().decode()


def rows(table):
    for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.S):
        cells = re.findall(r'<td\b[^>]*>(.*?)</td>', row, re.S)
        if cells:
            yield row, [' '.join(unescape(re.sub('<[^>]*>', '', c)).split()) for c in cells]


def number(value):
    value = value.replace('%', '').replace('bp', '').replace(',', '').strip()
    if re.fullmatch(r'[+-]?\d+(?:\.\d+)?', value):
        return float(value)
    if value not in ('', '-', '—', 'n.a.', 'n/a'):
        raise ValueError('Unrecognized numeric cell ' + value)


def overview(data):
    date = datetime.strptime(data['lastUpdate'], '%d %b %Y %H:%M').isoformat(timespec='minutes')+'Z'
    result = {}
    for row, c in rows(data['table']):
        match = re.search(r'/country/([a-z0-9-]+)/', row)
        if not match or len(c) != 9:
            raise ValueError('Unexpected overview row')
        slug = match[1]
        result[slug] = dict(name=c[1].split(' (')[0], estimated='(*)' in c[1],
                            grade=c[2] or None, ten=number(c[3]), policy=number(c[5]),
                            spreads=[number(s) for s in c[6:9]])
    if not result or len(result) != len(list(rows(data['table']))):
        raise ValueError('Empty or duplicate market directory')
    return {'asOf': date, 'markets': result}


def curve(data):
    stamp = datetime.strptime(data['lastDataValDesc'], '%d %B %Y').date()
    terms = []
    for _, c in rows(data['mainTable']):
        if len(c) != 13:
            raise ValueError('Unexpected maturity table')
        match = re.fullmatch(r'(\d+(?:\.\d+)?) (month|year)s?', c[1], re.I)
        if not match:
            raise ValueError('Unknown maturity ' + c[1])
        months = float(match[1]) * (12 if match[2].lower() == 'year' else 1)
        day = datetime.strptime(c[-1]+' '+str(stamp.year), '%d %b %Y').date()
        if day > stamp:
            day = day.replace(year=day.year-1)
        terms.append(dict(months=months, date=day.isoformat(), value=number(c[2]),
                          changes=[number(v) for v in c[3:6]], price=number(c[7]),
                          priceChanges=[number(v) for v in c[8:11]], growth=number(c[11])))
    if not terms or len({r['months'] for r in terms}) != len(terms):
        raise ValueError('Empty or duplicate maturities')
    bands = {}
    for label, pairs in re.findall(r"name:\s*'(Latest|1M ago|6M ago|12M ago)',\s*data:\s*\[(.*?)\],\s*lineWidth", data['mainChart'], re.S):
        bands[label] = [[float(x),float(y)] for x,y in re.findall(r'\[\s*([\d.]+)\s*,\s*(-?[\d.]+)\s*\]', pairs)]
    if not bands.get('Latest'):
        raise ValueError('Missing latest curve')
    agencies = {"Standard & Poor's": "S&P", "Moody's Investors Service": "Moody's",
                "Fitch Ratings": "Fitch", "DBRS": "DBRS"}
    ratings = []
    for _, cells in rows(data['ratingTable']):
        agency, grade, outlook, updated, action = cells
        if agency in agencies and grade not in ('-', '') and updated:
            ratings.append(dict(agency=agencies[agency], grade=grade, outlook=outlook.strip('-'),
                                action=action.strip('-'), date=datetime.strptime(updated, '%d %b %Y').date().isoformat()))
    by_month = {r['months']: r['value'] for r in terms if r['value'] is not None}
    latest = dict(bands['Latest'])
    if latest.keys() != by_month.keys() or any(abs(y-by_month[m]) > .00051 for m,y in latest.items()):
        raise ValueError('Latest curve disagrees with the published table')
    history_table = data['historyTable']
    headings = re.findall(r'<th\b[^>]*class="[^"]*\brange-[^"]+"[^>]*>\s*(\d+[MY])\s*</th>', history_table)
    history = []
    for _, c in rows(history_table):
        if len(c) != len(headings) + 2:
            raise ValueError('Unexpected published history columns')
        history.append([c[0], *[number(v) for v in c[1:]]])
    return dict(date=stamp.isoformat(), terms=terms, bands=bands, ratings=ratings, history=history, historyTerms=headings)


def fetch_curve(slug):
    path = '/country/'+slug+'/'
    html = request(path)
    match = re.search(r'var jsGlobalVars\s*=\s*(\{[^\n]+?\});', html)
    if not match:
        raise ValueError('Country page configuration missing')
    config = json.loads(match[1])
    if config['COUNTRY1']['URL_PAGE'] != slug:
        raise ValueError('Country identifier mismatch')
    return curve(json.loads(request('/wp-json/country/v1/main', path, {'GLOBALVAR': config})))


BENCHMARK_ARCHIVE = Path(__file__).parent / 'data' / 'monitor-yield-closes.json'


def quarter_closes(slug):
    """Last published 10-year benchmark close in each quarter, retaining its quote date."""
    path = f'/bond-historical-data/{slug}/10-years/'
    page = request(path)
    match = re.search(r'var jsGlobalVars\s*=\s*(\{[^\n]+?\});', page)
    if not match:
        raise ValueError('Missing historical benchmark configuration')
    config = json.loads(match[1])
    if (config['FUNCTION'], config['COUNTRY1']['URL_PAGE'], config['OBJ1']['DURATA'], config['OBJ']['UNIT']) != ('Bond', slug, 120, '%'):
        raise ValueError('Unexpected historical instrument')
    data = json.loads(request('/wp-json/common/v1/historical', path, {'GLOBALVAR': config}))
    if not data['success']:
        raise ValueError('Historical quotes unavailable')
    ends = {}
    today = date.today()
    current_quarter = (today.year, (today.month - 1) // 3)
    for row in data['result']['quote'].values():
        day = date.fromisoformat(row['DATA_VAL'])
        value = row['CLOSE_VAL']
        quarter = (day.year, (day.month - 1) // 3)
        if quarter >= current_quarter or not isinstance(value, (int, float)) or not math.isfinite(value):
            continue
        if quarter not in ends or day > ends[quarter][0]:
            ends[quarter] = day, value
    if not ends:
        raise ValueError('No dated benchmark closes')
    return {day.isoformat(): value for day, value in sorted(ends.values())}


def refresh(previous):
    try:
        result = overview(json.loads(request('/wp-json/home/v1/main', body={'DUMMY': None})))
        if result['asOf'] < previous.get('asOf', ''):
            raise ValueError('Older overview received')
    except FAILURES as exc:
        print('Market overview:',exc,file=sys.stderr)
        return dict(previous, cached=True)
    result['checkedAt'] = datetime.now(timezone.utc).isoformat()
    archive = json.loads(BENCHMARK_ARCHIVE.read_text())
    def collect(item):
        slug, market = item
        prior_market = previous.get('markets', {}).get(slug, {})
        old = prior_market.get('curve')
        if slug in archive and not market.get('estimated'):
            saved = archive[slug] | prior_market.get('quarterCloses', {})
            try:
                saved.update(quarter_closes(slug))
            except FAILURES as exc:
                print(slug, 'benchmark history:', exc, file=sys.stderr)
            market['quarterCloses'] = saved
        try:
            latest = fetch_curve(slug)
            if old and latest['date'] < old['date']:
                raise ValueError('Older curve received')
            latest['checkedAt'] = datetime.now(timezone.utc).isoformat()
            market['curve'] = latest
        except FAILURES as exc:
            print(slug, 'market curve:',exc,file=sys.stderr)
            if old:
                market['curve'] = dict(old, cached=True)
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(collect, result['markets'].items()))
    return result


def build(dist):
    target = dist/'bond-market-snapshot.json'
    seed = json.loads(gzip.decompress(SEED.read_bytes()))
    previous = json.loads(target.read_text()) if target.exists() else seed
    result = refresh(previous if previous.get('asOf','') >= seed['asOf'] else seed)
    target.write_text(json.dumps(result, separators=(',', ':'), allow_nan=False))
    write_coverage(dist/'bond-market-coverage.csv', result)
    return result


def write_coverage(target, snapshot):
    with target.open('w', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['Country','Overview UTC','10Y yield (%)','10Y estimated','S&P','Bank rate (%)',
                         'Spread vs Bund (bp)','Spread vs Treasury (bp)','Spread vs bank rate (bp)',
                         'Curve date','Maturity count','Residual maturities (months)','Curve status','Country source'])
        for slug, m in sorted(snapshot['markets'].items()):
            curve = m.get('curve', {})
            terms = curve.get('terms', [])
            status = 'Missing' if not terms else 'Cached' if snapshot.get('cached') or curve.get('cached') else 'OK'
            writer.writerow([m['name'],snapshot['asOf'],m['ten'],m['estimated'],m['grade'],m['policy'],
                             *m['spreads'],curve.get('date'),len(terms),' '.join(format(r['months'],'g') for r in terms),
                             status,BASE+'/country/'+slug+'/'])


def fill_missing(snapshot, yields, rates, credit):
    """Supply dated observations where an independent provider has no series."""
    archive = json.loads(BENCHMARK_ARCHIVE.read_text())
    for slug, market in snapshot['markets'].items():
        name = 'Peru' if slug == 'peru' else market['name']
        url = BASE+'/country/'+slug+'/'
        curve_data = market.get('curve', {})
        source = 'World Government Bonds'
        existing_yield = yields.get(name, {})
        if curve_data and (not existing_yield.get('rows') or existing_yield.get('source') == source):
            grouped = {r['date']:dict(r['yields']) for r in existing_yield.get('rows', [])}
            for quote in curve_data['terms']:
                if quote['value'] is not None:
                    years = quote['months']/12
                    grouped.setdefault(quote['date'], {})[format(years, '.15g')] = quote['value']
            if grouped:
                yields[name] = dict(source=source, url=url, frequency='daily', freshnessDays=7,
                                    available=not (snapshot.get('cached') or curve_data.get('cached')),
                                    fetched=curve_data.get('checkedAt'),
                                    methodology='Published market yields by residual maturity and quote date.',
                                    tenors=sorted({float(t) for row in grouped.values() for t in row}),
                                    rows=[dict(date=d, yields=grouped[d]) for d in sorted(grouped)])
        feed = yields.get(name, {})
        if slug in archive and not market.get('estimated') and feed.get('source') == source and feed.get('url') == url:
            feed['quarterCloses'] = archive[slug] | market.get('quarterCloses', {})
            feed['historyUrl'] = BASE + '/bond-historical-data/' + slug + '/10-years/'
        existing = rates.get(name, {})
        if market['policy'] is not None and (not existing.get('rows') or existing.get('source') == source):
            rate = market['policy']
            rates[name] = dict(source=source, url=url, available=not snapshot.get('cached'), fetched=snapshot.get('checkedAt'),
                               rows=[[snapshot['asOf'][:10], rate, rate]], lastChange=None)
        history = credit['ratings'].setdefault(name, [])
        # Replace older secondary snapshots only when a fresh agency reading exists.
        refreshed = {r['agency'] for r in curve_data.get('ratings', [])}
        history[:] = [r for r in history if r.get('source') != source or r['agency'] not in refreshed]
        agencies = {r['agency'] for r in history}
        history.extend(dict(r, source=source, url=url) for r in curve_data.get('ratings', [])
                       if r['agency'] not in agencies)
        if history:
            history.sort(key=lambda r: r['date'])
        else:
            credit['ratings'].pop(name, None)
