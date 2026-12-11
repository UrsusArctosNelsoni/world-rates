"""Reported BPM6 transactions and positions from the IMF's public SDMX API."""
import csv
import gzip
import io
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from urllib.request import Request, urlopen

API = 'https://api.imf.org/external/sdmx/2.1/data/IMF.STA,'
GROUPS = {'bop': 'Balance of payments', 'iip': 'International investment position'}
# The euro area's external accounts exclude transactions between area members.
ALIASES = {'EMU': 'G163', 'XKX': 'KOS'}
CATALOG = {
    'bop': {
        'NETCD_T': {
            'CAB': ('current_account', 'Current account balance'),
            'GS': ('goods_services', 'Goods and services balance'),
            'G': ('goods', 'Goods balance'), 'S': ('services', 'Services balance'),
            'IN1': ('primary_income', 'Primary income balance'),
            'IN2': ('secondary_income', 'Secondary income balance'),
            'KAB': ('capital_account', 'Capital account balance'),
            'EO': ('errors_omissions', 'Net errors and omissions'),
        },
        'CD_T': {'G': ('goods_exports', 'Goods exports'), 'S': ('services_exports', 'Services exports'),
                 '_T_F_D4P': ('investment_income_credit', 'Investment income receipts')},
        'DB_T': {'G': ('goods_imports', 'Goods imports'), 'S': ('services_imports', 'Services imports'),
                 '_T_F_D4P': ('investment_income_debit', 'Investment income payments')},
        'NNAFANIL_T': {'FAB': ('financial_account', 'Financial account balance'),
                       'D_F': ('direct_investment', 'Net direct investment'),
                       'P_F': ('portfolio_investment', 'Net portfolio investment'),
                       'F_F7': ('derivatives', 'Net financial derivatives'),
                       'O_F': ('other_investment', 'Net other investment')},
        'A_T': {'R_F': ('reserves_flow', 'Transactions in reserve assets')},
    },
    'iip': {
        'NETAL_P': {'NIIP': ('niip', 'Net international investment position')},
        'A_P': {'IIP': ('assets', 'External assets'), 'R': ('reserves', 'Reserve assets')},
        'L_P': {'IIP': ('liabilities', 'External liabilities')},
    },
}
for entry, side in [('A_P', 'assets'), ('L_P', 'liabilities')]:
    for code, kind, title in [('D', 'direct', 'Direct investment'), ('P_MV', 'portfolio', 'Portfolio investment'),
                              ('O', 'other', 'Other investment'), ('F_F7_T', 'derivative', 'Financial derivative')]:
        CATALOG['iip'][entry][code] = (f'{kind}_{side}', f'{title} {side}')
for entry, side in [('CD_T', 'credit'), ('DB_T', 'debit')]:
    for code, key, label in [('IN1', 'primary_income', 'Primary income'), ('IN2', 'secondary_income', 'Secondary income')]:
        CATALOG['bop'][entry][code] = (f'{key}_{side}', f'{label} {side}')
for entry, side in [('A_NFA_T', 'assets'), ('L_NIL_T', 'liabilities')]:
    CATALOG['bop'][entry] = {
        code: (f'{key}_{side}_flow', f'{label}, {side} transactions')
        for code, key, label in [
            ('D_F', 'direct', 'Direct investment'), ('D_F5', 'direct_equity', 'Direct investment equity and fund shares'),
            ('D_FL', 'direct_debt', 'Direct investment debt instruments'), ('P_F', 'portfolio', 'Portfolio investment'),
            ('P_F5', 'portfolio_equity', 'Portfolio equity and fund shares'), ('P_F3', 'portfolio_debt', 'Portfolio debt securities'),
            ('O_F', 'other', 'Other investment')
        ]
    }
for entry, side in [('A_P', 'assets'), ('L_P', 'liabilities')]:
    for code, key, label in [('D_F5','direct_equity','Direct investment equity'), ('D_FL','direct_debt','Direct investment debt'),
                             ('P_F5_MV','portfolio_equity','Portfolio equity'), ('P_F3_MV','portfolio_debt','Portfolio debt')]:
        CATALOG['iip'][entry][code] = (f'{key}_{side}', f'{label} {side}')
SERIES = {}
for feed, entries in CATALOG.items():
    for indicators in entries.values():
        for key, label in indicators.values():
            SERIES[key] = dict(label=label, group=GROUPS[feed], unit='USD billions',
                               source='IMF ' + feed.upper(), feed=feed,
                               sourceUrl='https://data.imf.org/en/datasets/IMF.STA:' + feed.upper())

