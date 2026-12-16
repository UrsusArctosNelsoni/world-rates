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
from health_monitor import FIELDS, field, policy_target, quarter_diagnostics
from macro_pressure import build_pressure

from quarterly_macro import fetch, lag_period, quarter_from_month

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
SEED = Path(__file__).parent / 'data/health-surveys.json'
MAX_AGE_DAYS = 150
GDP_CODES = dict(zip(PILOTS, ('GDPC1', 'NGDPRSAXDCMXQ', 'NGDPRSAXDCBRQ')))
MARKET_CONTEXT = {'united-states': 'NFCI', 'mexico': 'EXMXUS', 'brazil': 'EXBZUS'}
CPI_CODES = {'mexico': 'MEXCPIALLMINMEI', 'brazil': 'BRACPIALLMINMEI'}


def read(path):
    return json.loads(path.read_text()) if path.exists() else {}


def fetch_series(code):
    if code.isdigit():
        rows = json.loads(fetch(IBGE.format(code), 'application/json'))[1:]
        return {row['D3C'][:4] + '-Q' + row['D3C'][-1]: float(row['V'])
                for row in rows if row['V'] not in ('...', '..', '-', 'X') and row['D2C'] == code}
    raw = fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + code, 'text/csv')
    values = {r['observation_date'][:7]: float(r[code]) for r in csv.DictReader(io.StringIO(raw))
              if r[code] not in ('', '.') and r['observation_date'] >= '1980'}
    if code == 'LREM64TTMXQ156N' or code in GDP_CODES.values():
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
    codes = ['PCEPI', *GDP_CODES.values(), *CPI_CODES.values(), *MARKET_CONTEXT.values(), *(code for pair in LABOR.values() for code in pair)]
    with ThreadPoolExecutor(max_workers=len(codes)) as pool:
        return dict(pool.map(load, codes))


def quarter_end(period):
    month = 3 * int(period[-1])
    year = int(period[:4])
    return date(year, month, calendar.monthrange(year, month)[1])


def yoy_from_levels(levels):
    result = {}
    for p, value in levels.items():
        prior = levels.get(str(int(p[:4]) - 1) + p[4:])
        if prior and prior > 0:
            result[p] = 100 * (value / prior - 1)
    return result


def market_context(slug, surveys):
    code = MARKET_CONTEXT.get(slug)
    if not code:
        return None
    series = surveys.get(code, {})
    values = series.get('values', {})
    if code == 'NFCI':
        label, unit, scale = 'Chicago Fed financial conditions', 'index points', 2
        note = 'Last weekly NFCI observation available in each month. Positive values indicate tighter-than-average financial conditions.'
        source = 'Federal Reserve Bank of Chicago via FRED'
    else:
        label, unit, scale = 'Currency depreciation against USD', '% YoY', 20
        note = 'Year-over-year loss in the dollar value of the local currency, calculated from monthly average exchange rates.'
        source = 'Federal Reserve Board via FRED'
        values = {p: 100 * (1 - prior / value) for p, value in values.items()
                  if value > 0 and (prior := values.get(str(int(p[:4])-1) + p[4:])) and prior > 0}
    rows = [[p, round(v, 3), round(max(0, min(100, 100*v/scale))), 0] for p, v in sorted(values.items())]
    return dict(key=code, label=label, unit=unit, group='Market context', core=False, rule='higher',
                rationale=f'{note} Supplementary. Pressure runs from zero at or below zero to 100 at +{scale} {unit}.',
                normal=None, sources=[[source + (' · cached' if series.get('cached') else ''), FRED+code]], rows=rows)


