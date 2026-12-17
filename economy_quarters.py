"""Quarterly external and fiscal indicators with period-matched denominators."""
import csv
import io
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path

import quarterly_fiscal
from economy_external import API
from economy_risks import read_feed, QPSD

GDP = 'IMF quarterly national accounts and exchange rates'
DEBT = 'World Bank quarterly public sector debt'
EU_DEBT = 'Eurostat quarterly government debt'
BUDGET = 'Eurostat quarterly government accounts'
QUARTER = re.compile(r'\d{4}-Q[1-4]$')
GDP_NOTE = ('Quarterly GDP at current prices, unadjusted, in USD billions. IMF QNEA USD where reported, '
            'otherwise local-currency GDP divided by the IMF period-average domestic-currency-per-USD rate.')
SERIES = {
    'q_nominal_gdp_usd_bn': dict(feed=GDP, source='IMF QNEA / ER', sourceUrl='https://data.imf.org/en/datasets/IMF.STA:QNEA', note=GDP_NOTE),
    'q_government_debt': dict(feed=DEBT, source='World Bank QPSD', sourceUrl='https://databank.worldbank.org/source/quarterly-public-sector-debt',
                              note='Reported general government gross debt, all maturities and instruments, nominal value as a percentage of GDP. Coverage may differ from annual WEO.'),
    'eu_government_debt': dict(feed=EU_DEBT, source='Eurostat', sourceUrl='https://ec.europa.eu/eurostat/databrowser/view/gov_10q_ggdebt/default/table?lang=en',
                               note='Maastricht general government consolidated gross debt as a percentage of GDP. The scope differs from annual WEO gross debt.'),
    'q_budget_balance': dict(feed=BUDGET, source='Eurostat', sourceUrl='https://ec.europa.eu/eurostat/databrowser/view/gov_10q_ggnfa/default/table?lang=en',
                             note='Unadjusted quarterly general government net lending or borrowing as a percentage of quarterly GDP.'),
    'bea_budget_balance': dict(feed='BEA quarterly government accounts', source='BEA via FRED',
                              sourceUrl='https://fred.stlouisfed.org/series/AD01RC1Q027SBEA',
                              note='Government net lending or borrowing (NIPA table 3.1), divided by GDP for the same quarter. Both series are seasonally adjusted annual rates in current USD billions.'),
    'imf_budget_balance': dict(feed='IMF quarterly government accounts', source='IMF QGFS / QNEA',
                              sourceUrl='https://data.imf.org/en/datasets/IMF.STA:QGFS',
                              note='General government net lending or borrowing divided by nominal unadjusted GDP for the same quarter, both in domestic currency.'),
    'oecd_budget_balance': dict(feed='OECD quarterly government sector accounts', source='OECD sector accounts / IMF QNEA',
                                sourceUrl='https://data-explorer.oecd.org/vis?df%5Bag%5D=OECD.SDD.NAD&df%5Bid%5D=DSD_NASEC1_IDC%40DF_TABLE801_IDC',
                                note='Reported unadjusted general government net lending or borrowing in national currency divided by nominal GDP for the same quarter.'),
    'esri_budget_balance': dict(feed='Japan Cabinet Office government operations', source='Japan Cabinet Office / IMF QNEA',
                                sourceUrl='https://www.esri.cao.go.jp/en/sna/sddsplus/sddsplus_top.html',
                                note='General government net lending or borrowing in billion yen divided by unadjusted nominal GDP for the same quarter.'),
    'inegi_budget_balance': dict(feed='INEGI quarterly sector accounts', source='INEGI · CSIT',
                                sourceUrl='https://www.inegi.org.mx/programas/sit/2018/',
                                note='General government net lending or borrowing as a share of quarterly GDP, reported in the sector investment financing table.'),
}
RATIOS = {'niip_gdp': ('niip', False), 'ca_gdp': ('current_account', True), 'reserves_gdp': ('reserves', False)}
# These countries used EUR throughout the ten-year query window, except for the recorded accessions.
EURO = dict.fromkeys('AUT BEL CYP DEU ESP EST FIN FRA GRC IRL ITA LTU LUX LVA MLT NLD PRT SVK SVN'.split(), '1999-Q1')
EURO.update(HRV='2023-Q1', BGR='2026-Q1', EMU='1999-Q1')


