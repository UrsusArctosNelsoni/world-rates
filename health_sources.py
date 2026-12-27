"""Supplementary cross-country observations for the two economic monitors."""
import csv
import io
import gzip
import json
import math
from fred_observations import series_values
import national_health
import indonesia_labor
from xml.etree.ElementTree import ParseError, fromstring
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen
from quarterly_macro import quarter_from_month

from global_fx import save
from economy_wdi import bulk_observations as world_bank

WDI = {'growth': 'NY.GDP.MKTP.KD.ZG', 'prices': 'FP.CPI.TOTL.ZG',
       'unemployment': 'SL.UEM.TOTL.ZS', 'employment': 'SL.EMP.TOTL.SP.ZS'}
EUROSTAT = {
    'unemployment': ('une_rt_m', 'sex=T&age=TOTAL&unit=PC_ACT&s_adj=SA'),
    'employment': ('lfsi_emp_q', 'sex=T&age=Y20-64&unit=PC_POP&s_adj=SA&indic_em=EMP_LFS'),
    'growth': ('namq_10_gdp', 'na_item=B1GQ&unit=CLV_PCH_SM&s_adj=SCA'),
    'budget': ('gov_10q_ggnfa', 'na_item=B9&sector=S13&unit=PC_GDP&s_adj=NSA'),
    'hicp': ('prc_hicp_minr', 'unit=RCH_A&coicop18=TOTAL'),
}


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
    values = {}
    for stamp, value in series_values(code).items():
        day = date.fromisoformat(stamp)
        period = quarter_from_month(day.year, day.month) if key == 'employment' or iso2 == 'NZ' else stamp[:7]
        if 0 <= value <= 100:
            values[period] = value
    return {iso: values}


ILO = {'employment': 'EMP_DWAP_SEX_AGE_RT', 'unemployment': 'UNE_DEAP_SEX_AGE_RT'}
ILO_URL = 'https://rplumber.ilo.org/data/indicator/?id={}_Q&format=.csv.gz'
OECD_GROWTH = ('https://sdmx.oecd.org/public/rest/v1/data/OECD.SDD.NAD,'
               'DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_OECD,1.1/'
               'Q.....B1GQ......GY.?format=csvfile&startPeriod=1960-Q1')
OECD_LFS_BASE = 'https://sdmx.oecd.org/public/rest/v1/data/OECD.SDD.TPS,DSD_LFS@'
OECD_LFS = {
    'employment': 'DF_IALFS_EMP_WAP_Q,1.0/.EMP_WAP.PT_WAP_SUB._Z.Y._T.Y15T64._Z.Q',
    'unemployment': 'DF_IALFS_INDIC,1.0/.UNE_LF_M.PT_LF_SUB._Z.Y._T.Y_GE15._Z.M',
}


def oecd_url(metric):
    return OECD_GROWTH if metric == 'growth' else OECD_LFS_BASE + OECD_LFS[metric] + '?format=csvfile&startPeriod=1980'


NORDIC = {
    'ssb_growth': ('NOR', 'Statistics Norway',
                   'https://www.ssb.no/en/statbank/table/09190',
                   'https://data.ssb.no/api/pxwebapi/v2/tables/09190/data',
                   {'Makrost': 'bnpb.nr23_9', 'ContentsCode': 'Volum'}),
    'scb_prices': ('SWE', 'Statistics Sweden · CPIF',
                   'https://www.statistikdatabasen.scb.se/pxweb/en/ssd/START__PR__PR0101__PR0101G/KPIF2020/',
                   'https://statistikdatabasen.scb.se/api/v2/tables/TAB6590/data',
                   {'ContentsCode': '000007ZM'}),
}


def observed_quarter(p):
    return (len(p) == 7 and p[:4].isdigit() and p[4:6] == '-Q' and p[-1] in '1234'
            and p <= quarter_from_month(date.today().year, date.today().month))


