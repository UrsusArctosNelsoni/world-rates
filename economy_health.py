"""Quarter-aligned country health monitors. Inputs and displayed history use reported observations."""
import calendar
import csv
import io
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPException
from pathlib import Path
from health_sources import banking_events, contraction_events, refresh_inputs, sakernas_layers, source_layer
from global_fx import save
from health_monitor import ECB_TARGET, EURO_MEMBERS, TARGET_RULES, age_months, month_end, FIELDS, field, policy_target, quarter_diagnostics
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
BROAD_DOLLAR = 'TWEXBGSMTH'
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
    codes = ['PCEPI', BROAD_DOLLAR, *GDP_CODES.values(), *CPI_CODES.values(), *MARKET_CONTEXT.values(), *(code for pair in LABOR.values() for code in pair)]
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


def market_field(code, surveys):
    """Normalize local and global market observations on their published monthly series."""
    series = surveys.get(code, {})
    values = series.get('values', {})
    source = 'Federal Reserve Board via FRED'
    if code == 'NFCI':
        source = 'Federal Reserve Bank of Chicago via FRED'
    elif code == BROAD_DOLLAR:
        values = yoy_from_levels(values)
    else:
        values = {p: 100 * (1 - prior / value) for p, value in values.items()
                  if value > 0 and (prior := values.get(str(int(p[:4])-1) + p[4:])) and prior > 0}
    source += ' · cached' if series.get('cached') else ''
    return dict(key=code, sources=[[source, FRED+code]],
                rows=[[p, v, None, 0] for p, v in sorted(values.items())])


def local_fx_field(dist, code, since):
    data = read(dist/'fx'/f'{code}.json')
    monthly = {}
    for day, value in data.get('rows', []):
        if value > 0 and int(day[:4]) >= since:
            monthly.setdefault(day[:7], []).append(value)
    levels = {p: sum(vals)/len(vals) for p, vals in monthly.items()}
    rows = []
    for p, value in sorted(levels.items()):
        prior = levels.get(str(int(p[:4])-1)+p[4:])
        if prior:
            rows.append([p, 100*(1-prior/value), None, 0])
    return dict(key='local_fx', sources=[[data.get('source'), data.get('url')]] if rows else [], rows=rows)


