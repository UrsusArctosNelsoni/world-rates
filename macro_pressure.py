"""Retrospective quarterly global macro pressure. All twelve components have a fixed weight."""
import calendar
import csv
import json
import math
from bisect import bisect_right
from datetime import date
from pathlib import Path
from statistics import mean

from sovereign_curves import SOURCES as CURVE_SOURCES
from brazil_curve import ARCHIVE as BRAZIL_ARCHIVE

from health_monitor import age_months, month_end


WEIGHT = 1 / 12
# key, input, label, channel, value at 100, reported unit, input sign, 1Y change, interpretation
ECONOMIC_INPUTS = (
    ('dsr_gap', 'dsr_gap', 'Private debt-service ratio gap', 'Private leverage', 5, 'pp', 1, False,
     'Debt service above the domestic baseline reduces borrowers’ cash available for other spending.'),
    ('credit_gap', 'credit_gap', 'Credit-to-GDP gap', 'Private leverage', 10, 'pp', 1, False,
     'Credit above its domestic trend indicates accumulated leverage. Negative gaps can also occur during deleveraging.'),
    ('fiscal_deficit', 'budget_balance', 'Government deficit / GDP', 'Sovereign financing', 10, '% GDP', -1, False,
     'The deficit is the negative of the budget balance. A larger deficit generally requires more financing.'),
    ('debt_accumulation', 'government_debt', 'Increase in government debt / GDP · 1 year', 'Sovereign financing', 10, 'pp', 1, True,
     'A rising public debt ratio can constrain fiscal flexibility. Inflation, valuations and the GDP denominator matter.'),
    ('external_deficit', 'ca_gdp', 'Current account deficit / GDP', 'External financing', 6, '% GDP', -1, False,
     'A current account deficit requires net external financing. The quality of that financing matters.'),
    ('external_position_loss', 'niip_gdp', 'Decline in net investment position / GDP · 1 year', 'External financing', 10, 'pp', -1, True,
     'A deteriorating external balance sheet increases financing exposure. Asset revaluations can drive changes.'),
    ('growth_deceleration', 'growth', 'Deceleration in real GDP growth · 1 year', 'Cyclical cash flow', 5, 'pp', -1, True,
     'Prior-year growth minus current year-over-year growth measures the fading growth impulse, including base effects.'),
    ('unemployment_rise', 'unemployment', 'Increase in unemployment · 1 year', 'Cyclical cash flow', 2, 'pp', 1, True,
     'A rising unemployment rate signals weakening household cash flows. Survey participation can also shift.'),
)
LOCAL_MARKET = {'United States': 'NFCI', 'Mexico': 'EXMXUS', 'Brazil': 'EXBZUS'}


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


def _field(key, label, group, cap, unit, rationale, sources, quote_unit=None):
    calibration = f' Pilot scale: zero or below scores 0; +{cap:g} {unit} or more scores 100.' if cap else ''
    return dict(key=key, label=label, group=group, unit=unit, rule='higher', core=bool(cap),
                threshold=cap, weight=WEIGHT if cap else 0, summary=rationale, rationale=rationale+calibration,
                normal=None, sources=sources, quoteUnit=quote_unit or unit, rows=[], quotes={})


def _add(series, period, value, source, quote=None):
    heat = round(100 * max(0, min(1, value / series['threshold'])))
    series['rows'].append([period, round(value, 3), heat, source])
    if quote:
        series['quotes'][period] = quote


def _archived_yields(country, feed, series, live, archive):
    """Merge dated observations only when the nominal benchmark definition matches."""
    if feed.get('source') == 'World Government Bonds' and feed.get('quarterCloses') and feed.get('historyUrl'):
        closes = {date.fromisoformat(day): value for day, value in feed['quarterCloses'].items()
                  if isinstance(value, (float, int)) and math.isfinite(value)}
        series['sources'].append([feed['source'] + ' · dated benchmark closes', feed['historyUrl']])
        series['sourceGroups'] = [0, 0]
        return {day: value for day, value in closes.items() if day not in live}
    if country not in ('Brazil', 'Mexico') or feed.get('source') != CURVE_SOURCES[country][0]:
        return {}
    with archive.open(newline='') as stream:
        older = {date.fromisoformat(row['date']): float(row['yield_10y'])
                 for row in csv.DictReader(stream) if row['country'] == country}
    for day in live:
        older.pop(day, None)
    if older:
        url = BRAZIL_ARCHIVE if country == 'Brazil' else CURVE_SOURCES[country][1]
        series['sources'].append([feed['source'] + ' · historical archive', url])
        series['sourceGroups'] = [0, 0]
    return older


