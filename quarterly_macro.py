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
from economy_risks import download, number
from macro_forecasts import forecasts, SPF
from macro_releases import releases
from market_surveys import surveys as market_surveys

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


def monthly_record(area, metric, source, url, basis, levels, today):
    values = {}
    for period, level in levels.items():
        y, m = map(int, period.split('-'))
        if period >= today.strftime('%Y-%m') or level <= 0:
            continue
        rates = []
        for lag in (1, 12):
            year, month = divmod(y * 12 + m - 1 - lag, 12)
            base = levels.get(f'{year:04d}-{month+1:02d}')
            rates.append(round(100*(level/base-1),6) if base and base > 0 else None)
        if any(v is not None for v in rates):
            values[period] = rates
    return record(area,metric,source,url,basis,values,'monthly',levels,'Index')


def deflator(nominal, real):
    return {period: 100*v/real[period] for period, v in nominal.items()
            if v > 0 and real.get(period, 0) > 0}


def record(country, metric, source, url, basis, values, frequency='quarterly', levels=None, unit=None):
    series = dict(source=source, url=url, basis=basis, values=values)
    if levels:
        series.update(unit=unit, levels={p:levels[p] for p in values if p in levels})
    return country, metric, frequency, series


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
            yield monthly_record(area,metric,'IMF CPI',CPI,basis,kinds['IX'],today)
            levels = quarter_averages(kinds['IX'])
            basis += ' · three-month average'
        elif price:
            levels = deflator(kinds.get('V',{}), kinds.get('Q',{}))
            basis += ' · private consumption at current prices divided by its real volume'
        else:
            levels = kinds.get('Q',{})
        yield record(area,metric, 'IMF CPI' if index else 'IMF quarterly national accounts',
                     CPI if index else QNEA, basis, growth_rates(levels,today), levels=levels,
                     unit='Index' if price or index else 'Constant local currency')


def world_bank(code, source, periods):
    url = f'https://api.worldbank.org/v2/country/all/indicator/{code}?source={source}&date={periods}&format=json&per_page=20000'
    result, page = {}, 1
    while True:
        try:
            meta, rows = json.loads(fetch(url+f'&page={page}', 'application/json'))
        except (OSError, HTTPException, ValueError):
            if source != 2:
                raise
            from economy_wdi import _fetch
            countries = json.loads((ROOT/'data/economies.json').read_text())
            start, end = periods.split(':')
            return {iso:{p:v for p,v in yearly.items() if start<=p<=end}
                    for iso,yearly in _fetch(code,countries).items()}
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
            months = {p.replace('M','-'):v for p,v in series.items()}
            yield monthly_record(iso,metric,'World Bank GEM',GEM,'Seasonally adjusted',months,today)
            levels = quarter_averages(months)
        else:
            levels = {p.replace('Q','-Q'):v for p,v in series.items()}
        yield record(iso,metric,'World Bank GEM',GEM,
                     'Seasonally adjusted'+(' · three-month average' if cpi else ''),growth_rates(levels,today),
                     levels=levels, unit='Index' if cpi else 'Millions of constant local currency')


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
        yield monthly_record('USA',metric,'BLS via FRED','https://fred.stlouisfed.org/series/'+code,'Seasonally adjusted',levels,today)
        levels = quarter_averages(levels)
    unit = {'gdp':'Billions of chained 2017 USD, annual rate','cpi':'Index, 1982–84 = 100',
            'consumption':'Index, 2017 = 100'}[metric]
    source = ('BLS' if metric=='cpi' else 'BEA')+' via FRED'
    url = 'https://fred.stlouisfed.org/series/'+code
    yield record('USA',metric,source,url,
                 'Seasonally adjusted'+(' · three-month average' if metric=='cpi' else ''),
                 growth_rates(levels,today),levels=levels,unit=unit)
    yearly = {}
    for year in range(today.year-6,today.year):
        quarters = [levels.get(f'{year}-Q{q}') for q in range(1,5)]
        if all(quarters):
            yearly[str(year)] = sum(quarters)/4
    changes = {y:100*(v/yearly[str(int(y)-1)]-1) for y,v in yearly.items() if str(int(y)-1) in yearly}
    yield record('USA',metric,source,url,'Annual average of four quarterly levels',changes,'annual',yearly,unit)



