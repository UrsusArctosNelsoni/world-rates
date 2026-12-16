"""Country-relative economic pressure readings, calculated from dated observations."""
import math
from bisect import bisect_left, bisect_right
from statistics import mean, median
from policy_sources import EURO_JOINED

# Each group has a fixed weight. Supplementary readings do not change a country's weights.
FIELDS = {
    'growth': ('Real GDP growth', 'Output', '% YoY', 'lower', True,
               'Slower real output growth raises activity pressure. A contraction receives at least 70 heat points.'),
    'unemployment': ('Unemployment rate', 'Employment', '%', 'higher', True,
                     'A larger share of the labor force looking for work indicates a weaker jobs market.'),
    'employment': ('Employment-to-population ratio', 'Employment', '%', 'lower', True,
                   'Fewer people in work relative to the working-age population signals labor-market weakness. Demographics and survey definitions also influence this ratio.'),
    'prices': ('Headline inflation', 'Prices', '% YoY', 'target', True,
               'Inflation above or below the monetary authority’s target reduces price stability. The tolerance band moderates the penalty near the target.'),
    'budget_balance': ('Government budget balance', 'Public finances', '% GDP', 'lower', True,
                       'A larger deficit increases financing needs. Recession support can also widen a deficit temporarily.'),
    'government_debt': ('Gross government debt', 'Public finances', '% GDP', 'higher', True,
                        'A higher debt burden can reduce fiscal room. Maturity, currency and borrowing costs also matter.'),
    'ca_gdp': ('Current account balance', 'External financing', '% GDP', 'lower', True,
               'A larger external deficit increases reliance on foreign financing. Productive investment can also generate a deficit.'),
    'niip_gdp': ('Net international investment position', 'External financing', '% GDP', 'lower', True,
                 'A more negative position means larger net claims by foreign investors. Exchange rates and asset valuations affect the reading.'),
    'reserves_gdp': ('International reserves', 'External financing', '% GDP', 'lower', False,
                     'Reserves can cushion external shocks. Reserve needs vary by exchange-rate regime, especially for reserve-currency issuers.'),
    'credit_gap': ('Credit-to-GDP gap', 'Private credit', 'pp', 'credit', True,
                   'Credit expanding above its domestic trend can signal a leverage buildup. A negative gap can also follow deleveraging.'),
    'dsr_gap': ('Debt-service ratio gap', 'Private credit', 'pp', 'service', False,
                'Debt service above its domestic baseline leaves borrowers with less income for spending.'),
}


def month_end(p):
    if len(p) == 4:
        return p + '-12'
    if '-Q' in p:
        return f'{p[:4]}-{3*int(p[-1]):02d}'
    return p


def age_months(p, through):
    a, b = month_end(p), month_end(through)
    return 12*(int(b[:4])-int(a[:4])) + int(b[5:])-int(a[5:])