def _changes(series, levels, quarters, lag, archived=()):
    dates = sorted(levels)
    for quarter in quarters:
        end = _asof(dates, _quarter_end(quarter))
        ref = _asof(dates, _quarter_end(quarter, lag))
        if end and ref:
            _add(series, quarter, levels[end] - levels[ref], int(end in archived or ref in archived),
                 dict(date=end.isoformat(), level=levels[end], referenceDate=ref.isoformat(),
                      referenceLevel=levels[ref]))


def _benchmark_history(series, benchmark, quarters, current):
    if not benchmark or any(r[0] == current for r in series['rows']):
        return
    # Compare two observations from the same published series. A daily spot quote
    # cannot be spliced into a monthly-average series at either end of the change.
    levels = {date.fromisoformat(day): value for day,value in benchmark['values'].items()
              if isinstance(value, (int,float)) and math.isfinite(value)}
    label = benchmark['source']+(' · cached' if not benchmark['available'] else '')
    alternative = dict(rows=[], quotes={}, threshold=series['threshold'])
    _changes(alternative, levels, quarters, 1)
    if any(r[0] == current for r in alternative['rows']):
        series.update(alternative, sources=[[label, benchmark['url']]], sourceGroups=[0])


def _economic_component(spec, raw, cutoff):
    key, _, label, group, cap, unit, direction, delta, note = spec
    result = _field(key, label, group, cap, unit, note, raw.get('sources', []), raw.get('unit'))
    groups = raw.get('sourceGroups', list(range(len(result['sources']))))
    result['sourceGroups'] = groups
    observations = {r[0]: r for r in raw.get('rows', []) if math.isfinite(r[1]) and month_end(r[0]) <= cutoff}
    for period, row in sorted(observations.items(), key=lambda pair: month_end(pair[0])):
        value = row[1]
        quote = dict(date=period, level=value)
        if delta:
            prior = observations.get(str(int(period[:4])-1)+period[4:])
            if not prior or (prior[3] != row[3] and groups[prior[3]] != groups[row[3]]):
                continue
            value -= prior[1]
            quote.update(referenceDate=prior[0], referenceLevel=prior[1])
        _add(result, period, direction * value, row[3], quote)
    return result


def _market_component(key, raw, cutoff):
    if key == 'NFCI':
        label, unit, cap = 'Chicago Fed financial conditions', 'index points', 2
        note = 'Positive NFCI readings indicate tighter-than-average US financial conditions. Uses the last weekly reading in each month.'
    elif key == 'TWEXBGSMTH':
        label, unit, cap = 'Broad US dollar appreciation · 1 year', '% YoY', 15
        note = 'A stronger US dollar can tighten global dollar funding. The linkage to domestic conditions varies by country.'
    else:
        label, unit, cap = 'Currency depreciation against USD · 1 year', '% YoY', 20
        note = 'Loss of local currency value against the dollar raises the local cost of unhedged USD obligations. Uses monthly exchange-rate observations.'
    result = _field(key, label, 'Cross-market stress', cap, unit, note, raw.get('sources', []))
    for period, value, _, index in raw.get('rows', []):
        if month_end(period) <= cutoff and math.isfinite(value):
            _add(result, period, value, index)
    return result


def _history(series, quarters):
    # A component's display history remains on its actual observation periods.
    indices = {f['key']: [month_end(r[0]) for r in f['rows']] for f in series}
    history = {}
    for q in quarters:
        inputs = {}
        groups = {}
        for f in series:
            key = f['key']
            inputs[key] = None
            i = bisect_right(indices[key], month_end(q))-1
            if i < 0:
                continue
            period, value, heat, src = f['rows'][i]
            if len(period) == 4:
                max_age = 2 if f['group'] == 'Cyclical cash flow' else 15
            elif f['group'] in ('Private leverage', 'Sovereign financing', 'External financing'):
                max_age = 3
            else:
                max_age = 2  # The same quarter, including monthly observations within it.
            if age_months(period, q) > max_age:
                continue
            inputs[key] = dict(period=period, value=value, heat=heat, sourceIndex=src,
                               pressurePoints=round(heat * WEIGHT, 2))
            groups.setdefault(f['group'], []).append(heat)
        coverage = sum(x is not None for x in inputs.values())
        complete = coverage == len(series)
        drivers = [dict(group=name, heat=mean(heats), pressurePoints=round(sum(heats)*WEIGHT, 2))
                   for name, heats in groups.items()] if complete else []
        history[q] = dict(score=round(mean(x['heat'] for x in inputs.values())) if complete else None,
                          coverage=coverage, inputs=inputs, drivers=sorted(drivers, key=lambda v: -v['heat']))
    return history


