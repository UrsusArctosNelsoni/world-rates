import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from economy_dashboards import build_dashboards, latest_ten_year


class DashboardSnapshotTests(unittest.TestCase):
    def test_yield_uses_latest_dated_finite_ten_year_including_zero(self):
        rows = [
            {'date': '2025-12-30', 'yields': {'10': 4.5}},
            {'date': '2026-01-02', 'yields': {'2': 3}},
            {'date': '2025-12-31', 'yields': {'10.0': 0}},
            {'date': '2026-01-03', 'yields': {'10': float('nan')}},
            {'yields': {'10': 8}},
        ]
        point = latest_ten_year({'rows': rows, 'source': 'Central bank', 'available': False})
        self.assertEqual((point['date'], point['value']), ('2025-12-31', 0))
        self.assertFalse(point['available'])
        self.assertEqual(point['source'], 'Central bank')
        self.assertIsNone(latest_ten_year({'rows': []}))

    def test_snapshot_preserves_period_gaps_units_and_source_status(self):
        with TemporaryDirectory() as tmp:
            directory = Path(tmp)
            values = {'2019': 3, '2021': 2, '2023': 0, '2024': -5,
                      '2024-Q3': 2, '2024-Q4': 3, '2025-Q2': -1, '2025-Q3': 0}
            series = {'ca_gdp': {'group': 'Fragility indicators', 'feed': 'wdi',
                                 'unit': '% of GDP', 'values': values},
                      'goods': {'group': 'Balance of payments', 'values': {}}}
            (directory / 'index.json').write_text(json.dumps(
                {'checkedAt': '2026-01-01', 'countries': {'mexico': {'name': 'Mexico'}}}))
            (directory / 'mexico.json').write_text(json.dumps(
                {'series': series, 'feeds': {'wdi': {'status': 'down', 'cached': True}}}))
            build_dashboards(directory, directory / 'missing-yields.json')
            world = json.loads((directory / 'dashboard.json').read_text())
            country = world['countries']['mexico']
            self.assertEqual(country['series']['ca_gdp'], {p: values[p] for p in
                             ('2021', '2023', '2024', '2024-Q4', '2025-Q2', '2025-Q3')})
            self.assertIsNone(country['yield10'])
            self.assertEqual(country['feeds']['wdi'], {'status': 'down', 'cached': True})
            self.assertEqual(world['catalog']['ca_gdp']['unit'], '% of GDP')
            self.assertNotIn('values', world['catalog']['ca_gdp'])
            self.assertNotIn('goods', country['series'])