MEMOS = {}
for side, direction in [('liabilities', 'inflows'), ('assets', 'outflows')]:
    for name, first, second in [('growth_seeking', 'direct', 'portfolio_equity'), ('yield_seeking', 'portfolio_debt', 'other')]:
        key = name + '_' + direction
        MEMOS[key] = (f'{first}_{side}_flow', f'{second}_{side}_flow', 1)
        SERIES[key] = dict(SERIES['financial_account'], label=name.replace('_',' ').capitalize() + ' ' + direction,
                           methodology=f'{first.replace("_"," ")} plus {second.replace("_"," ")} {side} transactions, matching periods.')
MEMOS['financial_account_ex_reserves'] = ('financial_account', 'reserves_flow', -1)
SERIES['financial_account_ex_reserves'] = dict(SERIES['financial_account'], label='Financial account excluding reserve transactions',
                                              methodology='Reported BPM6 financial account less transactions in reserve assets.')


def _read(feed, freq, indicators, countries, deadline):
    start = '2000' if freq == 'A' else str(date.today().year - 10)
    geography = '+'.join(countries) if len(countries) <= 10 else ''
    codes = '+'.join(indicators)
    entries = '+'.join(e for e, series in CATALOG[feed].items() if set(series).intersection(indicators))
    path = f'{API}{feed.upper()}/{geography}.{entries}.{codes}.USD.{freq}?startPeriod={start}&detail=dataonly'
    request = Request(path, headers={'Accept': 'text/csv', 'Accept-Encoding': 'gzip'})
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError('build time budget exhausted')
    data = {}
    with urlopen(request, timeout=min(30, remaining)) as response:
        stream = gzip.GzipFile(fileobj=response) if response.headers.get('Content-Encoding') == 'gzip' else response
        rows = csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline=''))
        required = {'COUNTRY', 'BOP_ACCOUNTING_ENTRY', 'INDICATOR', 'UNIT', 'FREQUENCY', 'TIME_PERIOD', 'OBS_VALUE'}
        if not required.issubset(rows.fieldnames or []):
            raise ValueError('unexpected IMF CSV headers')
        for i, row in enumerate(rows):
            if i % 256 == 0 and time.monotonic() >= deadline:
                raise TimeoutError('build time budget exhausted')
            iso = countries.get(row['COUNTRY'])
            series = CATALOG[feed].get(row['BOP_ACCOUNTING_ENTRY'], {}).get(row['INDICATOR'])
            if not iso or not series or row['UNIT'] != 'USD' or row['FREQUENCY'] != freq:
                continue
            period = row['TIME_PERIOD']
            if not re.fullmatch(r'\d{4}' if freq == 'A' else r'\d{4}-Q[1-4]', period):
                continue
            if row['OBS_VALUE'] in ('', '..', 'NA'):
                continue
            # This API emits USD already expressed in units. SCALE is display precision.
            value = float(row['OBS_VALUE']) / 1e9
            if math.isfinite(value):
                data.setdefault(iso, {}).setdefault(series[0], {})[period] = value
    return data


def collect(countries, emit):
    """Fetch selected economies in batches. Retain successful batches during partial outages."""
    mapped = {ALIASES.get(iso, iso): iso for iso in countries}
    data = {feed: {} for feed in CATALOG}
    errors = {feed: [] for feed in CATALOG}
    deadline = time.monotonic() + 115
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {}
        for freq in ('A', 'Q'):
            for feed, entries in CATALOG.items():
                codes = list(dict.fromkeys(code for series in entries.values() for code in series))
                for start in range(0, len(codes), 5):
                    batch = codes[start:start + 5]
                    job = pool.submit(_read, feed, freq, batch, mapped, deadline)
                    jobs[job] = (feed, freq, batch)
        for job in as_completed(jobs):
            feed, freq, batch = jobs[job]
            try:
                rows = job.result()
            except (OSError, ValueError, EOFError, csv.Error) as error:
                errors[feed].append(f'{freq} {",".join(batch)}: {error}')
                continue
            for iso, indicators in rows.items():
                for key, values in indicators.items():
                    data[feed].setdefault(iso, {}).setdefault(key, {}).update(values)
    for records in data['bop'].values():
        for key, (a, b, sign) in MEMOS.items():
            left, right = records.get(a, {}), records.get(b, {})
            common = left.keys() & right.keys()
            if common:
                records[key] = {period: left[period] + sign * right[period] for period in sorted(common)}
    for feed in CATALOG:
        if not data[feed] and not errors[feed]:
            errors[feed].append('No observations returned for the selected economies')
        emit(feed, data[feed], '; '.join(errors[feed]) or None)
