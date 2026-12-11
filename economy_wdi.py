"""Annual World Bank WDI observations and same-country, same-year fragility metrics."""
import json
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from http.client import HTTPException
from urllib.request import Request, urlopen

GDP = 'NY.GDP.MKTP.CD'
CURRENT_ACCOUNT = 'BN.CAB.XOKA.GD.ZS'
RESERVES = 'FI.RES.TOTL.CD'
SHORT_DEBT = 'DT.DOD.DSTC.IR.ZS'
INFLATION = 'FP.CPI.TOTL.ZG'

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
    'short_debt_reserves_wdi': _meta('short_debt_reserves_wdi', 'Short-term external debt / reserves (WDI)', '%', SHORT_DEBT,
                                    'WDI includes debt with original maturity of one year or less and arrears on long-term interest; reserves include gold. The class workbook defines original maturity as less than one year.'),
    'cpi_3y_avg': _meta('cpi_3y_avg', 'CPI inflation, trailing three-year average', '%', INFLATION,
                       'Arithmetic mean of published annual CPI inflation rates for this year and the two preceding calendar years. All three are required.'),
}

DEPENDENCIES = {
    'ca_gdp': (CURRENT_ACCOUNT,), 'nominal_gdp_usd_bn': (GDP,),
    'reserves_gdp': (RESERVES, GDP), 'short_debt_reserves_wdi': (SHORT_DEBT,),
    'cpi_3y_avg': (INFLATION,),
}

def _fetch(code, countries):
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
        futures = {pool.submit(_fetch, code, countries): code for code in indicator_codes}
        for future in as_completed(futures):
            code = futures[future]
            try:
                observations[code] = future.result()
            except (OSError, ValueError, KeyError, TypeError, HTTPException) as error:
                failures[code] = f'{code}: {error}'
            for key, codes in list(pending.items()):
                if all(c in observations or c in failures for c in codes):
                    feed = SERIES[key]['feed']
                    errors = [failures[c] for c in codes if c in failures]
                    if errors:
                        emit(feed, {}, ' / '.join(errors))
                    else:
                        data = {}
                        for country, values in observations[codes[0]].items():
                            denominator = observations[GDP].get(country, {}) if key == 'reserves_gdp' else None
                            result = _transform(key, values, denominator)
                            if result:
                                data[country] = {key: result}
                        emit(feed, data)
                    del pending[key]
