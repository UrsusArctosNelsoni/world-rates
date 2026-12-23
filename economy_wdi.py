"""Annual World Bank WDI observations and same-country, same-year fragility metrics."""
import csv
import io
import json
import zipfile
import math
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from http.client import HTTPException
from urllib.request import Request, urlopen

GDP = 'NY.GDP.MKTP.CD'
CURRENT_ACCOUNT = 'BN.CAB.XOKA.GD.ZS'
RESERVES = 'FI.RES.TOTL.CD'
SHORT_DEBT = 'DT.DOD.DSTC.IR.ZS'
INFLATION = 'FP.CPI.TOTL.ZG'
IDS_BULK = 'https://databankfiles.worldbank.org/public/ddpext_download/IDS_CSV.zip'
DEBT_STOCK = 'DT.DOD.DSTC.CD'

def _meta(key, label, unit, code, note):
    return {
        'label': label, 'group': 'Fragility indicators', 'unit': unit,
        'source': f'https://data.worldbank.org/indicator/{code}',
        'feed': f'wdi_{key}', 'note': note,
    }

SERIES = {
    'ca_gdp': _meta('ca_gdp', 'Current account balance / GDP', '%', CURRENT_ACCOUNT,
                    'Annual balance as a share of nominal GDP, as published by World Bank WDI.'),
    'nominal_gdp_usd_bn': _meta('nominal_gdp_usd_bn', 'Nominal GDP', 'USD bn', GDP,
                               'Annual GDP in current US dollars divided by one billion.'),
    'reserves_gdp': _meta('reserves_gdp', 'International reserves / GDP', '%', RESERVES,
                          'Total reserves including gold (current USD) divided by same-year GDP (NY.GDP.MKTP.CD, current USD), times 100.'),
    'short_debt_reserves_wdi': _meta('short_debt_reserves_wdi', 'Short-term external debt / reserves', '%', SHORT_DEBT,
                                    'Published WDI ratio where available. For later years, the World Bank International Debt Statistics release supplies short-term debt and total reserves including gold, both in current US dollars for the same year. The debt measure includes interest arrears and uses original maturity.'),
    'cpi_3y_avg': _meta('cpi_3y_avg', 'CPI inflation, trailing three-year average', '%', INFLATION,
                       'Arithmetic mean of published annual CPI inflation rates for this year and the two preceding calendar years. All three are required.'),
}

DEPENDENCIES = {
    'ca_gdp': (CURRENT_ACCOUNT,), 'nominal_gdp_usd_bn': (GDP,),
    'reserves_gdp': (RESERVES, GDP), 'short_debt_reserves_wdi': (SHORT_DEBT,),
    'cpi_3y_avg': (INFLATION,),
}

def bulk_observations(code, countries):
    url = f'https://api.worldbank.org/v2/en/indicator/{code}?downloadformat=csv'
    request = Request(url, headers={'User-Agent': 'Mozilla/5.0 (World Rates economic data)'})
    with urlopen(request, timeout=50) as response, zipfile.ZipFile(io.BytesIO(response.read())) as archive:
        file = next(name for name in archive.namelist() if name.startswith('API_') and name.endswith('.csv'))
        with archive.open(file) as raw:
            lines = io.TextIOWrapper(raw, encoding='utf-8-sig')
            header = next(line for line in lines if '"Country Code"' in line)
            result = {}
            for row in csv.DictReader(lines, fieldnames=next(csv.reader([header]))):
                iso = row['Country Code']
                if iso in countries and row['Indicator Code'] == code:
                    result[iso] = {year: float(value) for year, value in row.items()
                                   if year and year.isdigit() and int(year) < date.today().year
                                   and value and math.isfinite(float(value))}
            return result


def _fetch(code, countries):
    try:
        return api_observations(code, countries)
    except (OSError, ValueError, HTTPException):
        try:
            return bulk_observations(code, countries)
        except (zipfile.BadZipFile, StopIteration) as exc:
            raise ValueError(f'No WDI observations in the bulk archive for {code}') from exc


def api_observations(code, countries):
    # A single cross-country series request avoids thousands of per-country requests.
    url = f'https://api.worldbank.org/v2/country/all/indicator/{code}?source=2&format=json&per_page=20000'
    page, result = 1, {}
    while True:
        page_url = url if page == 1 else f'{url}&page={page}'
        with urlopen(Request(page_url, headers={'Accept': 'application/json'}), timeout=55) as response:
            payload = json.load(response)
        if not isinstance(payload, list) or len(payload) != 2 or not isinstance(payload[1], list):
            raise ValueError('WDI returned no observation table')
        for row in payload[1]:
            iso = row.get('countryiso3code')
            year = row.get('date', '')
            value = row.get('value')
            if (iso in countries and row.get('indicator', {}).get('id') == code
                    and len(year) == 4 and year.isdigit() and int(year) <= date.today().year
                    and type(value) in (int, float) and math.isfinite(value)):
                result.setdefault(iso, {})[year] = value
        if page >= int(payload[0]['pages']):
            return result
        page += 1

