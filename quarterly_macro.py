"""Dated quarterly growth and inflation for the country profile. Stdlib only."""
import calendar
import csv
import gzip
import io
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import partial
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen

from economy_build import slugify

ROOT = Path(__file__).resolve().parent
SEED = ROOT / 'data/quarterly-macro.json.gz'
IMF_API = 'https://api.imf.org/external/sdmx/2.1/data/IMF.STA,'
QNEA = 'https://data.imf.org/en/datasets/IMF.STA:QNEA'
CPI = 'https://data.imf.org/en/datasets/IMF.STA:CPI'
GEM = 'https://databank.worldbank.org/source/global-economic-monitor-(gem)'
EU = 'https://ec.europa.eu/eurostat/databrowser/view/namq_10_gdp/default/table?lang=en'


def fetch(url, accept):
    with urlopen(Request(url, headers={'Accept': accept}), timeout=35) as response:
        data = response.read(28_000_001)
    if len(data) > 28_000_000:
        raise ValueError('quarterly macro response exceeded size limit')
    return data.decode('utf-8-sig')


def complete(period, today):
    y, q = int(period[:4]), int(period[-1])
    return date(y, q*3, calendar.monthrange(y, q*3)[1]) <= today


def quarter_from_month(year, month):
    return f'{year}-Q{(month-1)//3+1}'


def quarter_averages(months):
    groups = {}
    for ym, value in months.items():
        year, month = ym.split('-')
        groups.setdefault(quarter_from_month(year, int(month)), []).append(value)
    return {q: sum(vals)/3 for q, vals in groups.items() if len(vals) == 3}


def lag_period(period, quarters):
    ordinal = int(period[:4])*4 + int(period[-1])-1-quarters
    return f'{ordinal//4}-Q{ordinal%4+1}'


def growth_rates(levels, today):
    result = {}
    for period, value in sorted(levels.items()):
        if not complete(period, today) or not math.isfinite(value) or value <= 0:
            continue
        changes = []
        for n in (1, 4):
            base = levels.get(lag_period(period, n))
            changes.append(round(100*(value/base-1), 6) if base and base > 0 and math.isfinite(base) else None)
        if any(v is not None for v in changes):
            result[period] = changes
    return result


def deflator(nominal, real):
    return {period: 100*v/real[period] for period, v in nominal.items()
            if v > 0 and real.get(period, 0) > 0}


def record(country, metric, source, url, basis, values, frequency='quarterly'):
    return (country, metric, frequency, dict(source=source, url=url, basis=basis, values=values))


def imf(metric, today):
    price = metric == 'consumption'
    index = metric == 'cpi'
    indicator = 'P3_PS' if price else 'B1GQ'
    key = ('CPI/.CPI._T.IX.M' if index else
           f'QNEA/.{indicator}.{"Q+V" if price else "Q"}.SA+NSA.XDC.Q')
    raw = fetch(IMF_API+key+f'?startPeriod={today.year-6}&detail=dataonly', 'text/csv')
    series = {}
    for row in csv.DictReader(io.StringIO(raw)):
        if not row['OBS_VALUE']:
            continue
        area = {'KOS':'XKX'}.get(row['COUNTRY'], row['COUNTRY'])
        period = row['TIME_PERIOD']
        if index:
            if (row['INDEX_TYPE'],row['COICOP_1999'],row['TYPE_OF_TRANSFORMATION'],row['FREQUENCY']) != ('CPI','_T','IX','M'):
                continue
            period = period.replace('-M','-')
            if not re.fullmatch(r'\d{4}-(?:0[1-9]|1[0-2])',period):
                continue
            adj, kind = 'NSA','IX'
        else:
            adj, kind = row['S_ADJUSTMENT'],row['PRICE_TYPE']
            if (row['INDICATOR'] != indicator or row['TYPE_OF_TRANSFORMATION'] != 'XDC'
                    or row['FREQUENCY'] != 'Q' or adj not in ('SA','NSA') or kind not in ('Q','V')
                    or not re.fullmatch(r'\d{4}-Q[1-4]',period)):
                continue
        value = float(row['OBS_VALUE'])
        if math.isfinite(value) and value > 0:
            series.setdefault((area,adj),{}).setdefault(kind,{})[period] = value
    for (area, adj), kinds in series.items():
        basis = 'Seasonally adjusted' if adj == 'SA' else 'Unadjusted'
        if index:
            levels = quarter_averages(kinds['IX'])
            basis += ' · three-month average'
        elif price:
            levels = deflator(kinds.get('V',{}), kinds.get('Q',{}))
            basis += ' · private consumption at current prices divided by its real volume'
        else:
            levels = kinds.get('Q',{})
        yield record(area,metric, 'IMF CPI' if index else 'IMF quarterly national accounts',
                     CPI if index else QNEA, basis, growth_rates(levels,today))


def world_bank(code, source, periods):
    url = f'https://api.worldbank.org/v2/country/all/indicator/{code}?source={source}&date={periods}&format=json&per_page=20000'
    result, page = {}, 1
    while True:
        meta, rows = json.loads(fetch(url+f'&page={page}', 'application/json'))
        for row in rows:
            v = row['value']
            if row['indicator']['id'] == code and type(v) in (int,float) and math.isfinite(v):
                iso = row['countryiso3code'] or row['country']['id']
                result.setdefault(iso,{})[row['date']] = v
        if page >= int(meta['pages']):
            return result
        page += 1