def build_country(slug, dist, surveys, today):
    macro = read(dist/'quarterly-macro'/f'{slug}.json')
    econ = read(dist/'economy'/f'{slug}.json').get('series', {})

    def survey_layer(code, source, transform=None):
        survey = surveys.get(code, {})
        values = survey.get('values', {})
        name = source + (' · cached' if survey.get('cached') else '')
        return name, IBGE.format(code) if code.isdigit() else FRED+code, transform(values) if transform else values

    def macro_layer(kind, freq):
        s = macro.get(kind, {}).get(freq, {})
        return (s.get('source'), s.get('url'),
                {p: pair[1] for p, pair in s.get('values', {}).items() if pair[1] is not None})

    layers = {'growth': [survey_layer(GDP_CODES[slug], 'FRED · real GDP', yoy_from_levels),
                         macro_layer('gdp', 'quarterly')]}
    if slug == 'united-states':
        layers['prices'] = [survey_layer('PCEPI', 'BEA via FRED', yoy_from_levels)]
    else:
        layers['prices'] = [survey_layer(CPI_CODES[slug], 'OECD via FRED', yoy_from_levels),
                            macro_layer('cpi', 'monthly')]
    for key, code in zip(('unemployment', 'employment'), LABOR[slug]):
        source = 'IBGE · PNAD Contínua' if code.isdigit() else ('BLS' if slug == 'united-states' else 'OECD')+' via FRED'
        layers[key] = [survey_layer(code, source)]
    for key in FIELDS.keys()-layers.keys():
        series = econ.get(key, {})
        layers[key] = []
        for quarterly in (False, True):
            meta = series.get('quarterly', series) if quarterly else series
            values = {p: v for p, v in series.get('values', {}).items() if ('-Q' in p) == quarterly}
            layers[key].append((meta.get('source'), meta.get('sourceUrl'), values))
    fields = [field(k, slug, layers[k]) for k in FIELDS]
    price_field = next(f for f in fields if f['key']=='prices')
    price_field['label'] = 'Headline PCE inflation' if slug=='united-states' else 'Headline CPI inflation'
    if price_field['rows']:
        price_field['target'] = policy_target(slug, int(price_field['rows'][-1][0][:4]))
    if slug=='mexico':
        next(f for f in fields if f['key']=='employment')['label'] += ' · ages 15–64'
    last = quarter_from_month(today.year, today.month)
    if quarter_end(last)>today:
        last = lag_period(last, 1)
    gdp = [r[0] for r in fields[0]['rows'] if r[0]<=last]
    current = max(gdp, default=last)
    if (today-quarter_end(current)).days > MAX_AGE_DAYS:
        current = last
    history = {q: quarter_diagnostics(fields, q) for q in sorted(set(gdp) | {current})}
    # Funding observations have their own calendar, independent of GDP releases.
    quarters = [f'{y}-Q{n}' for y in range(1980, today.year+1) for n in range(1, 5) if f'{y}-Q{n}' <= last]
    pressure = build_pressure(dist, PILOTS[slug], fields, quarters, last)
    pressure['current'] = last
    context = market_context(slug, surveys)
    if context:
        pressure['fields'].append(context)
    annual = econ.get('nominal_gdp_usd_bn', {}).get('values', {})
    yr = max((p for p,v in annual.items() if len(p)==4 and isinstance(v,(int,float)) and v>0), default=None)
    return dict(name=PILOTS[slug], current=current, history=history, fields=fields, pressure=pressure,
                targetUrl=TARGETS[slug], gdpSize=annual.get(yr), gdpYear=yr)


def build_health(dist):
    previous = read(SEED)
    for code, saved in read(dist/'health-surveys.json').items():
        older = previous.get(code, {}).get('values', {})
        previous[code] = {**saved, 'values': older | saved.get('values', {})}
    surveys = refresh_series(previous)
    today = date.today()
    payload = dict(asOf=today.isoformat(), maxAgeDays=MAX_AGE_DAYS,
                   countries={s: build_country(s, dist, surveys, today) for s in PILOTS})
    for name, obj in [('health-surveys', surveys), ('economy-health', payload)]:
        path = dist/(name+'.json')
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(obj, allow_nan=False, separators=(',', ':')))
        tmp.replace(path)
