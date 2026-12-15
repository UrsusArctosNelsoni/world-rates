"""Matched nominal and real GDP levels and the USD sovereign benchmark."""
import csv
import gzip
import io
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPException

from economy_build import slugify
from quarterly_macro import ROOT, IMF_API, QNEA, complete, fetch, quarter_from_month, world_bank

SEED = ROOT / 'data/macro-comparisons.json.gz'


def pairs(nominal, real):
    return {p:[nominal[p],real[p]] for p in sorted(nominal.keys() & real.keys())
            if all(math.isfinite(v) and v > 0 for v in (nominal[p],real[p]))}


def annual_gdp(today):
    years = f'{today.year-7}:{today.year}'
    nominal = world_bank('NY.GDP.MKTP.CN',2,years)
    real = world_bank('NY.GDP.MKTP.KN',2,years)
    return {iso:dict(values=values,source='World Bank WDI',url='https://data.worldbank.org/indicator/NY.GDP.MKTP.KN',
                     unit='Local currency',basis='Annual GDP at current and constant local prices.')
            for iso,rows in nominal.items() if (values:=pairs(rows,real.get(iso,{})))}


def quarterly_gdp(today):
    raw = fetch(IMF_API+f'QNEA/.B1GQ.Q+V.SA+NSA.XDC.Q?startPeriod={today.year-6}&detail=dataonly','text/csv')
    groups = {}
    for row in csv.DictReader(io.StringIO(raw)):
        p, kind, adj = row['TIME_PERIOD'],row['PRICE_TYPE'],row['S_ADJUSTMENT']
        if (row['INDICATOR']!='B1GQ' or row['FREQUENCY']!='Q' or row['TYPE_OF_TRANSFORMATION']!='XDC'
                or kind not in ('Q','V') or adj not in ('SA','NSA')
                or not re.fullmatch(r'\d{4}-Q[1-4]',p) or not complete(p,today) or not row['OBS_VALUE']):
            continue
        iso = {'KOS':'XKX'}.get(row['COUNTRY'],row['COUNTRY'])
        groups.setdefault((iso,adj),{}).setdefault(kind,{})[p] = float(row['OBS_VALUE'])
    result,ranks = {},{}
    for (iso,adj),kinds in groups.items():
        values = pairs(kinds.get('V',{}),kinds.get('Q',{}))
        if values and (rank:=(max(values),adj=='SA',len(values)))>ranks.get(iso,()):
            ranks[iso] = rank
            result[iso] = dict(values=values,source='IMF quarterly national accounts',url=QNEA,
                               unit='Local currency',basis='Seasonally adjusted.' if adj=='SA' else 'Seasonally unadjusted.')
    return result


def fred_pair(today, rates):
    codes = ['GS10','FII10'] if rates else ['GDP','GDPC1']
    url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(codes)
    values = {}
    for row in csv.DictReader(io.StringIO(fetch(url,'text/csv'))):
        day = date.fromisoformat(row['observation_date'])
        period = quarter_from_month(day.year,day.month)
        if day.year < today.year-6 or not complete(period,today) or (rates and day.month%3):
            continue
        if any(row[k] in ('','.') for k in codes):
            continue
        pair = [float(row[k]) for k in codes]
        if all(math.isfinite(v) for v in pair):
            values[period] = pair
    return {'USA':dict(values=values,source='Federal Reserve via FRED' if rates else 'BEA via FRED',
                       url=url,unit='Percent' if rates else 'Billions of USD',
                       basis=('Quarter-ending month averages of the nominal Treasury yield and inflation-indexed TIPS yield.'
                              if rates else 'Seasonally adjusted annual rates. Real GDP is in chained 2017 dollars.'))} if values else {}


def build(output, today=None):
    today = today or date.today()
    stored = json.loads(gzip.decompress(SEED.read_bytes())) if SEED.exists() else {}
    def refresh(name,fn):
        try:
            current = fn(today)
            if not current:
                raise ValueError('empty series')
        except (OSError,ValueError,KeyError,TypeError,HTTPException) as exc:
            print(f'Macro comparison · {name}: {exc}',flush=True)
            current = {}
        archived = stored.get(name,{})
        result = {iso:dict(s,cached=True) for iso,s in archived.items()}
        for iso,s in current.items():
            if not result.get(iso) or max(s['values'])>=max(result[iso]['values']):
                result[iso] = s
        return name,result
    feeds = {'annual':annual_gdp,'quarterly':quarterly_gdp,'us_gdp':lambda t:fred_pair(t,False),
             'us_rates':lambda t:fred_pair(t,True)}
    with ThreadPoolExecutor(max_workers=4) as pool:
        data = dict(pool.map(lambda item:refresh(*item),feeds.items()))
    directory = json.loads((ROOT/'data/economies.json').read_text())
    output.mkdir(exist_ok=True,parents=True)
    for iso,(_,name) in directory.items():
        gdp = {f:data[f][iso] for f in ('quarterly','annual') if iso in data[f]}
        us = data['us_gdp'].get(iso)
        if us and max(us['values'])>=max(gdp.get('quarterly',{}).get('values',{}),default=''):
            gdp['quarterly'] = us
        path = output/(slugify(name)+'.json')
        if path.exists():
            for frequency, saved in json.loads(path.read_text()).items():
                if max(saved.get('values',{}),default='') > max(gdp.get(frequency,{}).get('values',{}),default=''):
                    gdp[frequency] = dict(saved,cached=True)
        path.write_text(json.dumps(gdp,separators=(',',':'),allow_nan=False))
    benchmark = output/'usd-benchmark.json'
    rates = data['us_rates'].get('USA') or {}
    saved = (json.loads(benchmark.read_text()) or {}) if benchmark.exists() else {}
    if max(saved.get('values',{}),default='') > max(rates.get('values',{}),default=''):
        rates = dict(saved,cached=True)
    benchmark.write_text(json.dumps(rates or None,separators=(',',':'),allow_nan=False))
    return data
