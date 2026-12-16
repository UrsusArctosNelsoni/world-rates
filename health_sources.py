"""Supplementary cross-country observations for the two economic monitors."""
import csv
import io
import gzip
import json
import math
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen
from quarterly_macro import quarter_from_month

from global_fx import save

WDI = {'growth': 'NY.GDP.MKTP.KD.ZG', 'prices': 'FP.CPI.TOTL.ZG',
       'unemployment': 'SL.UEM.TOTL.ZS', 'employment': 'SL.EMP.TOTL.SP.ZS'}
EUROSTAT = {
    'unemployment': ('une_rt_m', 'sex=T&age=TOTAL&unit=PC_ACT&s_adj=SA'),
    'employment': ('lfsi_emp_q', 'sex=T&age=Y20-64&unit=PC_POP&s_adj=SA&indic_em=EMP_LFS'),
    'growth': ('namq_10_gdp', 'na_item=B1GQ&unit=CLV_PCH_SM&s_adj=SCA'),
    'budget': ('gov_10q_ggnfa', 'na_item=B9&sector=S13&unit=PC_GDP&s_adj=NSA'),
    'hicp': ('prc_hicp_minr', 'unit=RCH_A&coicop18=TOTAL'),
}


def world_bank(code, directory):
    url = f'https://api.worldbank.org/v2/en/indicator/{code}?downloadformat=csv'
    with urlopen(url, timeout=50) as response, zipfile.ZipFile(io.BytesIO(response.read())) as archive:
        file = next(name for name in archive.namelist() if name.startswith('API_') and name.endswith('.csv'))
        with archive.open(file) as raw:
            lines = io.TextIOWrapper(raw, encoding='utf-8-sig')
            header = next(line for line in lines if '"Country Code"' in line)
            result = {}
            for row in csv.DictReader(lines, fieldnames=next(csv.reader([header]))):
                iso = row['Country Code']
                if iso in directory and row['Indicator Code'] == code:
                    result[iso] = {year: float(value) for year, value in row.items()
                                   if year and year.isdigit() and int(year) < date.today().year
                                   and value and math.isfinite(float(value))}
            return result


def eurostat(spec, directory):
    dataset, query = spec
    url = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/' + dataset + '?' + query
    with urlopen(url, timeout=50) as response:
        data = json.load(response)
    ids = data['id']
    sizes = dict(zip(ids, data['size']))
    if any(n != 1 for key, n in sizes.items() if key not in ('geo', 'time')):
        raise ValueError('Unexpected Eurostat series dimensions')
    dims = data['dimension']
    countries = {('EL' if code == 'GR' else code): iso for iso, (code, _) in directory.items() if iso != 'EMU'}
    # Eurostat distinguishes the EU from the euro area. A fixed-membership
    # aggregate is comparable only during the years with those members.
    euro_periods = {'EA11': (1999, 2000), 'EA12': (2001, 2006), 'EA13': (2007, 2007),
                    'EA15': (2008, 2008), 'EA16': (2009, 2010), 'EA17': (2011, 2013),
                    'EA18': (2014, 2014), 'EA19': (2015, 2022), 'EA20': (2023, 2025),
                    'EA21': (2026, 9999), 'EA': (1999, 9999)}
    if 'EMU' in directory:
        countries.update(dict.fromkeys(euro_periods, 'EMU'))
    result = {}
    for geo, gi in sorted(dims['geo']['category']['index'].items(), key=lambda item: item[0] == 'EA'):
        if geo not in countries:
            continue
        values = {}
        for period, ti in dims['time']['category']['index'].items():
            if geo in euro_periods and not euro_periods[geo][0] <= int(period[:4]) <= euro_periods[geo][1]:
                continue
            index = 0
            for key in ids:
                index = index * sizes[key] + {'geo': gi, 'time': ti}.get(key, 0)
            value = data['value'].get(str(index))
            if isinstance(value, (float, int)) and math.isfinite(value):
                values[period] = value
        if values:
            result.setdefault(countries[geo], {}).update(values)
    return result


# Non-Eurostat labor histories for economies with OECD series via FRED.
OECD_LABOR = ('AU', 'CA', 'CL', 'IL', 'JP', 'KR', 'NZ', 'GB', 'ZA')


def labor_code(iso2, key):
    if key == 'employment':
        return 'LREM64TT'+iso2+'Q156N'
    return 'LRHUTTTT'+iso2+('Q156S' if iso2 == 'NZ' else 'M156S')


