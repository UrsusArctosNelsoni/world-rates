"""Quarter-aligned Economy Health pilot. Inputs and displayed history use reported observations."""
import calendar
import csv
import io
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPException
from pathlib import Path
from statistics import median

from quarterly_macro import fetch, lag_period, quarter_averages, quarter_from_month

PILOTS = {'united-states': 'United States', 'mexico': 'Mexico', 'brazil': 'Brazil'}
FRED = 'https://fred.stlouisfed.org/series/'
IBGE = 'https://apisidra.ibge.gov.br/values/t/4093/n1/all/v/{}/p/all/c2/6794'
TARGETS = {
    'united-states': 'https://www.federalreserve.gov/faqs/economy_14400.htm',
    'mexico': 'https://www.banxico.org.mx/publicaciones-y-prensa/presentaciones/%7B76A56204-295B-681C-AB1A-CF8E8EA49A60%7D.pdf',
    'brazil': 'https://www.bcb.gov.br/controleinflacao/historicometas',
}
LABOR = {
    'united-states': ('UNRATE', 'EMRATIO'),
    'mexico': ('LRHUTTTTMXM156S', 'LREM64TTMXQ156N'),
    'brazil': ('4099', '4097'),
}
RESILIENCE = ('government_debt', 'budget_balance', 'ca_gdp', 'reserves_gdp', 'credit_gap', 'dsr_gap')
SEED = Path(__file__).parent / 'data/health-surveys.json'
MAX_AGE_DAYS = 150


def read(path):
    return json.loads(path.read_text()) if path.exists() else {}


def fetch_series(code):
    if code.isdigit():
        rows = json.loads(fetch(IBGE.format(code), 'application/json'))[1:]
        return {row['D3C'][:4] + '-Q' + row['D3C'][-1]: float(row['V'])
                for row in rows if row['V'] not in ('...', '..', '-', 'X') and row['D2C'] == code}
    raw = fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + code, 'text/csv')
    values = {r['observation_date'][:7]: float(r[code]) for r in csv.DictReader(io.StringIO(raw))
              if r[code] not in ('', '.') and r['observation_date'] >= '2015'}
    if code == 'LREM64TTMXQ156N':
        return {quarter_from_month(int(p[:4]), int(p[5:])): v for p, v in values.items()}
    return values


def refresh_series(previous):
    def load(code):
        try:
            rows = {p: v for p, v in fetch_series(code).items() if math.isfinite(v)}
            if not rows:
                raise ValueError('empty series')
            return code, {'values': rows, 'cached': False}
        except (OSError, HTTPException, ValueError, KeyError, IndexError, ArithmeticError) as exc:
            print(f'Economy Health {code}: {exc}', flush=True)
            return code, {**previous.get(code, {}), 'cached': True}
    codes = ['PCEPI', *(code for pair in LABOR.values() for code in pair)]
    with ThreadPoolExecutor(max_workers=len(codes)) as pool:
        return dict(pool.map(load, codes))


def target(slug, year):
    if slug == 'brazil':
        # IPCA target and tolerance, effective for each observation year.
        center = {2019: 4.25, 2020: 4, 2021: 3.75, 2022: 3.5, 2023: 3.25}.get(year, 3)
        return center, 1.5
    return (2, 0) if slug == 'united-states' else (3, 1)


def bounded(value):
    return round(max(0, min(100, value)), 1)


def quarter_end(period):
    month = 3 * int(period[-1])
    year = int(period[:4])
    return date(year, month, calendar.monthrange(year, month)[1])


def metric(label, source, url, values, cached=False):
    return dict(label=label, source=source, url=url, values=values, cached=cached)


def quarter_values(series):
    rows = series.get('values', {})
    if any('-Q' in p for p in rows):
        return rows
    return quarter_averages(rows)


def yoy_from_levels(levels):
    result = {}
    for p, value in levels.items():
        prior = levels.get(str(int(p[:4]) - 1) + p[4:])
        if prior and prior > 0:
            result[p] = 100 * (value / prior - 1)
    return result


def score_quarter(slug, q, metrics, jobs, prices):
    growth = metrics['growth']['values']
    g = growth.get(q)
    baseline = [growth[p] for i in range(1, 13) if (p := lag_period(q, i)) in growth]
    growth_score = None
    if g is not None and len(baseline) >= 4:
        normal = median(baseline)
        spread = max(1, median(abs(x-normal) for x in baseline))
        growth_score = bounded(60 + 12*(g-normal)/spread)
        if g <= 0:
            growth_score = min(growth_score, bounded(40 + 10*g))
    prior = lag_period(q, 4)
    u, e = jobs
    work_score = None
    if all(p in s for s in jobs for p in (q, prior)):
        work_score = bounded(50 + 12.5 * ((u[prior]-u[q]) + (e[q]-e[prior])))
    pi = prices.get(q)
    center, band = target(slug, int(q[:4]))
    price_score = None
    if pi is not None:
        distance = abs(pi-center)
        price_score = bounded(100 - 5*min(distance, band) - 15*max(0, distance-band))
    parts = [growth_score, work_score, price_score]
    return dict(period=q, components=parts, score=round(sum(parts)/3) if None not in parts else None,
                readings=[g, u.get(q), e.get(q), pi], target=center, band=band)