def build_pressure(dist, country_name, fields, quarters, current, market_fields=(), *, feeds=None, euro_since=None, context_series=None):
    """Rows are [native period, adverse-oriented value, pressure, source index].

    Fiscal/stock data may lag the scoring quarter; history.inputs gives their actual
    periods. Quotes expose the native underlying level and date for transformed readings.
    Period dates are retrospective and do not represent point-in-time release vintages.
    """
    quarters = sorted(q for q in set(quarters) | {current} if q <= current)
    cutoff = month_end(current)
    yields = feeds[0].get(country_name, {}) if feeds else _country_feed(dist/'yields.json', country_name)
    policy = feeds[1].get(country_name, {}) if feeds else _country_feed(dist/'policy.json', country_name)
    if euro_since and feeds and not policy.get('rows'):
        policy = feeds[1].get('Euro area', {})
    y = _field('yield_change', '10-year government yield change · 3 months', 'Rates and funding', 1.5, 'pp',
               'A rise in the domestic 10-year government yield raises benchmark refinancing costs. Growth expectations can also lift yields.',
               [[yields.get('source'), yields.get('url')]] if yields else [], '%')
    p = _field('policy_change', 'Policy rate change · 6 months', 'Rates and funding', 3, 'pp',
               'A rising policy rate tightens short-term financing. Target ranges use the midpoint.',
               [[policy.get('source'), policy.get('url')]] if policy else [], '%')
    yield_levels = {date.fromisoformat(r['date']): value for r in yields.get('rows', [])
                    if isinstance(value := r['yields'].get('10'), (float, int)) and math.isfinite(value)}
    policy_levels = {date.fromisoformat(r[0]): mean(r[1:]) for r in [*policy.get('quarterEnds', []), *policy.get('rows', [])]
                     if len(r) == 3 and all(isinstance(x, (float, int)) and math.isfinite(x) for x in r[1:])}
    if euro_since:
        policy_levels = {d:v for d,v in policy_levels.items() if d.year >= euro_since}
    archive = Path(__file__).resolve().parent / 'data' / 'macro-quarter-yields.csv'
    older = _archived_yields(country_name, yields, y, yield_levels, archive)
    _changes(y, older | yield_levels, quarters, 1, older)
    _benchmark_history(y, yields.get('monthlyBenchmark'), quarters, current)
    _changes(p, policy_levels, quarters, 2)
    raw = {f['key']: f for f in [*fields, *market_fields] if f}
    series = [y, p]
    for spec in ECONOMIC_INPUTS:
        series.append(_economic_component(spec, raw.get(spec[1], {}), cutoff))
    local = LOCAL_MARKET.get(country_name, 'local_fx')
    if local in raw or country_name in LOCAL_MARKET:
        series.append(_market_component(local, raw.get(local, {}), cutoff))
    else:
        placeholder = _field('local_stress', 'Local financial stress', 'Cross-market stress', None,
                             '—', 'No comparable local currency or domestic stress observation is available.', [])
        placeholder.update(core=True, weight=WEIGHT)
        series.append(placeholder)
    series.append(_market_component('TWEXBGSMTH', raw.get('TWEXBGSMTH', {}), cutoff))
    history = _history(series, quarters)
    if context_series is None:
        path = dist/'economy'/(country_name.lower()+'.json')
        context_series = _country_feed(path, 'series')
    external = context_series.get('short_debt_reserves_wdi', {})
    if external.get('values'):
        context = _field('short_debt_reserves', 'Short-term external debt / reserves', 'External liquidity',
                         None, '%', 'Higher short-term external debt relative to reserves indicates smaller reserve coverage. Unweighted annual context.',
                         [[external.get('source'), external.get('sourceUrl')]])
        for year, value in sorted(external['values'].items()):
            if len(year) == 4 and year.isdigit() and month_end(year) <= cutoff and isinstance(value, (int, float)) and math.isfinite(value):
                context['rows'].append([year, round(value, 3), None, 0])
                context['quotes'][year] = dict(date=year, level=value)
        series.append(context)
    return dict(version=2, indicatorCount=12, fields=series, history=history)