def ids_ratios(stream, countries, current_year):
    rows = csv.DictReader(stream)
    columns = rows.fieldnames or []
    if not {'Country Code', 'Counterpart-Area Code', 'Series Code'}.issubset(columns):
        raise ValueError('Unexpected World Bank IDS columns')
    years = [y for y in columns if len(y) == 4 and y.isdigit() and int(y) < current_year]
    inputs = {}
    for row in rows:
        iso = row['Country Code'].strip()
        code = row['Series Code'].strip()
        if iso in countries and row['Counterpart-Area Code'].strip() == 'WLD' and code in (DEBT_STOCK, RESERVES):
            inputs.setdefault(iso, {})[code] = row
    result = {}
    for iso, pair in inputs.items():
        if DEBT_STOCK not in pair or RESERVES not in pair:
            continue
        for year in years:
            try:
                debt, reserves = float(pair[DEBT_STOCK][year]), float(pair[RESERVES][year])
            except (ValueError, TypeError):
                continue
            if math.isfinite(debt) and math.isfinite(reserves) and debt >= 0 and reserves > 0:
                result.setdefault(iso, {})[year] = 100 * debt / reserves
    if not result:
        raise ValueError('World Bank IDS returned no matched debt and reserve observations')
    return result


def ids_api_ratios(countries, current_year):
    url = (f'https://api.worldbank.org/v2/sources/6/country/all/series/{DEBT_STOCK};{RESERVES}'
           '/time/all/counterpart-area/WLD/data?format=json&per_page=5000')
    inputs = {}
    page = 1
    while True:
        request = Request(f'{url}&page={page}', headers={'Accept': 'application/json'})
        with urlopen(request, timeout=40) as response:
            data = json.load(response)
        source = data['source']
        if source['id'] != '6' or int(data['page']) != page or not isinstance(source['data'], list):
            raise ValueError('Unexpected World Bank IDS page')
        for row in source['data']:
            dims = {v['concept']: v['id'] for v in row['variable']}
            iso, code, period = dims['Country'], dims['Series'], dims['Time']
            if (iso not in countries or dims['Counterpart-Area'] != 'WLD'
                    or code not in (DEBT_STOCK, RESERVES) or not re.fullmatch(r'YR\d{4}', period)
                    or int(period[2:]) >= current_year or row['value'] is None):
                continue
            value = float(row['value'])
            if math.isfinite(value):
                inputs.setdefault((iso, period[2:]), {})[code] = value
        if page >= int(data['pages']):
            break
        page += 1
    result = {}
    for (iso, year), pair in inputs.items():
        if pair.get(DEBT_STOCK, -1) >= 0 and pair.get(RESERVES, 0) > 0:
            result.setdefault(iso, {})[year] = 100 * pair[DEBT_STOCK] / pair[RESERVES]
    if not result:
        raise ValueError('No matching observations in the World Bank IDS API')
    return result


def debt_observations(countries):
    errors = []
    data = {}
    try:
        data = _fetch(SHORT_DEBT, countries)
    except (OSError, ValueError, HTTPException) as exc:
        errors.append(f'WDI: {exc}')
    try:
        try:
            request = Request(IDS_BULK, headers={'User-Agent': 'World Rates economic dashboard'})
            with urlopen(request, timeout=30) as response:
                binary = response.read(32_000_001)
            if len(binary) > 32_000_000:
                raise ValueError('Unexpected IDS archive size')
            with zipfile.ZipFile(io.BytesIO(binary)) as archive, archive.open('IDS_ALLCountries_Data.csv') as raw:
                additions = ids_ratios(io.TextIOWrapper(raw, encoding='utf-8-sig'), countries, date.today().year)
        except (OSError, ValueError, KeyError, zipfile.BadZipFile, HTTPException):
            additions = ids_api_ratios(countries, date.today().year)
        for iso, values in additions.items():
            observed = data.setdefault(iso, {})
            cutoff = max(observed, default='')
            observed.update({year:v for year,v in values.items() if year > cutoff})
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, HTTPException) as exc:
        errors.append(f'IDS: {exc}')
    return data, ' / '.join(errors) or None


def _transform(key, values, denominator=None):
    if key == 'nominal_gdp_usd_bn':
        return {year: gdp / 1e9 for year, gdp in values.items() if gdp > 0}
    if key == 'reserves_gdp':
        return {year: 100 * level / denominator[year] for year, level in values.items()
                if level >= 0 and denominator.get(year, 0) > 0}
    if key == 'cpi_3y_avg':
        averages = {}
        for year, latest in values.items():
            earlier = [values.get(str(int(year) - n)) for n in (1, 2)]
            if None not in earlier:
                averages[year] = (latest + sum(earlier)) / 3
        return averages
    return values

def collect(countries, emit):
    observations, failures = {}, {}
    pending = dict(DEPENDENCIES)
    indicator_codes = dict.fromkeys(code for codes in DEPENDENCIES.values() for code in codes)
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(_fetch, code, countries): code for code in indicator_codes if code != SHORT_DEBT}
        futures[pool.submit(debt_observations, countries)] = SHORT_DEBT
        for future in as_completed(futures):
            code = futures[future]
            try:
                if code == SHORT_DEBT:
                    observations[code], error = future.result()
                    if error:
                        failures[code] = error
                else:
                    observations[code] = future.result()
            except (OSError, ValueError, KeyError, TypeError, HTTPException) as error:
                failures[code] = f'{code}: {error}'
            for key, codes in list(pending.items()):
                if all(c in observations or c in failures for c in codes):
                    feed = SERIES[key]['feed']
                    errors = [failures[c] for c in codes if c in failures]
                    if any(c not in observations for c in codes):
                        emit(feed, {}, ' / '.join(errors))
                    else:
                        data = {}
                        for country, values in observations[codes[0]].items():
                            denominator = observations[GDP].get(country, {}) if key == 'reserves_gdp' else None
                            result = _transform(key, values, denominator)
                            if result:
                                data[country] = {key: result}
                        emit(feed, data, ' / '.join(errors) or None)
                    del pending[key]