def gem(metric, today):
    cpi = metric == 'cpi'
    freq, end = ('M','12') if cpi else ('Q','4')
    start = '01' if cpi else '1'
    data = world_bank('CPTOTSAXN' if cpi else 'NYGDPMKTPSAKN',15,
                      f'{today.year-6}{freq}{start}:{today.year}{freq}{end}')
    for iso, series in data.items():
        if cpi:
            levels = quarter_averages({p.replace('M','-'):v for p,v in series.items()})
        else:
            levels = {p.replace('Q','-Q'):v for p,v in series.items()}
        yield record(iso,metric,'World Bank GEM',GEM,
                     'Seasonally adjusted'+(' · three-month average' if cpi else ''),growth_rates(levels,today))


def fred(metric, today):
    code = {'gdp':'GDPC1','consumption':'PCECTPI','cpi':'CPIAUCSL'}[metric]
    rows = csv.DictReader(io.StringIO(fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code,'text/csv')))
    levels = {}
    for row in rows:
        if row[code] in ('','.'):
            continue
        day = date.fromisoformat(row['observation_date'])
        if day.year < today.year-6:
            continue
        key = day.isoformat()[:7] if metric=='cpi' else quarter_from_month(day.year,day.month)
        levels[key] = float(row[code])
    if metric=='cpi':
        levels = quarter_averages(levels)
    yield record('USA',metric,('BLS' if metric=='cpi' else 'BEA')+' via FRED',
                 'https://fred.stlouisfed.org/series/'+code,
                 'Seasonally adjusted'+(' · three-month average' if metric=='cpi' else ''),growth_rates(levels,today))


def eurostat(metric, directory, today):
    item, unit = ('B1GQ','CLV_I20') if metric=='gdp' else ('P31_S14_S15','PD20_NAC')
    url = ('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/namq_10_gdp'
           f'?lang=en&na_item={item}&unit={unit}&s_adj=SCA&sinceTimePeriod={today.year-6}-Q1')
    data = json.loads(fetch(url,'application/json'))
    if data['id'][-2:] != ['geo','time'] or any(v!=1 for v in data['size'][:-2]):
        raise ValueError('unexpected Eurostat dimensions')
    geos = {v[0]:k for k,v in directory.items()}
    geos['EL']='GRC'
    times = data['dimension']['time']['category']['index']
    for geo,i in data['dimension']['geo']['category']['index'].items():
        levels = {}
        for period,j in times.items():
            v = data['value'].get(str(i*len(times)+j))
            if v is not None:
                levels[period] = v
        yield record(geos.get(geo),metric,'Eurostat',EU,'Seasonally and calendar adjusted',growth_rates(levels,today))


def annual(metric,today):
    period = f'{today.year-7}:{today.year-1}'
    code = {'gdp':'NY.GDP.MKTP.KD.ZG','cpi':'FP.CPI.TOTL.ZG','consumption':'NE.CON.PRVT.CN'}[metric]
    data = world_bank(code,2,period)
    if metric=='consumption':
        real = world_bank('NE.CON.PRVT.KN',2,period)
    for area,values in data.items():
        if metric=='consumption':
            levels = deflator(values,real.get(area,{}))
            values = {y: round(100*(v/levels[str(int(y)-1)]-1),6) for y,v in levels.items() if str(int(y)-1) in levels}
        yield record(area,metric,'World Bank WDI','https://data.worldbank.org/indicator/'+code,
                     'Calendar year'+(' · household consumption at current and constant local prices' if metric=='consumption' else ''),
                     values,'annual')


def build(output, today=None):
    today = today or date.today()
    directory = json.loads((ROOT/'data/economies.json').read_text())
    sources = {}
    for metric in ('gdp','consumption','cpi'):
        sources['us_'+metric] = partial(fred,metric,today)
        if metric!='cpi':
            sources['eu_'+metric] = partial(eurostat,metric,directory,today)
        sources['imf_'+metric] = partial(imf,metric,today)
        if metric!='consumption':
            sources['gem_'+metric] = partial(gem,metric,today)
        sources['wdi_'+metric] = partial(annual,metric,today)
    priority = list(sources)
    def collect(pair):
        key,fn = pair
        try:
            rows = [r for r in fn() if r[0] in directory and r[3]['values']]
            if not rows:
                raise ValueError('no observations')
            return key,rows
        except (OSError,ValueError,KeyError,TypeError,EOFError, HTTPException) as e:
            print(f'Quarterly macro · {key} unavailable: {e}',flush=True)
            return key,[]
    with ThreadPoolExecutor(max_workers=7) as ex:
        results = dict(ex.map(collect,sources.items()))
    archive = json.loads(gzip.decompress(SEED.read_bytes())) if SEED.exists() else {}
    output.mkdir(parents=True,exist_ok=True)
    countries = {iso:{} for iso in directory}
    def choose(iso,metric,freq,series):
        if iso == 'USA' and metric == 'consumption' and series['feed'] != 'us_consumption':
            return
        slots = countries[iso].setdefault(metric,{})
        def rank(s):
            return (max(s['values']), s['basis'].startswith('Seasonally'),
                    -priority.index(s['feed']), not s.get('cached'),len(s['values']))
        if freq not in slots or rank(series)>rank(slots[freq]):
            slots[freq] = series
    for feed,rows in results.items():
        for iso,metric,freq,s in rows:
            choose(iso,metric,freq,dict(s,feed=feed))
    for iso,(_,name) in directory.items():
        path = output/(slugify(name)+'.json')
        for previous in [json.loads(path.read_text()) if path.exists() else {},archive.get(iso,{})]:
            for metric, slots in previous.items():
                for freq,s in slots.items():
                    if s['feed'] in results and not results[s['feed']]:
                        choose(iso,metric,freq,dict(s,cached=True))
        path.write_text(json.dumps(countries[iso],separators=(',',':'),allow_nan=False))
    return countries
