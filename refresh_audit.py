"""Compare country observations between published builds. Check times are never observations."""
import hashlib
import json
import re
from datetime import datetime, timezone
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import urlopen

from economy_build import write_json
from health_monitor import month_end

PRODUCTION = 'https://world-rates-nu.vercel.app/refresh-observations.json'


def read(path):
    return json.loads(path.read_text()) if path.is_file() else {}


def prior_snapshot(dist):
    local = read(dist/'refresh-observations.json')
    try:
        with urlopen(PRODUCTION, timeout=20) as response:
            live = json.load(response)
        if live.get('version') != 1 or not isinstance(live.get('countries'), dict):
            raise ValueError('Unrecognised refresh snapshot')
        return live, 'published'
    except (OSError, HTTPException, ValueError) as exc:
        if local.get('version') == 1:
            return local, 'local build'
        first = isinstance(exc, HTTPError) and exc.code == 404
        return {}, 'First check' if first else 'Previous build unavailable'


def end_date(period):
    return period if len(period) == 10 else month_end(period)


def record(values):
    if not values:
        return None
    dates = sorted(values, key=lambda p: (end_date(p), p))
    raw = json.dumps([(p, values[p]) for p in dates], separators=(',', ':'), sort_keys=True, allow_nan=False)
    return [dates[-1], len(dates), hashlib.sha256(raw.encode()).hexdigest()[:24]]


def change(old, new):
    if new == old:
        return None
    if not new:
        return 'Coverage lost'
    if not old:
        return 'New coverage'
    if end_date(new[0]) > end_date(old[0]):
        return 'New period'
    if end_date(new[0]) < end_date(old[0]) or new[1] < old[1]:
        return 'Reduced history'
    return 'Backfill' if new[1] > old[1] else 'Revised observations'


def country_series(dist, slug, entry, yields, policies, credit, fx):
    name = entry['name']
    series, checks = {}, set()

    def add(label, values):
        stamp = record(values)
        if stamp:
            series[label] = stamp

    economy = read(dist/'economy'/f'{slug}.json')
    for key, field in economy.get('series', {}).items():
        add('Economy · '+field['label'], field['values'])
    monitor = read(dist/'economy-health'/f'{slug}.json')
    for label, lens in [('Economist', monitor), ('Investor', monitor.get('pressure', {}))]:
        for field in lens.get('fields', []):
            add(label+' · '+field['label'], {r[0]: r[1] for r in field['rows']})
            if field['rows']:
                source = field['sources'][field['rows'][-1][3]][0] if field['sources'] else ''
                if 'cached' in (source or '').lower():
                    checks.add(label+' · '+field['label'])
    for label, feed in [('Bond yields', yields.get(name, {})), ('Policy rate', policies.get(name, {}))]:
        if feed and feed.get('available') is False:
            checks.add(label)
        rows = feed.get('rows', [])
        if label == 'Bond yields':
            add(label, {r['date']:r['yields'] for r in rows if r.get('yields')})
            add('10-year quarter closes', feed.get('quarterCloses', {}))
        else:
            add(label, {r[0]:r[1:] for r in rows})
    for rating in credit.get('ratings',{}).get(name, []):
        day = rating.get('date')
        if re.fullmatch(r'\d{4}-\d{2}-\d{2}', day or ''):
            add('Credit rating · '+rating['agency'], {day:[rating.get('grade'),rating.get('outlook')]})
    code = fx.get(slug, {}).get('code')
    if code:
        fx_data = read(dist/'fx'/f'{code}.json')
        add('Exchange rate', {r[0]:r[1] for r in fx_data.get('rows', [])})
    return series, sorted(checks)


def build_refresh_audit(dist):
    previous, origin = prior_snapshot(dist)
    checked = datetime.now(timezone.utc).isoformat(timespec='seconds')
    ledger = dict(version=1, checkedAt=checked, countries={})
    coverage = read(dist/'monitor-coverage.json')
    index = read(dist/'economy/index.json')
    yields, policies, credit = (read(dist/(k+'.json')) for k in ('yields','policy','credit'))
    fx = read(dist/'fx/index.json').get('countries', {})
    failures = [feed for feed, status in index.get('feeds', {}).items() if status.get('status') != 'ok']
    for filename in ('health-inputs','health-surveys'):
        failures.extend(k for k,v in read(dist/(filename+'.json')).items() if v.get('cached'))
    coverage['refresh'] = dict(checkedAt=checked, previousAt=previous.get('checkedAt'), baseline=origin,
                               sourceIssues=sorted(set(failures)))
    for slug, entry in coverage['countries'].items():
        series, issues = country_series(dist, slug, entry, yields, policies, credit, fx)
        ledger['countries'][slug] = series
        old = previous.get('countries', {}).get(slug)
        changes = []
        if old is not None:
            for label in sorted(old.keys() | series.keys()):
                before, after = old.get(label), series.get(label)
                status = change(before, after)
                if status:
                    changes.append([label, status, before[0] if before else None, after[0] if after else None])
        entry['refresh'] = dict(compared=old is not None, series=len(series), changes=changes, sourceIssues=issues)
    write_json(dist/'refresh-observations.json', ledger)
    write_json(dist/'monitor-coverage.json', coverage)