# Country HICP is compared with the common area objective only during membership.
EURO_MEMBERS = {name.lower(): int(year) for name, year in EURO_JOINED.items()} | {'euro-area': 1999}
TARGET_RULES = {
    'turkey': (2012, 5, 2, 'https://www.tcmb.gov.tr/wps/wcm/connect/c2ac62b6-3112-4f33-a6ad-3817defff0be/December28.pdf?MOD=AJPERES'),
    'colombia': (2010, 3, 1, 'https://www.banrep.gov.co/es/node/29426'),
    'iceland': (2004, 2.5, 0, 'https://www.cb.is/monetary-policy/inflation-target/'),
    'romania': (2013, 2.5, 1, 'https://www.bnr.ro/files/d/Noutati/Prezentari%20si%20interviuri/EN/EN/2016/E20160510Guv.pdf'),
    'poland': (2004, 2.5, 1, 'https://nbp.pl/wp-content/uploads/2022/10/en_zal2004a.pdf'),
    'chile': (2020, 3, 0, 'https://www.bcentral.cl/documents/33528/2233873/Recuadro_actualizacion_marco_politica_monetaria.pdf/158e99bd-e005-2c63-edea-2bc870196d95'),
    'czech-republic': (2010, 2, 1, 'https://www.cnb.cz/en/monetary-policy/inflation-target/index.html'),
    'hungary': (2016, 3, 1, 'https://www.mnb.hu/en/monetary-policy/the-monetary-council/press-releases/2015/press-release-by-the-monetary-council-on-the-review-of-the-inflation-target-1'),
    'israel': (2003, 2, 1, 'https://www.boi.org.il/media/2r1mnk4t/revisiting-the-inflation-target.pdf'),
    'new-zealand': (2003, 2, 1, 'https://www.rbnz.govt.nz/monetary-policy/about-monetary-policy/history-of-the-remit-and-policy-targets-agreement-'),
    'indonesia': (2024, 2.5, 1, 'https://www.bi.go.id/en/statistik/indikator/target-inflasi.aspx'),
    'japan': (2013, 2, 0, 'https://www.boj.or.jp/en/mopo/outline/target.htm'),
    'south-korea': (2019, 2, 0, 'https://www.bok.or.kr/eng/main/contents.do?menuNo=400015'),
    # First full calendar year after the September 2017 adoption of CPIF.
    'sweden': (2018, 2, 0, 'https://www.riksbank.se/en-gb/press-and-published/notices-and-press-releases/press-releases/2017/cpif-target-variable-for-monetary-policy/'),
    'norway': (2019, 2, 0, 'https://www.norges-bank.no/aktuelt/nyheter/Pressemeldinger/2018/2018-03-15-pressemelding/'),
    'canada': (1996, 2, 1, 'https://www.bankofcanada.ca/rates/indicators/key-variables/inflation-control-target/'),
    'united-kingdom': (2004, 2, 0, 'https://www.bankofengland.co.uk/letter/2003/chancellor-letter-101203'),
    'australia': (1997, 2.5, .5, 'https://www.rba.gov.au/education/resources/explainers/australias-inflation-target.html'),
}
ECB_TARGET = 'https://www.ecb.europa.eu/press/pr/date/2021/html/ecb.pr210708~dc78cc4b0d.en.html'


def policy_target(slug, year):
    if slug == 'chile' and 2007 <= year < 2020:
        return 3, 1
    if slug == 'indonesia':
        centers = (5,9.5,9,5.5,6,8,6,5,4.5,5,5,4.5,4.5,4.5,4,4,4,3.5,3.5,3,3,3,3,2.5,2.5,2.5)
        return (centers[year-2001], .5 if year == 2002 else 1) if 2001 <= year <= 2026 else None
    if slug in TARGET_RULES:
        start, center, band, _ = TARGET_RULES[slug]
        return (center, band) if year >= start else None
    if slug in EURO_MEMBERS:
        # Use full calendar years under the July 2021 strategy.
        return (2, 0) if year >= max(2022, EURO_MEMBERS[slug]) else None
    if slug == 'united-states':
        return (2, 0) if year >= 2012 else None
    if slug == 'mexico':
        return (3, 1) if year >= 2003 else None
    if slug != 'brazil' or year < 2005:
        return None
    if year <= 2018:
        return 4.5, (2.5 if year == 2005 else 2 if year <= 2016 else 1.5)
    return {2019: 4.25, 2020: 4, 2021: 3.75, 2022: 3.5, 2023: 3.25}.get(year, 3), 1.5


def heat(key, slug, period, value, baseline):
    rule = FIELDS[key][3]
    if rule == 'target':
        target = policy_target(slug, int(period[:4]))
        if target is None:
            return None
        center, band = target
        gap = abs(value-center)
        return round(min(100, 5*min(gap, band)+15*max(0, gap-band)))
    if rule in ('credit', 'service'):
        # Pilot scales in percentage points, not probabilities of a crisis.
        return round(max(0, min(100, value*(10 if rule == 'credit' else 20))))
    if len(baseline) < 8:
        return None
    rank = 50*(bisect_left(baseline, value)+bisect_right(baseline, value))/len(baseline)
    result = rank if rule == 'higher' else 100-rank
    return round(max(70, result) if key == 'growth' and value < 0 else result)


