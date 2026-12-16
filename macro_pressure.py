"""Quarter-end financing pressure from domestic market prices and private debt service."""
import calendar
import json
import math
from bisect import bisect_right
from datetime import date
from statistics import mean


def _quarter_end(quarter, lag=0):
    index = int(quarter[:4]) * 4 + int(quarter[-1]) - 1 - lag
    year, number = divmod(index, 4)
    month = 3 * (number + 1)
    return date(year, month, calendar.monthrange(year, month)[1])


def _country_feed(path, country):
    if not path.is_file():
        return {}
    return json.loads(path.read_text()).get(country, {})


def _asof(dates, target):
    i = bisect_right(dates, target) - 1
    if i >= 0 and (target - dates[i]).days <= 35:
        return dates[i]
    return None


def _field(key, label, group, threshold, rationale, sources):
    return dict(key=key, label=label, group=group, unit='pp', rule='higher', core=True,
                threshold=threshold, weight=1/3, rationale=rationale, normal=None,
                sources=sources, rows=[], quotes={})


def _add(series, quarter, value, source, quote):
    heat = round(100 * max(0, min(1, value / series['threshold'])))
    series['rows'].append([quarter, round(value, 3), heat, source])
    series['quotes'][quarter] = quote


def _changes(series, levels, quarters, lag):
    dates = sorted(levels)
    for quarter in quarters:
        end = _asof(dates, _quarter_end(quarter))
        ref = _asof(dates, _quarter_end(quarter, lag))
        if end and ref:
            _add(series, quarter, levels[end] - levels[ref], 0,
                 dict(date=end.isoformat(), level=levels[end], referenceDate=ref.isoformat(),
                      referenceLevel=levels[ref]))


def build_pressure(dist, country_name, fields, quarters, current):
    """Rows are [scoring quarter, value (pp), pressure, source index].

    quotes records the underlying observation date/level and, for a change, its
    actual reference date/level. The DSR date is the source observation quarter.
    History is retrospective by observation period, without release-vintage adjustment.
    """
    quarters = sorted(q for q in set(quarters) | {current} if q <= current)
    yields = _country_feed(dist/'yields.json', country_name)
    policy = _country_feed(dist/'policy.json', country_name)
    dsr = next((f for f in fields if f['key'] == 'dsr_gap'), {})

    y = _field('yield_change', '10-year government yield change · 3 months', 'Bond market', 1.5,
               'A rise in the local 10-year government yield raises the benchmark cost of new long-term financing. '
               'Growth expectations can also lift yields. A 1.5 pp quarterly increase scores 100.',
               [[yields.get('source'), yields.get('url')]] if yields else [])
    p = _field('policy_change', 'Policy rate change · 6 months', 'Monetary policy', 3.0,
               'A rising policy target tightens short-term financing. A 3 pp rise over two quarters scores 100. '
               'Target ranges use their midpoint.', [[policy.get('source'), policy.get('url')]] if policy else [])
    d = _field('dsr_gap', 'Private debt-service ratio gap', 'Debt service', 5.0,
               'Debt service above its domestic baseline puts pressure on borrower cash flows. '
               'A gap of 5 pp scores 100. The latest observation may lag one quarter.', dsr.get('sources', []))

    yield_levels = {date.fromisoformat(r['date']): value for r in yields.get('rows', [])
                    if isinstance(value := r['yields'].get('10'), (float, int)) and math.isfinite(value)}
    policy_levels = {date.fromisoformat(r[0]): mean(r[1:]) for r in [*policy.get('quarterEnds', []), *policy.get('rows', [])]
                     if len(r) == 3 and all(isinstance(x, (float, int)) and math.isfinite(x) for x in r[1:])}
    _changes(y, yield_levels, quarters, 1)
    _changes(p, policy_levels, quarters, 2)

    for row in dsr.get('rows', []):
        if '-Q' in row[0] and row[0] <= current and math.isfinite(row[1]):
            _add(d, row[0], row[1], row[3], dict(date=row[0], level=row[1]))

    series = [y, p, d]
    components = {f['key']: {r[0]: r[2] for r in f['rows']} for f in series}
    history = {}
    for quarter in quarters:
        prior_end = _quarter_end(quarter, 1)
        prior = f'{prior_end.year}-Q{prior_end.month // 3}'
        drivers = []
        for f in series:
            values = components[f['key']]
            source_quarter = prior if f is d and quarter not in values else quarter
            if source_quarter in values:
                heat = values[source_quarter]
                drivers.append(dict(group=f['group'], heat=heat,
                                    pressurePoints=round(heat*f['weight'], 2)))
        complete = len(drivers) == len(series)
        history[quarter] = dict(score=round(mean(v['heat'] for v in drivers)) if complete else None,
                                coverage=len(drivers), drivers=sorted(drivers, key=lambda v: -v['heat']) if complete else [])
    if country_name in ('Brazil', 'Mexico'):
        path = dist/'economy'/(country_name.lower()+'.json')
        external = _country_feed(path, 'series').get('short_debt_reserves_wdi', {})
        if external.get('values'):
            coverage = _field('short_debt_reserves', 'Short-term external debt / reserves',
                              'External liquidity', None,
                              'External debt due on an original-maturity basis relative to reserves. '
                              'A higher ratio means smaller reserve coverage. Annual context only.',
                              [[external.get('source'), external.get('sourceUrl')]])
            coverage.update(unit='%', core=False, weight=0)
            for year, value in sorted(external['values'].items()):
                q = year+'-Q4'
                if (len(year) == 4 and year.isdigit() and q <= current and
                        isinstance(value, (int, float)) and math.isfinite(value)):
                    coverage['rows'].append([year, round(value, 3), None, 0])
                    coverage['quotes'][year] = dict(date=year, level=value)
            series.append(coverage)
    return dict(fields=series, history=history)
