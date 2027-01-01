"""Official policy rates from the BIS, with Federal Reserve and Bank of Canada targets."""
import csv
import io
import json
import logging
import math
import os
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.request import Request, urlopen
from http.client import HTTPException

from fred_observations import BASE as FRED, numbers, table_pairs
import policy_daily

BIS_BULK = 'https://data.bis.org/static/bulk/WS_CBPOL_csv_col.zip'
BIS_RIGHTS = 'https://data.bis.org/help/legal'
US_TARGET = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFEDTARL,DFEDTARU'
CA_TARGET = 'https://www.bankofcanada.ca/valet/observations/V39079/json?recent=730'
# Only dates within a market's membership may appear under its shared rate.
EURO_JOINED = {
    'Austria':'1999','Belgium':'1999','Finland':'1999','France':'1999',
    'Germany':'1999','Ireland':'1999','Italy':'1999','Luxembourg':'1999',
    'Netherlands':'1999','Portugal':'1999','Spain':'1999','Greece':'2001',
    'Slovenia':'2007','Cyprus':'2008','Malta':'2008','Slovakia':'2009',
    'Estonia':'2011','Latvia':'2014','Lithuania':'2015','Croatia':'2023',
    'Bulgaria':'2026',
}
DISPLAY_NAMES = {'Korea':'South Korea','Türkiye':'Turkey','Hong Kong SAR':'Hong Kong',
                 'Czechia':'Czech Republic'}
SOURCE_ERRORS = (OSError, HTTPException, ValueError, KeyError, IndexError, csv.Error, zipfile.BadZipFile)

def _download(url):
    request = url
    if url.startswith('https://www.bkam.ma/') or url == policy_daily.SA_REPO:
        request = Request(url, headers={'User-Agent':'World Rates economic dashboard', 'Accept':'text/html' if url == policy_daily.SA_REPO else '*/*'})
    elif url == policy_daily.CO_SDMX:
        request = Request(url, headers={'Accept':'application/vnd.sdmx.genericdata+xml;version=2.1',
                                        'User-Agent':'World Rates economic dashboard'})
    with urlopen(request, timeout=45) as response:
        return response.read()