def cpi_records(iso, source, url, levels, today, unit='Index'):
    months = {p: v for p, v in levels.items() if re.fullmatch(r'\d{4}-(?:0[1-9]|1[0-2])', p)
              and v is not None and v > 0 and p < today.strftime('%Y-%m')}
    month = monthly_record(iso, 'cpi', source, url, 'Unadjusted', months, today)
    month[3]['unit'] = unit
    yield month
    quarters = quarter_averages(months)
    yield record(iso, 'cpi', source, url, 'Unadjusted · three-month average', growth_rates(quarters, today),
                 levels=quarters, unit=unit)


def national_cpi(iso, today):
    if iso == 'MEX':
        url = 'https://www.banxico.org.mx/SieInternet/'
        query = 's=SP1,CP154,5&versionSerie=&l=es'
        raw = json.loads(fetch(url + 'consultaSerieGrafica.do?' + query, 'application/json'))
        if raw.get('serie') != 'SP1':
            raise ValueError('Unexpected Mexican consumer price index')
        levels = {day[:7]: number(v) for day, v in raw['valores'] if day.endswith('-01')}
        yield from cpi_records(iso, 'INEGI via Banco de México', url + 'generaSerieGrafica.do?' + query,
                               levels, today, 'Index, second half of July 2018 = 100')
    else:
        url = 'https://apisidra.ibge.gov.br/values/t/1737/n1/all/v/2266/p/all'
        rows = json.loads(fetch(url, 'application/json'))
        levels = {r['D3C'][:4] + '-' + r['D3C'][4:]: number(r['V']) for r in rows
                  if r['D2C'] == '2266' and r['D1C'] == '1'}
        yield from cpi_records(iso, 'IBGE · IPCA', 'https://sidra.ibge.gov.br/tabela/1737',
                               levels, today, 'Index, December 1993 = 100')


def danish_cpi(today):
    url = 'https://api.statbank.dk/v1/data/PRIS01/BULK?lang=en&VAREGR=000000&ENHED=100%2C200%2C300&Tid=*'
    raw = fetch(url, 'text/csv')
    levels, monthly, annual = {}, {}, {}
    columns = {'Index': levels, 'Percentage change compared to previous month (per cent)': monthly,
               'Percentage change compared to same month the year before (per cent)': annual}
    for row in csv.DictReader(io.StringIO(raw), delimiter=';'):
        if row['VAREGR'] != '00 Consumer price index, total' or row['ENHED'] not in columns:
            raise ValueError('Unexpected Danish CPI selection')
        period = row['TID'].replace('M', '-')
        value = number(row['INDHOLD'])
        if value is not None:
            columns[row['ENHED']][period] = value
    for entry in cpi_records('DNK', 'Statistics Denmark · PRIS01', 'https://www.statbank.dk/PRIS01', levels, today):
        if entry[2] == 'monthly':
            # Statbank publishes the two changes directly with the headline release.
            entry[3]['values'] = {p: [monthly.get(p), annual.get(p)] for p in entry[3]['values']
                                  if p in monthly or p in annual}
        yield entry


def bis_cpi(directory, today):
    codes = {iso2: iso for iso, (iso2, _) in directory.items()}
    with download('https://data.bis.org/static/bulk/WS_LONG_CPI_csv_col.zip') as archive:
        with archive.open('WS_LONG_CPI_csv_col.csv') as raw:
            for row in csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig')):
                iso = codes.get(row['REF_AREA'])
                if iso and row['FREQ'] == 'M' and row['UNIT_MEASURE'] == '628':
                    levels = {p: number(v) for p, v in row.items() if v and p[:4].isdigit()}
                    yield from cpi_records(iso, 'BIS · national consumer prices',
                                           'https://data.bis.org/topics/CPI', levels, today, 'Index, 2010 = 100')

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
        yield record(geos.get(geo),metric,'Eurostat',EU,'Seasonally and calendar adjusted',growth_rates(levels,today),
                     levels=levels, unit='Index, 2020 = 100')


