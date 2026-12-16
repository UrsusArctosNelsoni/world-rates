import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from macro_pressure import build_pressure
from sovereign_curves import SOURCES


def raw(key, readings):
    return dict(key=key, rows=[[p, value, None, src] for p, value, src in readings],
                unit='%', sources=[['Agency', 'url'], ['Another source', 'url2']])


class GlobalMacroPressureTests(unittest.TestCase):
    def test_quarterly_market_observations_and_lagged_debt_service(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            yields = [('2025-12-31', 4), ('2026-03-30', 4.75), ('2026-04-01', 12)]
            (dist/'yields.json').write_text(json.dumps({'Test': {
                'rows': [dict(date=k, yields={'10': v}) for k, v in yields]}}))
            policy = [['2025-09-30', 5, 5.5], ['2026-03-30', 6.5, 7]]
            (dist/'policy.json').write_text(json.dumps({'Test': {'quarterEnds': policy[:1], 'rows': policy[1:]}}))
            dsr = raw('dsr_gap', [('2025-Q4', 2.5, 0), ('2026-Q3', 20, 0)])
            out = build_pressure(dist, 'Test', [dsr], ['2026-Q1','2026-Q3'], '2026-Q2')
            y, p, d = out['fields'][:3]
            h = out['history']
            self.assertIn('local_stress', h['2026-Q1']['inputs'])
            self.assertNotIn('NFCI', h['2026-Q1']['inputs'])
            self.assertEqual(set(h), {'2026-Q1','2026-Q2'})
            self.assertEqual((h['2026-Q1']['score'],h['2026-Q1']['coverage']), (None,3))
            self.assertEqual(h['2026-Q1']['inputs']['dsr_gap']['period'], '2025-Q4')
            self.assertEqual(h['2026-Q2']['coverage'], 0)
            self.assertEqual(y['rows'], [['2026-Q1', .75, 50, 0]])
            self.assertEqual(p['quotes']['2026-Q1']['referenceLevel'], 5.25)
            self.assertEqual(list(d['quotes']), ['2025-Q4'])

    def test_archived_benchmark_backfills_gaps_and_prefers_live_revisions(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            source, url, _ = SOURCES['Brazil']
            feed = {'source': source, 'url': url, 'rows': [
                {'date': '2020-06-30', 'yields': {'10': 8.0}}]}
            def series():
                (dist/'yields.json').write_text(json.dumps({'Brazil': feed}))
                return build_pressure(dist, 'Brazil', [], ['2020-Q2'], '2020-Q2')['fields'][0]
            y = series()
            self.assertEqual(y['quotes']['2020-Q2']['level'], 8.0)
            self.assertEqual(y['quotes']['2020-Q2']['referenceDate'], '2020-03-31')
            self.assertEqual(y['rows'][0][3], 1)
            feed['source'] = 'Different benchmark'
            self.assertFalse(series()['rows'])

    def test_complete_six_channel_score_and_missingness(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            # Every input equals its adverse cap, except the falling 10y yield.
            (dist/'yields.json').write_text(json.dumps({'Mexico': {'rows': [
                {'date':'2025-12-31','yields':{'10':7}}, {'date':'2026-03-31','yields':{'10':6}}]}}))
            (dist/'policy.json').write_text(json.dumps({'Mexico': {'rows': [
                ['2025-09-30',4,4], ['2026-03-31',7,7]]}}))
            series = [
                raw('growth',[('2025-Q1',6,0),('2026-Q1',1,0)]),
                raw('unemployment',[('2025-03',3,0),('2026-03',5,0)]),
                raw('niip_gdp',[('2025-Q1',-15,0),('2026-Q1',-25,0)]),
                raw('government_debt',[('2025-Q1',25,0),('2026-Q1',35,0)]),
                raw('budget_balance',[('2025',-10,0)]), raw('ca_gdp',[('2026-Q1',-6,0)]),
                raw('dsr_gap',[('2025-Q4',10,0)]), raw('credit_gap',[('2025-Q4',10,0)])]
            markets = [raw('EXMXUS',[('2026-03',20,0)]), raw('TWEXBGSMTH',[('2026-03',15,0)])]
            def run():
                return build_pressure(dist,'Mexico',series,['2026-Q1'],'2026-Q1',markets)
            out = run()
            self.assertEqual((out['version'],out['indicatorCount']), (2,12))
            h = out['history']['2026-Q1']
            self.assertEqual((h['score'],h['coverage'],len(h['drivers'])),(92,12,6))
            self.assertEqual(h['inputs']['fiscal_deficit']['value'],10)
            self.assertEqual(h['drivers'][-1]['pressurePoints'],8.33)
            self.assertEqual(h['inputs']['growth_deceleration']['value'],5)
            series[0]['rows'][0][3] = 1  # Changed GDP source at the comparison boundary.
            h = run()['history']['2026-Q1']
            self.assertEqual((h['coverage'],h['score'],h['inputs']['growth_deceleration']), (11,None,None))
            series[4]['rows'][0][0] = '2023'
            self.assertEqual(run()['history']['2026-Q1']['coverage'],10)

    def test_context_uses_actual_annual_date_and_is_unweighted(self):
        with TemporaryDirectory() as temp:
            dist = Path(temp)
            (dist/'economy').mkdir()
            (dist/'economy'/'mexico.json').write_text(json.dumps({'series': {
                'short_debt_reserves_wdi': {'values': {'2024':23.8, '2025':25.5}}}}))
            result = build_pressure(dist,'Mexico',[],['2025-Q3'],'2025-Q3')
            context = result['fields'][-1]
            self.assertFalse(context['core'])
            self.assertEqual(context['quotes'], {'2024': {'level':23.8,'date':'2024'}})
            self.assertEqual(result['history']['2025-Q3']['coverage'],0)