def ilo_survey_rows(rows, code, directory):
    surveys = {}
    for r in rows:
        iso, source, p = r['ref_area'], r['source'], r['time'].replace('Q', '-Q')
        if (iso not in directory or r['indicator'] != code or not source.startswith('BA:')
                or r['sex'] != 'SEX_T' or r['classif1'] != 'AGE_YTHADULT_YGE15'
                or not observed_quarter(p) or r['note_classif'] or r['obs_status'] not in ('', 'B')):
            continue
        periods, breaks = surveys.setdefault(iso, {}).setdefault(source, ({}, []))
        if r['obs_status'] == 'B':
            breaks.append(p)
        if r['obs_value'] and 0 <= (value := float(r['obs_value'])) <= 100:
            periods[p] = value
    result = {}
    for iso, sources in surveys.items():
        # Use a single national labour-force survey and its latest comparable run.
        candidates = []
        for periods, breaks in sources.values():
            start = max(breaks, default='')
            comparable = {p: v for p, v in periods.items() if p >= start}
            if comparable:
                candidates.append(comparable)
        if candidates:
            result[iso] = max(candidates, key=lambda v: (max(v), len(v)))
    return result


def ilo_labor(code, directory):
    req = Request(ILO_URL.format(code), headers={'User-Agent': 'Mozilla/5.0 (World Rates economic data)'})
    with urlopen(req, timeout=60) as response, gzip.GzipFile(fileobj=response) as raw:
        return ilo_survey_rows(csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig')), code, directory)


def oecd_observations(metric, directory):
    request = Request(oecd_url(metric), headers={'User-Agent': 'Mozilla/5.0 (World Rates economic data)'})
    result, breaks = {}, {}
    with urlopen(request, timeout=50) as response:
        for r in csv.DictReader(io.TextIOWrapper(response, encoding='utf-8-sig')):
            iso, period, status = r['REF_AREA'], r['TIME_PERIOD'], r['OBS_STATUS']
            if iso not in directory or status not in ('A', 'P', 'B'):
                continue
            if metric == 'growth':
                dimensions = ('ADJUSTMENT', 'SECTOR', 'COUNTERPART_SECTOR', 'TRANSACTION', 'INSTR_ASSET',
                              'ACTIVITY', 'EXPENDITURE', 'UNIT_MEASURE', 'PRICE_BASE', 'TRANSFORMATION')
                if tuple(r[k] for k in dimensions) != ('Y', 'S1', 'S1', 'B1GQ', '_Z', '_Z', '_Z', 'PC', 'L', 'GY'):
                    continue
            if metric == 'unemployment':
                if len(period) != 7 or period[4] != '-' or not period[5:].isdigit() or period > date.today().isoformat()[:7]:
                    continue
            elif not observed_quarter(period):
                continue
            if status == 'B':
                breaks[iso] = max(breaks.get(iso, ''), period)
            if r['OBS_VALUE'] and math.isfinite(value := float(r['OBS_VALUE'])):
                if metric == 'growth' or 0 <= value <= 100:
                    result.setdefault(iso, {})[period] = value
    return {iso: {p: v for p, v in values.items() if p >= breaks.get(iso, '')} for iso, values in result.items()}


def nordic_observations(key, directory):
    iso, _, _, base, selection = NORDIC[key]
    query = '&'.join('valueCodes['+dim+']='+code for dim, code in selection.items())
    with urlopen(base+'?lang=en&'+query+'&valueCodes[Tid]=*&outputFormat=json-stat2', timeout=40) as response:
        data = json.load(response)
    for dim, code in selection.items():
        if list(data['dimension'][dim]['category']['index']) != [code]:
            raise ValueError('Unexpected statistical table selection')
    if data['id'][-1] != 'Tid' or math.prod(data['size'][:-1]) != 1:
        raise ValueError('Unexpected statistical table dimensions')
    values = {}
    for period, index in data['dimension']['Tid']['category']['index'].items():
        v = data['value'][index]
        p = period.replace('K', '-Q').replace('M', '-')
        if ('-Q' in p and not observed_quarter(p)) or ('-Q' not in p and p > date.today().isoformat()[:7]):
            continue
        if isinstance(v, (float, int)) and math.isfinite(v):
            values[p] = v
    return {iso: values} if iso in directory else {}


ECB_GAP = 'https://data-api.ecb.europa.eu/service/data/RDF/Q..EUR.4F.CR.DCGDPG.RO?format=csvdata'


def ecb_credit(_, directory):
    areas = {code: iso for iso, (code, _) in directory.items() if iso != 'EMU'}
    if 'EMU' in directory:
        areas['U2'] = 'EMU'

    def parse(rows):
        result = {}
        for row in rows:
            area, period = row['REF_AREA'], row['TIME_PERIOD']
            if (area not in areas or row['KEY'] != f'RDF.Q.{area}.EUR.4F.CR.DCGDPG.RO'
                    or row.get('OBS_STATUS') != 'A' or row.get('UNIT') != 'PC' or row.get('UNIT_MULT') != '0'
                    or not observed_quarter(period) or not row.get('OBS_VALUE')):
                continue
            value = float(row['OBS_VALUE'])
            if math.isfinite(value):
                result.setdefault(areas[area], {})[period] = value
        if not result:
            raise ValueError('No validated ECB credit-gap observations')
        return result

    def xml_rows(binary):
        for series in fromstring(binary).iterfind('.//{*}Series'):
            dimensions = series.attrib
            key = 'RDF.' + '.'.join(dimensions[name] for name in
                    ('FREQ','REF_AREA','CURRENCY','PROVIDER_FM','INSTRUMENT_FM','PROVIDER_FM_ID','DATA_TYPE_FM'))
            for obs in series.iterfind('{*}Obs'):
                yield {**dimensions, **obs.attrib, 'KEY':key}

    xml = ECB_GAP.replace('format=csvdata', 'format=structurespecificdata')
    for url, accept in ((ECB_GAP+'&startPeriod=1980-Q1','text/csv'), (xml,'*/*'), (ECB_GAP,'text/csv')):
        try:
            headers = {'User-Agent':'World Rates economic dashboard', 'Accept':accept}
            with urlopen(Request(url, headers=headers), timeout=25) as response:
                payload = response.read()
            rows = xml_rows(payload) if url == xml else csv.DictReader(io.StringIO(payload.decode('utf-8-sig')))
            return parse(rows)
        except (OSError, HTTPException, ParseError, ValueError, KeyError, csv.Error) as exc:
            last_error = exc
    raise ValueError('ECB credit-gap exports unavailable') from last_error


EU_EXTERNAL = {
    'eurostat_ca': ('bop_c6_q', 'CA', 'BAL'),
    'eurostat_niip': ('bop_iip6_q', 'FA', 'N_LE'),
}


def external_accounts(key, directory):
    dataset, item, stock_flow = EU_EXTERNAL[key]
    query = ('freq=Q&currency=MIO_EUR&partner=WRL_REST&sector10=S1&sectpart=S1'
             f'&bop_item={item}&stk_flow={stock_flow}&sinceTimePeriod=2003-Q1')
    amounts = eurostat((dataset, query), directory)
    gdp = eurostat(('namq_10_gdp', 'freq=Q&unit=CP_MEUR&na_item=B1GQ&s_adj=NSA&sinceTimePeriod=2003-Q1'), directory)
    result = {}
    for iso, periods in amounts.items():
        for p in periods:
            if not observed_quarter(p):
                continue
            end = int(p[:4])*4 + int(p[-1])-1
            window = [f'{i//4}-Q{i%4+1}' for i in range(end-3, end+1)]
            output = gdp.get(iso, {})
            if not all(output.get(q, 0) > 0 for q in window):
                continue
            if key == 'eurostat_ca' and not all(q in periods for q in window):
                continue
            amount = sum(periods[q] for q in window) if key == 'eurostat_ca' else periods[p]
            result.setdefault(iso, {})[p] = 100*amount/sum(output[q] for q in window)
    return result


def refresh_inputs(dist, directory):
    path = dist / 'health-inputs.json'
    seed = Path(__file__).parent / 'data/health-international.json.gz'
    old = json.loads(gzip.decompress(seed.read_bytes())) if seed.exists() else {}
    supplemental = seed.with_name('health-supplemental.json.gz')
    if supplemental.exists():
        old.update(json.loads(gzip.decompress(supplemental.read_bytes())))
    if path.exists():
        old.update(json.loads(path.read_text()))
    sakernas_keys = ('sakernas_annual', 'sakernas_quarterly')
    if 'IDN' in directory and not all(k in old for k in sakernas_keys):
        # A clean deploy can recover previously released survey months after the publisher rolls its table forward.
        try:
            with urlopen('https://world-rates-nu.vercel.app/sakernas-releases.json', timeout=12) as response:
                previous = json.load(response)
            for key in sakernas_keys:
                if key in previous:
                    old.setdefault(key, previous[key])
        except (OSError, HTTPException, ValueError):
            pass
    jobs = [('wdi_' + k, world_bank, code) for k, code in WDI.items()]
    if 'IDN' in directory:
        jobs.extend([('sakernas_annual', indonesia_labor.annual, None), ('sakernas_quarterly', indonesia_labor.quarterly, old.get('sakernas_quarterly', {}))])
    jobs += [('ilo_'+k, ilo_labor, code) for k, code in ILO.items()]
    jobs += [('oecd_'+k, oecd_observations, k) for k in ('growth', *OECD_LFS)]
    jobs += [(k, nordic_observations, k) for k in NORDIC]
    jobs += [(k, external_accounts, k) for k in EU_EXTERNAL]
    if 'NZL' in directory:
        jobs.append(('statsnz_growth', national_health.nz_growth, None))
    jobs.append(('ecb_credit', ecb_credit, None))
    if 'KOR' in directory:
        jobs.append(('korea_balance', national_health.korean_balance, None))
    jobs += [('eu_' + k, eurostat, spec) for k, spec in EUROSTAT.items()]
    jobs += [('fred_'+code+'_'+k, fred_labor, (code,k)) for code in OECD_LABOR for k in ('employment','unemployment')
             if (code,k) != ('ZA','unemployment')]

    def collect(job):
        key, loader, spec = job
        try:
            if key == 'sakernas_quarterly':
                return key, loader(spec, directory)
            values = loader(spec, directory)
            if not any(values.values()):
                raise ValueError('Empty release')
            if key in sakernas_keys:
                older = old.get(key, {}).get('values', {}).get('IDN', {})
                values['IDN'] = {**older, **values['IDN']}
            return key, dict(values=values, cached=False)
        except (OSError, HTTPException, ValueError, KeyError, StopIteration, ParseError, EOFError, zipfile.BadZipFile) as exc:
            print(f'Health monitor {key}: {exc}', flush=True)
            return key, {**old.get(key, {}), 'cached': True}
    with ThreadPoolExecutor(max_workers=5) as pool:
        release = pool.submit(national_health.fiscal_release)

        def fiscal_metric(metric, countries):
            return national_health.reported_fiscal(metric, countries, release.result())

        jobs.extend(('naag_'+metric, fiscal_metric, metric) for metric in ('debt', 'balance'))
        result = dict(pool.map(collect, jobs))
    if 'IDN' in directory:
        save(dist/'sakernas-releases.json', {k:result[k] for k in sakernas_keys})
    save(path, result)
    return result


def source_layer(inputs, iso, key):
    publisher, metric = key.split('_', 1)
    series = inputs.get(key, {})
    if key in EU_EXTERNAL:
        name = 'Eurostat · BPM6 and quarterly national accounts'
        url = 'https://ec.europa.eu/eurostat/databrowser/view/'+EU_EXTERNAL[key][0]+'/default/table?lang=en'
    elif publisher == 'naag':
        name = 'OECD National Accounts · general government '+('gross debt (D4)' if metric == 'debt' else 'net lending/borrowing')
        url = national_health.NAAG
    elif key == 'korea_balance':
        name, url = 'OECD general government B9 / IMF quarterly nominal GDP', national_health.KOR_B9
    elif key == 'ecb_credit':
        name, url = 'ECB · domestic credit-to-GDP gap', 'https://data.ecb.europa.eu/data/datasets/RDF'
    elif key == 'statsnz_growth':
        name, url = 'Stats NZ · seasonally adjusted production GDP', national_health.NZ_INDEX
    elif publisher == 'wdi':
        name = 'World Bank WDI' + (' · ILO modelled estimate, age 15+' if metric in ('employment','unemployment') else '')
        url = 'https://data.worldbank.org/indicator/' + WDI[metric]
    elif publisher == 'ilo':
        name = 'ILOSTAT · national labour-force survey, ages 15+'
        url = 'https://rplumber.ilo.org/data/indicator/?id=' + ILO[metric] + '_Q'
    elif key in NORDIC:
        _, name, url, _, _ = NORDIC[key]
    elif publisher == 'oecd':
        name = 'OECD quarterly national accounts' if metric == 'growth' else 'OECD labour force statistics'
        url = oecd_url(metric)
    elif publisher == 'fred':
        iso2, metric = metric.split('_')
        name = 'OECD via FRED' + (' · ages 15–64' if metric == 'employment' else '')
        url = 'https://fred.stlouisfed.org/series/'+labor_code(iso2, metric)
    else:
        name = 'Eurostat' + (' · ages 20–64' if metric == 'employment' else '')
        url = 'https://ec.europa.eu/eurostat/databrowser/view/' + EUROSTAT[metric][0] + '/default/table?lang=en'
    return name + (' · cached' if series.get('cached') else ''), url, series.get('values', {}).get(iso, {})


def sakernas_layers(metric, inputs=None):
    """National BPS survey, both sexes, ages 15+. Preserve each source's reference frequency."""
    sources = [
        ('BPS · national labour force survey via ADB', indonesia_labor.ADB, {}),
        ('BPS · August 2026 national labour force survey', 'https://www.bps.go.id/en/pressrelease/2026/11/05/169961/unemployment-rate-was-4-75-percent---the-average-wage-of-employees-was-3-42-million-rupiah-.html', {}),
    ]
    archive_values, bulletin_values = (source[2] for source in sources)
    with (Path(__file__).parent / 'data/indonesia-sakernas.csv').open(newline='') as stream:
        for row in csv.DictReader(stream):
            period = row['period']
            unemployment = float(row['unemployment_pct'])
            participation = float(row['participation_pct'])
            value = unemployment if metric == 'unemployment' else participation * (1 - unemployment / 100)
            values = archive_values if len(period) == 4 else bulletin_values
            values[period] = value
    inputs = inputs or {}
    monthly = {'2026-02':[4.68,70.56], '2026-05':[4.65,70.57]}
    annual = inputs.get('sakernas_annual', {})
    quarterly = inputs.get('sakernas_quarterly', {})
    def observations(rows):
        return {p: u if metric == 'unemployment' else part*(1-u/100) for p,(u,part) in rows.items()}
    archive_values.update(observations(annual.get('values', {}).get('IDN', {})))
    monthly.update(quarterly.get('values', {}).get('IDN', {}))
    suffix = ' · cached' if quarterly.get('cached') else ''
    mirrored = {p: url for p, url in quarterly.get('archiveUrls', {}).items() if p in monthly}
    sources.append(('BPS · national quarterly labour survey table 2561'+suffix, indonesia_labor.BPS,
                    observations({p: pair for p, pair in monthly.items() if p not in mirrored})))
    for period, url in sorted(mirrored.items()):
        sources.append(('BPS · national quarterly labour survey via MP Research Lab'+suffix,
                        url, observations({period: monthly[period]})))
    return sources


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
