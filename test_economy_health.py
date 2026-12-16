from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest

from economy_health import (PILOTS, SEED, build_country, quarter_values, read, score_quarter,
                            target, yoy_from_levels)


class HealthPilotTests(unittest.TestCase):
    def test_monthly_labor_requires_all_three_months(self):
        survey = {'values': {'2025-01': 3, '2025-02': 4, '2025-03': 5, '2025-04': 2}}
        self.assertEqual(quarter_values(survey), {'2025-Q1': 4})
        self.assertEqual(yoy_from_levels({'2024-01': 100, '2025-02': 200}), {})

    def test_contraction_labor_deterioration_and_inflation_overshoot(self):
        series = {f'2024-Q{i}': 2 for i in range(1, 5)}
        series['2025-Q1'] = -4
        metrics = {'growth': {'values': series}}
        jobs = [{'2024-Q1': 4, '2025-Q1': 7}, {'2024-Q1': 60, '2025-Q1': 58}]
        row = score_quarter('united-states', '2025-Q1', metrics, jobs, {'2025-Q1': 8})
        self.assertEqual(row['components'], [0, 0, 10])
        self.assertEqual(row['score'], 3)
        jobs[1].pop('2025-Q1')
        self.assertIsNone(score_quarter('united-states', '2025-Q1', metrics, jobs, {})['score'])

    def test_targets_and_symmetric_distance(self):
        self.assertEqual(target('brazil', 2021), (3.75, 1.5))
        self.assertEqual(target('brazil', 2025), (3, 1.5))
        def price(v):
            return score_quarter('mexico', '2025-Q1', {'growth': {'values': {}}},
                                 [{}, {}], {'2025-Q1': v})['components'][2]
        self.assertGreater(price(3), price(4))
        self.assertEqual(price(0), price(6))

    def test_overdue_gdp_keeps_history_and_withholds_current_score(self):
        with TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist/'quarterly-macro').mkdir()
            (dist/'quarterly-macro/mexico.json').write_text(json.dumps({
                'gdp': {'quarterly': {'values': {'2024-Q4': [0, 1]}}}}))
            for slug in PILOTS:
                c = build_country(slug, dist, read(SEED), date(2026, 12, 15))
                self.assertEqual(c['current'], '2026-Q3')
                self.assertIsNone(c['history'][c['current']]['score'])
                if slug == 'mexico':
                    self.assertIn('2024-Q4', c['history'])