def build_country(slug, dist, surveys, today):
    macro = read(dist/'quarterly-macro'/f'{slug}.json')
    econ = read(dist/'economy'/f'{slug}.json').get('series', {})
    metrics = {}
    for key, kind, freq in [('growth', 'gdp', 'quarterly'), ('cpi', 'cpi', 'monthly')]:
        series = macro.get(kind, {}).get(freq, {})
        values = {p: pair[1] for p, pair in series.get('values', {}).items()
                  if len(pair) > 1 and pair[1] is not None}
        metrics[key] = metric('Real GDP · YoY' if key == 'growth' else 'Headline CPI · YoY',
                              series.get('source'), series.get('url'), values)
    prices = metrics['cpi']
    if slug == 'united-states':
        pce = surveys['PCEPI']
        prices = metric('Headline PCE · YoY', 'BEA via FRED', FRED+'PCEPI',
                        yoy_from_levels(pce.get('values', {})), pce['cached'])
    metrics['prices'] = prices
    # End-quarter twelve-month inflation uses the actual March, June, September or December print.
    price_quarters = {quarter_from_month(int(p[:4]), int(p[5:])): v for p, v in prices['values'].items()
                      if int(p[5:]) % 3 == 0}
    jobs = []
    for key, code in zip(('unemployment', 'employment'), LABOR[slug]):
        survey = surveys[code]
        label = 'Unemployment rate' if key == 'unemployment' else 'Employment-to-population ratio'
        if slug == 'mexico' and key == 'employment':
            label += ' · ages 15–64'
        source = 'IBGE · PNAD Contínua' if code.isdigit() else ('BLS' if slug == 'united-states' else 'OECD')+' via FRED'
        metrics[key] = metric(label, source, IBGE.format(code) if code.isdigit() else FRED+code,
                              survey.get('values', {}), survey['cached'])
        jobs.append(quarter_values(survey))
    last_completed = quarter_from_month(today.year, today.month)
    if quarter_end(last_completed) > today:
        last_completed = lag_period(last_completed, 1)
    periods = sorted(q for q in set(metrics['growth']['values']) | {last_completed} if '2019' <= q <= last_completed)
    history = {q: score_quarter(slug, q, metrics, jobs, price_quarters) for q in periods}
    # Use the latest published GDP quarter, or the most recent completed quarter when GDP is overdue.
    gdp_quarters = [q for q in metrics['growth']['values'] if q <= last_completed]
    current = max(gdp_quarters, default=last_completed)
    if (today-quarter_end(current)).days > MAX_AGE_DAYS:
        current = last_completed
    headline = None
    if gdp_quarters:
        p = max(gdp_quarters)
        qoq = macro['gdp']['quarterly']['values'][p][0]
        if qoq is not None:
            us = slug == 'united-states'
            headline = dict(period=p, value=100*((1+qoq/100)**4-1) if us else qoq,
                            basis='QoQ annualized' if us else 'QoQ')
    for s in metrics.values():
        if 'values' in s:
            values = s.pop('values')
            p = max(values, default=None)
            s['latest'] = [p, values.get(p)]
    resilience = []
    for key in RESILIENCE:
        s = econ.get(key, {})
        obs = s.get('values', {})
        periods = [p for p, v in obs.items() if isinstance(v, (int, float))]
        p = max(periods, key=lambda p: (p[:4], p[-1] if '-Q' in p else '4', len(p)==4), default=None)
        origin = s.get('quarterly', s) if p and '-Q' in p else s
        resilience.append(dict(key=key, label=s.get('label', key), period=p, value=obs.get(p),
                               unit=s.get('unit'), source=origin.get('source'), url=origin.get('sourceUrl')))
    annual = econ.get('nominal_gdp_usd_bn', {}).get('values', {})
    yr = max((p for p,v in annual.items() if len(p)==4 and isinstance(v,(int,float)) and v>0), default=None)
    return dict(name=PILOTS[slug], current=current, history=history, metrics=metrics, headline=headline,
                resilience=resilience, targetUrl=TARGETS[slug], gdpSize=annual.get(yr), gdpYear=yr)


def build_health(dist):
    previous = read(SEED) | read(dist/'health-surveys.json')
    surveys = refresh_series(previous)
    today = date.today()
    payload = dict(asOf=today.isoformat(), maxAgeDays=MAX_AGE_DAYS,
                   countries={s: build_country(s, dist, surveys, today) for s in PILOTS})
    for name, obj in [('health-surveys', surveys), ('economy-health', payload)]:
        path = dist/(name+'.json')
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(obj, allow_nan=False, separators=(',', ':')))
        tmp.replace(path)