def ordinal(p):
    return int(p[:4])*4+int(p[-1])-1


def gdp(countries, start):
    def rows(path):
        data = read_feed(API+path+'?startPeriod='+start+'&detail=dataonly', 'text/csv')
        return csv.DictReader(io.StringIO(data.decode('utf-8-sig')))
    with ThreadPoolExecutor(max_workers=2) as pool:
        fx, output = pool.map(rows, ['ER/.XDC_USD.PA_RT.Q', 'QNEA/.B1GQ.V.NSA.USD+XDC.Q'])
    rates = {(r['COUNTRY'],r['TIME_PERIOD']):float(r['OBS_VALUE']) for r in fx
             if r['INDICATOR']=='XDC_USD' and r['TYPE_OF_TRANSFORMATION']=='PA_RT' and r['OBS_VALUE']}
    result = {}
    for r in output:
        iso = {'G163':'EMU','KOS':'XKX'}.get(r['COUNTRY'],r['COUNTRY'])
        p,unit = r['TIME_PERIOD'],r['TYPE_OF_TRANSFORMATION']
        if iso not in countries or not QUARTER.fullmatch(p) or not r['OBS_VALUE'] or unit not in ('USD','XDC'):
            continue
        value = float(r['OBS_VALUE'])
        rate = rates.get((r['COUNTRY'],p))
        if rate is None and iso in EURO and p>=EURO[iso]:
            rate = rates.get(('G163',p))
        if unit=='USD':
            rate = 1
        if not rate or not math.isfinite(rate) or rate<=0 or not math.isfinite(value) or value<=0:
            continue
        periods = result.setdefault(iso,{})
        if unit=='USD' or p not in periods:
            periods[p] = value/rate/1e9
    return result


def debt(countries, start):
    url = QPSD+'DP.DOD.DECT.CR.GG.Z1?source=20&format=json&per_page=20000'
    result, page = {}, 1
    while True:
        meta,rows = json.loads(read_feed(url if page==1 else url+f'&page={page}', 'application/json'))
        for r in rows:
            p,iso,v = r['date'],r['countryiso3code'],r['value']
            if iso in countries and re.fullmatch(r'\d{4}Q[1-4]',p) and isinstance(v,(int,float)) and math.isfinite(v):
                result.setdefault(iso,{})[p[:4]+'-'+p[4:]] = v
        if page>=int(meta['pages']):
            return result
        page+=1


def eurostat(countries, start, debt=False):
    directory=json.loads((Path(__file__).parent/'data/economies.json').read_text())
    codes={code:iso for iso,(code,name) in directory.items()}
    codes['EL']='GRC'
    dataset='gov_10q_ggdebt?na_item=GD' if debt else 'gov_10q_ggnfa?na_item=B9&s_adj=NSA'
    url=('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/'+dataset+
         '&freq=Q&unit=PC_GDP&sector=S13&sinceTimePeriod='+start+'-Q1')
    data=json.loads(read_feed(url,'application/json'))
    if data['id'][-2:]!=['geo','time'] or any(n!=1 for n in data['size'][:-2]):
        raise ValueError('Unexpected Eurostat fiscal dimensions')
    times=data['dimension']['time']['category']['index']
    result={}
    for geo,i in data['dimension']['geo']['category']['index'].items():
        if codes.get(geo) in countries:
            values={p:v for p,j in times.items() if (v:=data['value'].get(str(i*len(times)+j))) is not None}
            if values:
                result[codes[geo]]=values
    return result