def build_country(slug, dist, surveys, today, *, entry=None, inputs=None, feeds=None, fx=None, crises=()):
    name = entry['name'] if entry else PILOTS[slug]
    iso = entry['iso'] if entry else None
    inputs = inputs or {}
    euro_since = EURO_MEMBERS.get(slug)
    macro = read(dist/'quarterly-macro'/f'{slug}.json')
    snapshot = read(dist/'economy'/f'{slug}.json')
    econ = snapshot.get('series', {})

    def survey_layer(code, source, transform=None):
        survey = surveys.get(code, {})
        values = survey.get('values', {})
        name = source + (' · cached' if survey.get('cached') else '')
        return name, IBGE.format(code) if code.isdigit() else FRED+code, transform(values) if transform else values

    def macro_layer(kind, freq):
        s = macro.get(kind, {}).get(freq, {})
        return (s.get('source'), s.get('url'),
                {p: pair[1] for p, pair in s.get('values', {}).items() if pair[1] is not None})

    def annual_layer(kind):
        series = macro.get(kind, {}).get('annual', {})
        return series.get('source'), series.get('url'), series.get('values', {})

    layers = {'growth': [macro_layer('gdp', 'quarterly')]}
    if slug in GDP_CODES:
        layers['growth'].insert(0, survey_layer(GDP_CODES[slug], 'FRED · real GDP', yoy_from_levels))
    else:
        annual = [source_layer(inputs, iso, 'wdi_growth'), annual_layer('gdp')]
        oecd = source_layer(inputs, iso, 'oecd_growth')
        domestic = [source_layer(inputs, iso, 'eu_growth'), *layers['growth']]
        # Türkiye's latest OECD release includes both GDP growth readings needed
        # for the year-over-year comparison. Use that vintage for its full history.
        layers['growth'] = annual + ([*domestic, oecd] if slug == 'turkey' else [oecd, *domestic])
    if iso == 'NZL':
        layers['growth'].append(source_layer(inputs, iso, 'statsnz_growth'))
    if slug == 'norway':
        layers['growth'].append(source_layer(inputs, iso, 'ssb_growth'))
    if slug == 'sweden':
        layers['prices'] = [source_layer(inputs, iso, 'scb_prices')]
    elif slug == 'united-states':
        layers['prices'] = [survey_layer('PCEPI', 'BEA via FRED', yoy_from_levels)]
    elif slug in CPI_CODES:
        layers['prices'] = [survey_layer(CPI_CODES[slug], 'OECD via FRED', yoy_from_levels), macro_layer('cpi','monthly')]
    elif slug in EURO_MEMBERS:
        layers['prices'] = [source_layer(inputs, iso, 'eu_hicp')]
    else:
        layers['prices'] = [source_layer(inputs, iso, 'wdi_prices'), annual_layer('cpi'), macro_layer('cpi','monthly')]
    last = quarter_from_month(today.year, today.month)
    if quarter_end(last)>today:
        last = lag_period(last, 1)
    employment_age = '15–64' if slug == 'mexico' else None
    for i, key in enumerate(('unemployment', 'employment')):
        if slug in LABOR:
            code = LABOR[slug][i]
            source = 'IBGE · PNAD Contínua' if code.isdigit() else ('BLS' if slug == 'united-states' else 'OECD')+' via FRED'
            layers[key] = [survey_layer(code, source)]
        else:
            # Employment ratios for ages 15+ and 20–64 are different indicators.
            eu = source_layer(inputs, iso, 'eu_'+key)
            oecd = source_layer(inputs, iso, 'fred_'+entry['iso2']+'_'+key)
            annual = source_layer(inputs, iso, 'wdi_'+key)
            options = [(eu, '20–64'), (oecd, '15–64'), (annual, '15+')]
            layer, age = max(options, key=lambda pair: max(map(month_end, pair[0][2]), default=''))
            # Prefer the established provider while it has a current observation.
            # Do not splice surveys with different populations or methods.
            ilo = source_layer(inputs, iso, 'ilo_'+key)
            national = source_layer(inputs, iso, 'oecd_'+key)

            def coverage(periods):
                as_of = max((month_end(p) for p in periods if month_end(p) <= month_end(last)), default=None)
                current = as_of is not None and age_months(as_of, last) <= 2
                has_baseline = len({p[:4] for p in periods if '2004' <= p[:4] <= '2019'}) >= 8
                return current, current and has_baseline

            layer, age = max([(layer, age), (national, '15–64'), (ilo, '15+')], key=lambda pair: coverage(pair[0][2]))
            layers[key] = [layer]
            if iso == 'IDN':
                national_layers = sakernas_layers(key, inputs)
                national_values = {p: v for _, _, values in national_layers for p, v in values.items()}
                # Keep the dated survey history between releases, including quarters
                # where the current score legitimately expires under the age rule.
                selected_coverage = coverage(layer[2])
                newer_history = max(map(month_end, national_values)) > max(map(month_end, layer[2]), default='')
                if coverage(national_values) > selected_coverage or (not selected_coverage[0] and newer_history):
                    layers[key] = national_layers
                    layer, age = national_layers[-1], '15+'
            if key == 'employment' and layer[2]:
                employment_age = age
    for key in FIELDS.keys()-layers.keys():
        series = econ.get(key, {})
        layers[key] = []
        for quarterly in (False, True):
            meta = series.get('quarterly', series) if quarterly else series
            values = {p: v for p, v in series.get('values', {}).items() if ('-Q' in p) == quarterly}
            source = meta.get('source')
            if source and snapshot.get('feeds', {}).get(meta.get('feed'), {}).get('cached'):
                source += ' · cached'
            layers[key].append((source, meta.get('sourceUrl'), values))
    if slug not in PILOTS:
        layers['budget_balance'].insert(0, source_layer(inputs, iso, 'eu_budget'))
    for key, feed in (('ca_gdp', 'eurostat_ca'), ('niip_gdp', 'eurostat_niip'), ('credit_gap', 'ecb_credit')):
        alternate = source_layer(inputs, iso, feed)
        primary_end = max((month_end(p) for _, _, periods in layers[key] for p in periods), default='')
        if max(map(month_end, alternate[2]), default='') > primary_end:
            layers[key].append(alternate)
    for key, feed in (('budget_balance','naag_balance'), ('government_debt','naag_debt'), ('budget_balance','korea_balance')):
        fiscal = source_layer(inputs, iso, feed)
        end = max(map(month_end, fiscal[2]), default='')
        current_end = max((month_end(p) for _, _, values in layers[key] for p in values), default='')
        if end > current_end and sum('2004' <= p <= '2019' for p in fiscal[2]) >= 8:
            # Keep the baseline and year-on-year comparison on this fiscal definition.
            layers[key] = [fiscal]
    fields = [field(k, slug, layers[k]) for k in FIELDS]
    if iso == 'IDN':
        # BPS table 2561 and the national Sakernas bulletin publish the same monthly survey.
        for f in fields:
            monthly = [i for i,(name, _) in enumerate(f['sources']) if (name or '').startswith(('BPS · August', 'BPS · national quarterly'))]
            if monthly:
                for i in monthly:
                    f['sourceGroups'][i] = f['sourceGroups'][monthly[0]]
    price_field = next(f for f in fields if f['key']=='prices')
    price_field['label'] = 'Headline PCE inflation' if slug=='united-states' else 'Headline CPI inflation'
    if slug == 'sweden':
        price_field['label'] = 'CPIF inflation · fixed interest rate'
    if slug == 'turkey':
        price_field['rationale'] = ('Headline CPI inflation compared with the CBRT’s medium-term target of 5% '
                                    'and its two-percentage-point uncertainty band. The CBRT publishes interim year-end targets separately.')
    if price_field['rows']:
        price_field['target'] = policy_target(slug, int(price_field['rows'][-1][0][:4]))
    if slug in EURO_MEMBERS:
        price_field.update(label='Headline HICP inflation',
                           rationale='Local harmonised inflation compared with the common euro-area objective during membership.')
    if employment_age:
        next(f for f in fields if f['key']=='employment')['label'] += ' · ages '+employment_age
    gdp = [r[0] for r in fields[0]['rows'] if '-Q' in r[0] and r[0]<=last]
    current = max(gdp, default=last)
    if (today-quarter_end(current)).days > MAX_AGE_DAYS:
        current = last
    year_ends = {r[0]+'-Q4' for r in fields[0]['rows'] if len(r[0]) == 4 and r[0]+'-Q4' <= last}
    history = {q: quarter_diagnostics(fields, q, include_inputs=(q == current))
               for q in sorted(set(gdp) | year_ends | {current})}
    # Funding observations have their own calendar, independent of GDP releases.
    quarters = [f'{y}-Q{n}' for y in range(1980, today.year+1) for n in range(1, 5) if f'{y}-Q{n}' <= last]
    market_codes = [code for code in (MARKET_CONTEXT.get(slug), BROAD_DOLLAR) if code]
    markets = [market_field(code, surveys) for code in market_codes]
    if slug not in MARKET_CONTEXT and fx and fx.get('code') not in (None,'USD'):
        markets.append(local_fx_field(dist, fx['code'], euro_since or 0))
    pressure = build_pressure(dist, name, fields, quarters, last, market_fields=markets, feeds=feeds, euro_since=euro_since, context_series=econ)
    pressure['current'] = last
    annual = econ.get('nominal_gdp_usd_bn', {}).get('values', {})
    yr = max((p for p,v in annual.items() if len(p)==4 and isinstance(v,(int,float)) and v>0), default=None)
    target_url = TARGETS.get(slug)
    if slug in EURO_MEMBERS:
        target_url = ECB_TARGET
    elif slug in TARGET_RULES:
        target_url = TARGET_RULES[slug][3]
    return dict(name=name, current=current, history=history, fields=fields, pressure=pressure,
                events=list(crises)+contraction_events(source_layer(inputs,iso,'wdi_growth')[2], name, entry['iso2'] if entry else ''),
                targetUrl=target_url, gdpSize=annual.get(yr), gdpYear=yr)


