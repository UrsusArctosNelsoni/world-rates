import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from macro_pressure import build_pressure


class FinancingPressureTests(unittest.TestCase):
    def test_quarterly_observations_and_missing_inputs(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            yields = [('2025-12-31', 4), ('2026-03-30', 4.75), ('2026-04-01', 12)]
            (dist/'yields.json').write_text(json.dumps({'Test': {
                'rows': [dict(date=k, yields={'10': v}) for k, v in yields]}}))
            policy = [['2025-09-30', 5, 5.5], ['2026-03-30', 6.5, 7]]
            (dist/'policy.json').write_text(json.dumps({'Test': {'quarterEnds': policy[:1], 'rows': policy[1:]}}))
            dsr = dict(key='dsr_gap', sources=[['BIS', 'source']],
                       rows=[['2025-Q4', 2.5, 50, 0], ['2026-Q3', 20, 100, 0]])
            out = build_pressure(dist, 'Test', [dsr], ['2026-Q1','2026-Q3'], '2026-Q2')
            y, p, d = out['fields']
            h = out['history']
            self.assertEqual(set(h), {'2026-Q1','2026-Q2'})
            self.assertEqual((h['2026-Q1']['score'],h['2026-Q1']['coverage']), (50,3))
            self.assertEqual([v['pressurePoints'] for v in h['2026-Q1']['drivers']], [16.67]*3)
            self.assertEqual(h['2026-Q2'], {'coverage': 0, 'score': None, 'drivers': []})
            self.assertEqual(y['rows'], [['2026-Q1', .75, 50, 0]])
            self.assertEqual(p['quotes']['2026-Q1']['referenceLevel'], 5.25)
            self.assertEqual(list(d['quotes']), ['2025-Q4'])

    def test_clamped_extremes_no_missing_reweighting(self):
        with TemporaryDirectory() as temp:
            dsr = dict(key='dsr_gap', rows=[['2023-Q1', -10, 0, 0], ['2023-Q2', 15, 100, 0]])
            result = build_pressure(Path(temp), 'Test', [dsr], ['2023-Q1'], '2023-Q2')
            self.assertEqual([r[2] for r in result['fields'][2]['rows']], [0,100])
            self.assertEqual(result['history']['2023-Q1'], {'coverage': 1, 'score': None, 'drivers': []})

    def test_context_uses_actual_annual_date_and_is_unweighted(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            (dist/'economy').mkdir()
            (dist/'economy'/'mexico.json').write_text(json.dumps({'series': {
                'short_debt_reserves_wdi': {'values': {'2024': 23.8, '2025': 25.5}}}}))
            result = build_pressure(dist, 'Mexico', [], ['2025-Q3'], '2025-Q3')
            context = result['fields'][-1]
            self.assertFalse(context['core'])
            self.assertEqual(context['quotes'], {'2024': {'level': 23.8, 'date': '2024'}})
            self.assertEqual(result['history']['2025-Q3'], {'score': None, 'coverage': 0, 'drivers': []})