def _series(observations, **metadata):
    """Keep the last two years, plus a last-change summary from all inputs."""
    valid = {day: (lo, hi) for day,lo,hi in observations
             if day <= date.today().isoformat() and math.isfinite(lo) and math.isfinite(hi) and lo <= hi}
    ordered = [[day, *valid[day]] for day in sorted(valid)]
    if not ordered:
        return None
    latest = date.fromisoformat(ordered[-1][0])
    change = None
    for current, previous in zip(reversed(ordered[1:]), reversed(ordered[:-1])):
        if current[1:] != previous[1:]:
            change = {'date':current[0], 'lowerBp':round((current[1]-previous[1])*100,4),
                      'upperBp':round((current[2]-previous[2])*100,4)}
            break
    cutoff = (latest-timedelta(days=730)).isoformat()
    # Preserve quarter-end quotes for the financing monitor beyond the daily display window.
    quarter_ends = {}
    for row in ordered:
        day = row[0]
        if day >= cutoff:
            break
        quarter_ends[(day[:4], (int(day[5:7])-1)//3)] = row
    return dict(metadata, rows=[r for r in ordered if r[0]>=cutoff], quarterEnds=list(quarter_ends.values()), available=True,
                fetched=datetime.now(timezone.utc).isoformat(), lastChange=change,
                stale=(date.today()-latest).days>14)

def parse_bis(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        with archive.open('WS_CBPOL_csv_col.csv') as entry:
            return _parse_bis_rows(csv.reader(io.TextIOWrapper(entry,encoding='utf-8-sig')))

def _parse_bis_rows(reader):
    header = next(reader)
    cols = {name:header.index(name) for name in ('FREQ','REF_AREA','Reference area','SOURCE_REF')}
    dated = [(i,day) for i,day in enumerate(header) if len(day)==10 and day[4:5]=='-' and day[7:8]=='-']
    result = {}
    for rec in reader:
        if rec[cols['FREQ']] != 'D':
            continue
        name = rec[cols['Reference area']]
        name = DISPLAY_NAMES.get(name,name)
        if name in EURO_JOINED:
            continue  # Retired national rates. Use the shared series below.
        code = rec[cols['REF_AREA']]
        values = []
        for i,day in dated:
            try:
                value = float(rec[i])
            except (ValueError, IndexError):
                continue
            values.append((day,value,value))
        series = _series(values, source='Bank for International Settlements',
                         nationalSource=rec[cols['SOURCE_REF']], authority=name,
                         url='https://data.bis.org/topics/CBPOL/BIS%2CWS_CBPOL%2C1.0/D.'+code,
                         rights=BIS_RIGHTS, kind='policy rate')
        if series:
            if code == 'AR' and series['rows'][-1][0] <= '2025-07-10':
                series['discontinued'] = True
            result[name]=series
    euro = result.get('Euro area')
    if euro:
        for name, year in EURO_JOINED.items():
            first_date = year+'-01-01'
            rows = [r for r in euro['rows'] if r[0]>=first_date]
            if rows:
                change=euro['lastChange']
                result[name]=dict(euro, rows=rows, quarterEnds=[r for r in euro.get('quarterEnds', []) if r[0]>=first_date],
                                  lastChange=change if change and change['date']>=first_date else None)
    if not result:
        raise ValueError('No daily policy series in BIS download')
    return result

def _direct(country, download):
    if country == 'Canada':
        observations = json.loads(download(CA_TARGET))['observations']
        values = [(r['d'],float(r['V39079']['v']),float(r['V39079']['v']))
                  for r in observations if r.get('V39079',{}).get('v') not in ('', '.', None)]
        return _series(values,url=CA_TARGET,source='Bank of Canada',nationalSource='Bank of Canada',
                       authority=country,kind='overnight target',rights='https://www.bankofcanada.ca/terms/')
    url = US_TARGET
    try:
        records = csv.DictReader(io.StringIO(download(US_TARGET).decode('utf-8-sig')))
        values = [(r['observation_date'],float(r['DFEDTARL']),float(r['DFEDTARU']))
                  for r in records if all(r[k] not in ('','.','NA',None) for k in ('DFEDTARL','DFEDTARU'))]
        if not values:
            raise ValueError('Empty Fed target range')
    except SOURCE_ERRORS:
        def bound(code):
            raw = download(FRED + 'data/' + code + '.txt').decode('utf-8-sig')
            return numbers(table_pairs(raw, code, 'Daily'))
        lower, upper = bound('DFEDTARL'), bound('DFEDTARU')
        if lower.keys() != upper.keys() or any(lower[d] > upper[d] for d in lower):
            raise ValueError('Mismatched Fed target bounds')
        values = [(d, lower[d], upper[d]) for d in lower]
        url = FRED + 'series/DFEDTARU'
    return _series(values,url=url,source='Federal Reserve via FRED',nationalSource='Federal Reserve',
                   authority=country,kind='target range',rights='https://fred.stlouisfed.org/series/DFEDTARU')

# Dated official decisions that postdate the BIS daily release. Never extend a
# rate to the build date. A newer or same-day BIS observation takes precedence.
DECISIONS = {
    'North Macedonia': ('2026-12-22', 4.25, 4.25,
                        'https://mia.mk/story/народна-банка-одржана-редовна-седница-на-извршниот-одбор-за-монетарната-политикаmNg'),
    'Saudi Arabia': ('2026-12-09', 4.50, 4.75, 'https://sama.gov.sa/en-US/MediaCenter/News/Pages/news-1180.aspx'),
    'India': ('2026-12-04', 5.50, 6.00, 'https://www.rbi.org.in/scripts/FS_PressRelease.aspx?prid=64116'),
    'South Korea': ('2026-11-26', 3.00, 3.25, 'https://www.bok.or.kr/eng/bbs/E0000627/view.do?menuNo=400022&nttId=11067085'),
    'Morocco': ('2026-12-15', 2.25, 2.25, 'https://www.bkam.ma/en/content/download/855615/9217597/EN_CdP_ConseilBAM_Dec2026.pdf'),
}

def apply_published_decisions(series, today=None):
    today = today or date.today()
    for country, (day, before, after, release) in DECISIONS.items():
        entry = series.get(country)
        if not entry or not entry.get('available') or not entry.get('rows'):
            continue
        previous = entry['rows'][-1]
        if day <= previous[0] or day > today.isoformat() or previous[1:] != [before, before]:
            continue
        entry['rows'].append([day, after, after])
        if before != after:
            bp = round((after - before) * 100, 4)
            entry['lastChange'] = dict(date=day, lowerBp=bp, upperBp=bp)
        entry['historySourceUrl'] = entry['url']
        entry['url'] = release
        entry['source'] = entry['nationalSource']
        entry['notice'] = 'Latest observation from the dated central bank decision. Earlier observations from BIS.'
        if country == 'North Macedonia':
            entry['source'] = entry['nationalSource'] + ' via MIA'
        entry['stale'] = (today - date.fromisoformat(day)).days > 14

NATIONAL = {
    'Australia': ('Reserve Bank of Australia', policy_daily.AU_CASH, policy_daily.australia_cash),
    'Hong Kong': ('Hong Kong Monetary Authority', policy_daily.HK_BASE, policy_daily.hong_kong_base),
    'Thailand': ('Bank of Thailand', policy_daily.TH_RATES, policy_daily.thailand_decisions),
    'Norway': ('Norges Bank', policy_daily.NO_POLICY, policy_daily.norway_policy),
    'Saudi Arabia': ('Saudi Central Bank', policy_daily.SA_REPO, policy_daily.saudi_repo),
    'South Korea': ('Bank of Korea', policy_daily.KR_ECOS, policy_daily.korea),
    'India': ('Reserve Bank of India', policy_daily.IN_URL, policy_daily.india),
    'Turkey': ('Central Bank of the Republic of Türkiye', policy_daily.TR_URL, policy_daily.turkey),
    'Israel': ('Bank of Israel', policy_daily.IL_URL, policy_daily.israel),
    'Serbia': ('National Bank of Serbia', policy_daily.RS_URL, policy_daily.serbia),
    'Colombia': ('Banco de la República', policy_daily.CO_URL, policy_daily.colombia),
    'Morocco': ('Bank Al-Maghrib', policy_daily.MA_URL, policy_daily.morocco),
}


def previous_policy(path):
    """Retain the most recent published national observations across clean builds."""
    saved = json.loads(path.read_text()) if path.is_file() else {}
    try:
        with urlopen('https://world-rates-nu.vercel.app/policy.json', timeout=12) as response:
            published = json.load(response)
        for country in NATIONAL:
            entry = published.get(country, {})
            rows = entry.get('rows') or []
            local = saved.get(country, {}).get('rows') or []
            if entry.get('nationalSource') and rows and (not local or rows[-1][0] > local[-1][0]):
                saved[country] = entry
    except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError, IndexError) as error:
        logging.warning('Previous published policy observations unavailable: %s', error)
    return saved


def national_observations(country, download, today):
    _, url, parse = NATIONAL[country]
    if country == 'South Korea':
        return policy_daily.korea_daily(download, today, os.environ['BOK_ECOS_API_KEY'])
    if country == 'India':
        try:
            return policy_daily.IN_CURRENT, policy_daily.india_current(download(policy_daily.IN_CURRENT), today)
        except SOURCE_ERRORS:
            return policy_daily.india_weekly(download, today)
    if country == 'Thailand':
        return policy_daily.thailand_workbook(download, today)
    if country == 'Colombia':
        try:
            return policy_daily.CO_SDMX, policy_daily.colombia_sdmx(download(policy_daily.CO_SDMX), today)
        except SOURCE_ERRORS:
            return url, parse(download(url), today)
    if country == 'Morocco':
        try:
            return url, parse(download(url), today)
        except SOURCE_ERRORS:
            alternate = 'https://www.bkam.ma/'
            return alternate, parse(download(alternate), today)
    if country != 'Serbia':
        return url, parse(download(url), today)
    # The landing page can switch to next year's meeting calendar in December.
    for candidate in (f'{url}{today.year}/', url, f'{url}{today.year-1}/'):
        try:
            return candidate, parse(download(candidate), today)
        except SOURCE_ERRORS as exc:
            last_error = exc
    raise ValueError('No published Serbian policy decision found') from last_error


def extend_policy(history, observations, country, source_url=None):
    """Append only newer national observations. Keep BIS history and verified change dates."""
    name, url, _ = NATIONAL[country]
    base = (history or {}).get('rows', [])
    cutoff = base[-1][0] if base else ''
    if history and history.get('available') and observations[-1][0] <= cutoff:
        return history
    if observations[-1][0] < cutoff:
        return history
    new_rows = [row for row in observations if row[0] > cutoff]
    # Revalidate the last cached row when the national source supplies the same date.
    if not new_rows:
        base = base[:-1]
        new_rows = [observations[-1]]
    result = _series([*(history or {}).get('quarterEnds', []), *base, *new_rows], source=name, nationalSource=name,
                     url=source_url or url, authority=country, kind='policy rate')
    change = result['lastChange']
    if change and change['date'] == new_rows[0][0] and base:
        gap = date.fromisoformat(change['date']) - date.fromisoformat(base[-1][0])
        if gap.days > 1:
            result['lastChange'] = None  # Two separated quotes do not date a decision.
    if not change and history and base and list(new_rows[-1][1:]) == list(base[-1][1:]):
        result['lastChange'] = history.get('lastChange')
    if base:
        result['historySourceUrl'] = history.get('historySourceUrl', history.get('url'))
    result['notice'] = 'Latest dated observation from the national central bank.'
    return result


def verify_target(entry, target, source, checked_at=None):
    """Verify the current target without inserting a fabricated daily observation."""
    if not entry or not entry.get('available') or not entry.get('rows'):
        raise ValueError('No published policy history to compare')
    row = entry['rows'][-1]
    if row[1:] != [target, target]:
        raise ValueError('The published current target differs from the latest dated policy observation')
    return dict(entry, currentTargetVerifiedAt=checked_at or datetime.now(timezone.utc).isoformat(),
                currentTargetSource=source)


def policy_snapshot(previous=None, download=_download, checks=None):
    """Refresh series independently; retain explicitly marked prior data during outages."""
    result = {name:dict(entry,available=False) for name,entry in (previous or {}).items()}
    checks = {} if checks is None else checks
    checks.update({name: False for name in ('BIS policy rates', 'United States direct', 'Canada direct')})
    with ThreadPoolExecutor(5) as pool:
        bulk = pool.submit(lambda:parse_bis(download(BIS_BULK)))
        direct = {country:pool.submit(_direct,country,download) for country in ('United States','Canada')}
        national = {country:pool.submit(national_observations, country, download, date.today()) for country in NATIONAL
                    if country != 'South Korea' or os.environ.get('BOK_ECOS_API_KEY')}
        current_sources = {'Hungary': (policy_daily.HU_TARGET, policy_daily.hungary_current_target),
                           'South Korea': (policy_daily.KR_URL, policy_daily.korea_current_target),
                           'Serbia': (policy_daily.RS_TARGET, policy_daily.serbia_current_target)}
        def current_target(url, parse):
            return parse(download(url))
        targets = {country:pool.submit(current_target, *spec) for country, spec in current_sources.items()}
        try:
            result.update(bulk.result())
            checks["BIS policy rates"] = True
        except SOURCE_ERRORS as error:
            logging.warning('BIS policy feed unavailable: %s', error)
        for country, future in direct.items():
            try:
                series = future.result()
            except SOURCE_ERRORS as error:
                logging.warning('%s policy feed unavailable: %s',country,error)
                continue
            if series:
                result[country]=series
                checks[country+" direct"] = True
        apply_published_decisions(result)
        for country, future in national.items():
            try:
                url, observations = future.result()
                history = result.get(country)
                cached = (previous or {}).get(country, {})
                latest = max(observations[-1][0], ((history or {}).get('rows') or [['']])[-1][0])
                if cached.get('rows') and cached['rows'][-1][0] > latest:
                    raise ValueError('National and BIS feeds end before the saved observation')
                # A single current quote can arrive ahead of the BIS bulk release.
                # Carry forward national observations collected on previous builds in that gap.
                if history and history.get('rows') and cached.get('nationalSource') == NATIONAL[country][0]:
                    end = history['rows'][-1][0]
                    tail = [row for row in cached.get('rows', []) if end < row[0] < observations[0][0]]
                    if tail:
                        history = dict(history, rows=history['rows'] + tail)
                result[country] = extend_policy(history, observations, country, url)
                if country == 'Saudi Arabia':
                    # SAMA publishes dated decisions as well as confirming the standing target.
                    entry = result[country]
                    official = _series(observations)
                    if official['lastChange'] and entry['rows'][-1][0] == official['lastChange']['date']:
                        entry['lastChange'] = official['lastChange']
                    result[country] = verify_target(entry, observations[-1][1], url)
                checks[country+" direct"] = True
            except SOURCE_ERRORS as error:
                checks[country+" direct"] = False
                cached = (previous or {}).get(country, {})
                recent = result.get(country, {}).get('rows', [])
                if cached.get('rows') and (not recent or cached['rows'][-1][0] > recent[-1][0]):
                    result[country] = dict(cached, available=False)
                if country == 'Saudi Arabia' and country in result:
                    result[country].pop('currentTargetVerifiedAt', None)
                    result[country].pop('currentTargetSource', None)
                logging.warning('%s national policy source unavailable: %s', country, error)
        # Do not reuse a previously cached verification after a failed official check.
        for country, future in targets.items():
            entry = result.get(country, {})
            entry.pop('currentTargetVerifiedAt', None)
            entry.pop('currentTargetSource', None)
            if entry.get('rows'):
                entry['stale'] = (date.today() - date.fromisoformat(entry['rows'][-1][0])).days > 14
            try:
                result[country] = verify_target(entry, future.result(), current_sources[country][0])
                checks[country+' current target'] = True
            except SOURCE_ERRORS as error:
                checks[country+' current target'] = False
                logging.warning('%s target verification unavailable: %s', country, error)
    return result
