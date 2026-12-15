"""Compact cross-country observations for the fragility heatmap and yield scatter."""
import json
import math

from economy_build import write_json


def latest_ten_year(market):
    dated = (row for row in market.get('rows', []) if row.get('date'))
    for row in sorted(dated, key=lambda r: r['date'], reverse=True):
        tenors = row.get('yields') or {}
        value = tenors.get('10', tenors.get('10.0'))
        if isinstance(value, (int, float)) and math.isfinite(value):
            return {'value': value, 'date': row['date'], 'source': market.get('source'),
                    'url': market.get('url'), 'frequency': market.get('frequency'),
                    'available': market.get('available', True)}
    return None


def build_dashboards(economy, yields, destination=None):
    index = json.loads((economy / 'index.json').read_text())
    markets = json.loads(yields.read_text()) if yields.exists() else {}
    catalog, countries = {}, {}
    for slug, entry in index['countries'].items():
        raw = json.loads((economy / (slug + '.json')).read_text())
        values, feeds, quarterly_feeds = {}, {}, {}
        for key, series in raw['series'].items():
            if series['group'] != 'Fragility indicators':
                continue
            entry_meta = catalog.setdefault(key, {k:v for k,v in series.items() if k not in ('values','quarterly')})
            if quarter_meta := series.get('quarterly'):
                entry_meta.setdefault('quarterlySources', {})[quarter_meta['feed']] = quarter_meta
                quarterly_feeds[key] = quarter_meta['feed']
            periods = sorted(series['values'])
            annual = [p for p in periods if len(p) == 4]
            quarterly = [p for p in periods if '-Q' in p]
            values[key] = {p:series['values'][p] for p in annual[-3:] + quarterly[-3:]}
            for feed in {series['feed'], series.get('quarterly',series)['feed']}:
                feeds[feed] = {k:raw['feeds'][feed][k] for k in ('status','cached')}
        countries[slug] = {'name':entry['name'], 'series':values, 'feeds':feeds, 'quarterlyFeeds':quarterly_feeds,
                           'yield10':latest_ten_year(markets.get(entry['name'], {}))}
    write_json(destination or economy/'dashboard.json',
               {'checkedAt':index['checkedAt'], 'catalog':catalog, 'countries':countries})