def fred_labor(spec, directory):
    iso2, key = spec
    iso = next(i for i,(code,_) in directory.items() if code == iso2)
    code = labor_code(iso2,key)
    url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code
    with urlopen(url, timeout=25) as response:
        values = {}
        for row in csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig')):
            if row[code] in ('','.'):
                continue
            day = date.fromisoformat(row['observation_date'])
            period = quarter_from_month(day.year, day.month) if key == 'employment' or iso2 == 'NZ' else day.isoformat()[:7]
            value = float(row[code])
            if 0 <= value <= 100 and day <= date.today():
                values[period] = value
    return {iso: values}


def refresh_inputs(dist, directory):
    path = dist / 'health-inputs.json'
    seed = Path(__file__).parent / 'data/health-international.json.gz'
    old = json.loads(gzip.decompress(seed.read_bytes())) if seed.exists() else {}
    if path.exists():
        old.update(json.loads(path.read_text()))
    jobs = [('wdi_' + k, world_bank, code) for k, code in WDI.items()]
    jobs += [('eu_' + k, eurostat, spec) for k, spec in EUROSTAT.items()]
    jobs += [('fred_'+code+'_'+k, fred_labor, (code,k)) for code in OECD_LABOR for k in ('employment','unemployment')
             if (code,k) != ('ZA','unemployment')]

    def collect(job):
        key, loader, spec = job
        try:
            values = loader(spec, directory)
            if not any(values.values()):
                raise ValueError('Empty release')
            return key, dict(values=values, cached=False)
        except (OSError, HTTPException, ValueError, KeyError, StopIteration, zipfile.BadZipFile) as exc:
            print(f'Health monitor {key}: {exc}', flush=True)
            return key, {**old.get(key, {}), 'cached': True}
    with ThreadPoolExecutor(max_workers=5) as pool:
        result = dict(pool.map(collect, jobs))
    save(path, result)
    return result


def source_layer(inputs, iso, key):
    publisher, metric = key.split('_', 1)
    series = inputs.get(key, {})
    if publisher == 'wdi':
        name = 'World Bank WDI' + (' · ILO modelled estimate, age 15+' if metric in ('employment','unemployment') else '')
        url = 'https://data.worldbank.org/indicator/' + WDI[metric]
    elif publisher == 'fred':
        iso2, metric = metric.split('_')
        name = 'OECD via FRED' + (' · ages 15–64' if metric == 'employment' else '')
        url = 'https://fred.stlouisfed.org/series/'+labor_code(iso2, metric)
    else:
        name = 'Eurostat' + (' · ages 20–64' if metric == 'employment' else '')
        url = 'https://ec.europa.eu/eurostat/databrowser/view/' + EUROSTAT[metric][0] + '/default/table?lang=en'
    return name + (' · cached' if series.get('cached') else ''), url, series.get('values', {}).get(iso, {})


def contraction_events(values, country, iso):
    """Up to three deepest observed negative calendar years outside the common shock windows."""
    rows = sorted((v, y) for y, v in values.items() if v < 0 and y >= '1970'
                  and y not in ('2000','2001','2008','2009','2020'))
    events = []
    for _, year in rows:
        if any(abs(int(year) - int(e['start'][:4])) <= 1 for e in events):
            continue
        events.append(dict(id='gdp-'+year, name=f'{year} {country} real GDP contraction',
                           start=year+'-01', end=year+'-12', scope='Domestic GDP observation',
                           url='https://data.worldbank.org/indicator/NY.GDP.MKTP.KD.ZG?locations='+iso))
        if len(events) == 3:
            break
    return events


def banking_events():
    """Published calendar-year windows from Laeven and Valencia (2026), Table A1."""
    url = 'https://www.imf.org/en/publications/wp/issues/2026/05/14/systemic-banking-crises-database-1970-2025-576036'
    result = {}
    with (Path(__file__).parent / 'data/health-banking-episodes.csv').open() as stream:
        for row in csv.DictReader(stream):
            start, end = row['start_year'], row['end_year']
            years = start if start == end else start + '–' + end
            result.setdefault(row['iso'], []).append(dict(
                id='banking-'+start, name=years+' domestic banking crisis',
                start=start+'-01', end=end+'-12', scope='IMF banking crisis comparison window', url=url))
    return result