def build_health(dist):
    previous = read(SEED)
    for code, saved in read(dist/'health-surveys.json').items():
        older = previous.get(code, {}).get('values', {})
        previous[code] = {**saved, 'values': older | saved.get('values', {})}
    surveys = refresh_series(previous)
    today = date.today()
    catalog = read(dist/'economy/index.json')['countries']
    directory = {c['iso']: (c['iso2'], c['name']) for c in catalog.values()}
    inputs = refresh_inputs(dist, directory)
    fx = read(dist/'fx/index.json').get('countries', {})
    write_health(dist, catalog, inputs, fx, surveys, today)
    save(dist/'health-surveys.json', surveys)


def monitor_coverage(monitor):
    period = monitor['current']
    quarter = monitor['history'][period]
    inputs = quarter['inputs']
    missing = [field['label'] for field in monitor['fields']
               if field['core'] and (inputs.get(field['key']) or {}).get('heat') is None]
    record = dict(period=period, score=quarter['score'], missing=missing)
    drivers = quarter.get('drivers', [])
    if record['score'] is not None and drivers:
        leader = max(drivers, key=lambda d: d['pressurePoints'])
        points = leader['pressurePoints']
        record['mainDriver'] = dict(group=leader['group'], pressurePoints=points,
                                    tied=sum(d['pressurePoints'] == points for d in drivers) > 1)
    return record


def write_health(dist, catalog, inputs, fx, surveys, today):
    manifest = dict(asOf=today.isoformat(), maxAgeDays=MAX_AGE_DAYS, countries={})
    coverage = dict(asOf=manifest['asOf'], maxAgeDays=MAX_AGE_DAYS, countries={})
    output = dist/'economy-health'
    output.mkdir(exist_ok=True)
    crises = banking_events()
    feeds = read(dist/'yields.json'), read(dist/'policy.json')
    for slug, entry in catalog.items():
        country = build_country(slug, dist, surveys, today, entry=entry, inputs=inputs,
                                feeds=feeds, fx=fx.get(slug), crises=crises.get(entry['iso'], []))
        save(output/(slug+'.json'), country)
        summary = {key: country[key] for key in ('name','current','gdpSize','gdpYear')}
        summary['iso2'] = entry['iso2']
        summary['history'] = {q: {'score': r['score']} for q,r in country['history'].items() if r['score'] is not None}
        manifest['countries'][slug] = summary
        coverage['countries'][slug] = dict(name=entry['name'], economist=monitor_coverage(country),
                                           investor=monitor_coverage(country['pressure']))
    save(dist/'economy-health.json', manifest)
    save(dist/'monitor-coverage.json', coverage)