def field(key, slug, layers):
    label, group, unit, rule, core, rationale = FIELDS[key]
    readings = {}
    sources = []
    source_groups = []
    histories = []
    for name, url, values in layers:
        if not values:
            continue
        # Compare observations within this field before treating a change of provider
        # as a continuation. Dataset landing pages can describe many different series.
        continuity = len(sources)
        for index, older in enumerate(histories):
            if url and url == sources[index][1] and url.startswith('https://fred.stlouisfed.org/series/'):
                continuity = source_groups[index]
                break
            overlap = values.keys() & older.keys()
            if (len(overlap) >= 4 and len({older[p] for p in overlap}) >= 2
                    and all(isinstance(values[p], (float, int)) and isinstance(older[p], (float, int))
                            and abs(values[p] - older[p]) <= 0.000001 for p in overlap)):
                continuity = source_groups[index]
                break
        histories.append(values)
        source_groups.append(continuity)
        sources.append([name, url])
        for p, v in values.items():
            if isinstance(v, (float, int)) and math.isfinite(v):
                readings[p] = (v, len(sources)-1)
    # Prefer quarterly observations where the annual and Q4 reference ends coincide.
    quarters = [month_end(p) for p in readings if len(p) > 4]
    periods = sorted((p for p in readings if len(p) != 4 or not quarters
                      or not min(quarters) <= month_end(p) <= max(quarters)),
                     key=month_end)
    yearly = {p[:4]: readings[p][0] for p in periods if '2004' <= p[:4] <= '2019'}
    base = sorted(yearly.values())
    rows = [[p, round(readings[p][0], 3), heat(key, slug, p, readings[p][0], base), readings[p][1]]
            for p in periods]
    result = dict(key=key, label=label, group=group, unit=unit, rule=rule, core=core, rationale=rationale,
                  normal=round(median(base), 3) if base else None, sources=sources, sourceGroups=source_groups, rows=rows)
    if rule == 'target':
        result['targetCenters'] = {year: target[0] for year in sorted({p[:4] for p in periods})
                                   if (target := policy_target(slug, int(year))) is not None}
    return result


def quarter_diagnostics(fields, q, *, include_inputs=False):
    """Summarize the quarter using the same eligible observations in each view."""
    groups = {}
    eligible = set()
    inputs = {}
    for f in fields:
        if not f['core']:
            continue
        row = next((r for r in reversed(f['rows']) if month_end(r[0]) <= month_end(q)), None)
        group = f['group']
        values = groups.setdefault(group, [])
        reading = None
        if row is not None and row[2] is not None:
            # Annual structural readings have a longer release lag than quarterly indicators.
            structural = group in ('Private credit', 'External financing', 'Public finances')
            limit = (15 if len(row[0]) == 4 else 4) if structural else 2
            if age_months(row[0], q) <= limit:
                reading = row[2]
                eligible.add(f.get('key'))
        values.append(reading)
        if include_inputs:
            inputs[f['key']] = (dict(period=row[0], value=row[1], heat=reading)
                                if reading is not None else {})

    heat_by_group = {group: mean(values) for group, values in groups.items() if None not in values}
    domestic = None
    if {'growth', 'employment', 'unemployment', 'prices'} <= eligible:
        domestic = round(100 - mean(heat_by_group[g] for g in ('Output', 'Employment', 'Prices')))

    score = None
    drivers = []
    if groups and len(heat_by_group) == len(groups):
        score = round(100 - mean(heat_by_group.values()))
        strongest = sorted(heat_by_group, key=heat_by_group.get, reverse=True)[:3]
        drivers = [dict(group=g, heat=heat_by_group[g], pressurePoints=round(heat_by_group[g]/len(groups), 2))
                   for g in strongest]
    result = dict(score=score, domesticScore=domestic, drivers=drivers)
    if include_inputs:
        for f in fields:
            if f['core']:
                entry = inputs[f['key']]
                weight = 1 / (len(groups) * len(groups[f['group']]))
                entry['weight'] = weight
                if 'heat' in entry:
                    entry['pressurePoints'] = entry['heat'] * weight
        result['inputs'] = inputs
    return result


def composite(fields, q):
    return quarter_diagnostics(fields, q)['score']