def collect(countries, emit):
    today = date.today()
    current = today.year*4+(today.month-1)//3
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs={pool.submit(fn,countries,str(today.year-10)):key for key,fn in
              [('q_nominal_gdp_usd_bn',gdp),('q_government_debt',debt),('q_budget_balance',eurostat),
               ('bea_budget_balance',quarterly_fiscal.bea),('imf_budget_balance',quarterly_fiscal.imf_budget),
               ('esri_budget_balance',quarterly_fiscal.japan_budget),
               ('oecd_budget_balance',quarterly_fiscal.oecd_budget),('inegi_budget_balance',quarterly_fiscal.inegi)]}
        jobs[pool.submit(eurostat,countries,str(today.year-10),True)]='eu_government_debt'
        for job in as_completed(jobs):
            key=jobs[job]
            try:
                rows={iso:{key:{p:v for p,v in data.items() if QUARTER.fullmatch(p) and ordinal(p)<current}}
                      for iso,data in job.result().items()}
                if not any(d[key] for d in rows.values()):
                    raise ValueError('No completed quarterly observations')
                emit(SERIES[key]['feed'],rows)
            except Exception as exc:
                emit(SERIES[key]['feed'],{},str(exc))


def add_quarters(country, previous):
    series=country['series']
    candidates={}
    for key,meta in SERIES.items():
        raw=series.pop(key,None)
        if not raw:
            continue
        target=key.split('_',1)[1]
        health=country['feeds'][meta['feed']]
        values=raw['values']
        prior = previous.get('series', {}).get(target, {})
        if prior.get('quarterly', {}).get('feed') == meta['feed']:
            cached = {p: v for p, v in prior['values'].items() if QUARTER.fullmatch(p)}
            if health['status'] == 'down' or max(cached, default='') > max(values, default=''):
                health['cached'] = bool(cached.keys() - values.keys())
                if health['cached'] and health['status'] == 'ok':
                    health['detail'] = 'The provider returned an earlier period. Retained later published observations.'
                values = {**cached, **values}
        # Pick a single comparable quarterly history, even when two providers cover the country.
        if not values:
            continue
        if key in ('imf_budget_balance', 'oecd_budget_balance') and not quarterly_fiscal.verified_balances({target: values}):
            continue
        rank=(max(values),health['status']=='ok' and not health['cached'],key != 'oecd_budget_balance',len(values))
        if target not in candidates or rank>candidates[target][0]:
            candidates[target]=(rank,values,meta)
    for key in {k.split('_', 1)[1] for k in SERIES} & series.keys():
        item = series[key]
        item['values'] = {p: v for p, v in item['values'].items() if p.isdigit()}
    for key,(_,values,meta) in candidates.items():
        item=series[key]
        item['values'].update(values)
        item['quarterly']=meta
    gdp_values=series['nominal_gdp_usd_bn']['values']
    for key,(numerator,flow) in RATIOS.items():
        target=series[key]
        target['values']={p:v for p,v in target['values'].items() if p.isdigit()}
        values=series[numerator]['values']
        for p in gdp_values:
            if not QUARTER.fullmatch(p) or p not in values:
                continue
            end=ordinal(p)
            window=[f'{i//4}-Q{i%4+1}' for i in range(end-3,end+1)]
            if not all(gdp_values.get(q,0)>0 for q in window) or (flow and not all(q in values for q in window)):
                continue
            amount=sum(values[q] for q in window) if flow else values[p]
            target['values'][p]=round(100*amount/sum(gdp_values[q] for q in window),6)
        src=series[numerator]
        feed=src['feed']+' / '+GDP
        target['quarterly']=dict(source=src['source']+' / IMF QNEA and ER',sourceUrl=src['sourceUrl'],feed=feed,
            note=('Four-quarter current-account balance' if flow else 'Quarter-end '+src['label'].lower())+
                 ' divided by nominal USD GDP over the four quarters ending in the same period, times 100. '+GDP_NOTE)
        inputs=[country['feeds'][f] for f in (GDP,src['feed'])]
        failed=next((h for h in inputs if h['status']!='ok'),None)
        country['feeds'][feed]={**(failed or inputs[0]),'label':feed,'cached':any(h['cached'] for h in inputs)}