def annual(metric,today):
    period = f'{today.year-7}:{today.year}'
    code = {'gdp':'NY.GDP.MKTP.KD.ZG','cpi':'FP.CPI.TOTL.ZG','consumption':'NE.CON.PRVT.CN'}[metric]
    data = world_bank(code,2,period)
    if metric=='consumption':
        real = world_bank('NE.CON.PRVT.KN',2,period)
    else:
        level_code = 'NY.GDP.MKTP.KN' if metric=='gdp' else 'FP.CPI.TOTL'
        try:
            all_levels = world_bank(level_code,2,period)
        except (OSError,ValueError,KeyError,TypeError,HTTPException):
            all_levels = {}
    for area,values in data.items():
        if metric=='consumption':
            levels = deflator(values,real.get(area,{}))
            values = {y: round(100*(v/levels[str(int(y)-1)]-1),6) for y,v in levels.items() if str(int(y)-1) in levels}
        else:
            levels = all_levels.get(area,{})
        yield record(area,metric,'World Bank WDI','https://data.worldbank.org/indicator/'+code,
                     'Reporting year'+(' · household consumption at current and constant local prices' if metric=='consumption' else ''),
                     values,'annual',levels,{'gdp':'Constant local currency','cpi':'Index, 2010 = 100','consumption':'Index'}[metric])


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
    sources['mx_cpi'] = partial(national_cpi, 'MEX', today)
    sources['br_cpi'] = partial(national_cpi, 'BRA', today)
    sources['dk_cpi'] = partial(danish_cpi, today)
    sources['bis_cpi'] = partial(bis_cpi, directory, today)
    priority = ['mx_cpi', 'br_cpi', 'dk_cpi', *[feed for feed in sources if feed not in ('mx_cpi', 'br_cpi', 'dk_cpi')]]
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
    providers = ('spf_gdp','spf_prices')
    def projections(provider):
        try:
            return forecasts(provider,today.year)
        except Exception as exc:
            print(f'Macro forecasts · {provider} unavailable: {exc}',flush=True)
            return {}
    with ThreadPoolExecutor(max_workers=10) as ex:
        calendar_job = ex.submit(releases)
        survey_job = ex.submit(market_surveys,today)
        forecast_jobs = {name:ex.submit(projections,name) for name in providers}
        results = dict(ex.map(collect,sources.items()))
    expectations = {k:v for job in forecast_jobs.values() for k,v in job.result().items()}
    archive = json.loads(gzip.decompress(SEED.read_bytes())) if SEED.exists() else {}
    calendars = calendar_job.result()
    surveys = survey_job.result()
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
        saved = [json.loads(path.read_text()) if path.exists() else {},archive.get(iso,{})]
        for previous in saved:
            for metric, slots in previous.items():
                for freq,s in slots.items():
                    if s.get('feed') in results and s.get('values') and (
                            not results[s['feed']] or max(s['values']) > max(
                                countries[iso].get(metric,{}).get(freq,{}).get('values',{}), default='')):
                        choose(iso,metric,freq,dict(s,cached=True))
        for metric, slots in countries[iso].items():
            for freq, s in slots.items():
                history = [old.get(metric,{}).get(freq,{}) for old in saved]
                for old in history:
                    if not s.get('levels') and old.get('levels') and old.get('feed')==s['feed'] and old['basis']==s['basis']:
                        s['levels'] = {p:v for p,v in old['levels'].items() if old['values'].get(p)==s['values'].get(p) and p in s['values']}
                        s['unit'] = old['unit']
                # Legacy archives contain institutional outlooks and model inputs.
                for obsolete in ('outlook','estimate','forecast','consensus'):
                    s.pop(obsolete,None)
                if iso=='USA' and freq=='quarterly' and s['feed'].startswith('us_'):
                    values = {}
                    for old in reversed(history):
                        survey = old.get('consensus') or old.get('forecast',{})
                        if survey.get('url')==SPF:
                            values.update(survey['values'])
                    values.update(expectations.get((iso,metric,freq),{}))
                    if values:
                        s['consensus'] = dict(source='Philadelphia Fed Survey of Professional Forecasters',
                                              url=SPF,values=values)
        for metric, frequencies in surveys.get(iso,{}).items():
            for freq,survey in frequencies.items():
                slot = countries[iso].setdefault(metric,{}).setdefault(freq,dict(values={}))
                slot['consensus'] = survey
        for key, calendar_series in calendars.get(iso,{}).items():
            metric = 'gdp' if key=='monthly_gdp' else key
            freq = 'quarterly' if key=='gdp' else 'monthly'
            slot = countries[iso].setdefault(metric,{}).setdefault(freq,dict(values={}))
            old = saved[0].get(metric,{}).get(freq,{}).get('calendar',{})
            slot['calendar'] = {**calendar_series,'rows':{**old.get('rows',{}),**calendar_series['rows']}}
        path.write_text(json.dumps(countries[iso],separators=(',',':'),allow_nan=False))
    return countries
