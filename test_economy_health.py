from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from economy_health import BROAD_DOLLAR, build_country, market_field, yoy_from_levels
from health_sources import ilo_survey_rows, sakernas_layers
from macro_pressure import ECONOMIC_INPUTS, _economic_component
from health_monitor import FIELDS, composite, field, heat, policy_target, quarter_diagnostics


class HealthPilotTests(unittest.TestCase):
    def test_verified_history_continues_across_publishers_and_year_over_year_changes(self):
        recent = {f'2021-Q{q}': float(q) for q in range(1, 5)}
        older = {'2020-Q1': -3.0, **recent}
        spec = next(s for s in ECONOMIC_INPUTS if s[0] == 'growth_deceleration')
        for adjustment, expected in [(0.0000004, True), (0.1, False)]:
            new = dict(recent)
            new['2021-Q1'] += adjustment
            growth = field('growth', 'brazil', [('Archive', 'first', older), ('Release', 'second', new)])
            self.assertEqual(growth['group'], 'Output')
            derived = _economic_component(spec, growth, '2021-12')
            self.assertEqual(growth['sourceGroups'] == [0, 0], expected)
            self.assertEqual(bool(derived['rows']), expected)
            if expected:
                self.assertEqual(derived['rows'][0][0], '2021-Q1')
                self.assertEqual(derived['rows'][0][3], 1)
                self.assertEqual(derived['quotes']['2021-Q1']['referenceDate'], '2020-Q1')

    def test_ilo_labor_selects_one_verified_survey_and_handles_breaks(self):
        base = dict(ref_area='COL', source='BA:1', indicator='UNE_DEAP_SEX_AGE_RT', sex='SEX_T',
                    classif1='AGE_YTHADULT_YGE15', obs_status='', note_classif='', obs_value='5')
        rows = [dict(base, time='2010Q1'), dict(base, time='2012Q1', obs_status='B'),
                dict(base, time='2013Q1'), dict(base, time='2013Q2', obs_status='I'),
                dict(base, time='2013Q2', source='XX:1'), dict(base, time='2013Q3', sex='SEX_M'),
                dict(base, time='2013Q4', classif1='AGE_YTHADULT_Y15-24'),
                dict(base, time='2009Q1', source='BA:2')]
        self.assertEqual(ilo_survey_rows(rows, base['indicator'], {'COL'}),
                         {'COL': {'2012-Q1': 5, '2013-Q1': 5}})

    def test_sakernas_preserves_annual_baseline_and_published_survey_months(self):
        employment = field('employment', 'indonesia', sakernas_layers('employment'))
        by_period = {r[0]: r for r in employment['rows']}
        self.assertAlmostEqual(by_period['2026-08'][1], 70.33 * (1 - 4.75/100), places=3)
        self.assertIsNotNone(by_period['2026-08'][2])
        self.assertIn('2019', by_period)
        jobless = field('unemployment', 'indonesia', sakernas_layers('unemployment'))
        spec = next(s for s in ECONOMIC_INPUTS if s[0] == 'unemployment_rise')
        self.assertEqual(_economic_component(spec, jobless, '2026-09')['rows'][-1][:2], ['2026-08', -0.1])
        self.assertIsNone(composite([jobless], '2026-Q4'))

    def test_historical_targets_and_pre_target_gaps(self):
        self.assertEqual(policy_target('turkey', 2026), (5, 2))
        self.assertIsNone(policy_target('turkey', 2011))
        self.assertIsNone(heat('prices', 'mexico', '1994-12', 8, []))
        self.assertIsNone(heat('prices', 'united-states', '2008-11', 2, []))
        self.assertIsNone(policy_target('sweden', 2016))
        self.assertEqual(policy_target('sweden', 2026), (2, 0))
        self.assertEqual(policy_target('colombia', 2026), (3, 1))
        self.assertIsNone(policy_target('croatia', 2022))
        self.assertEqual(policy_target('croatia', 2023), (2, 0))
        self.assertIsNone(policy_target('greece', 2021))
        self.assertEqual(policy_target('greece', 2022), (2, 0))
        self.assertEqual(policy_target('brazil', 2008), (4.5, 2))
        self.assertEqual(policy_target('brazil', 2021), (3.75, 1.5))
        self.assertEqual(heat('prices', 'mexico', '2024-12', 0, []),
                         heat('prices', 'mexico', '2024-12', 6, []))

    def test_historical_target_centers_for_event_comparisons(self):
        values = {'2004-12': 7, '2019-12': 7, '2020-01': 7}
        layers = [('Source', 'url', values)]
        self.assertEqual(field('prices', 'brazil', layers)['targetCenters'], {'2019': 4.25, '2020': 4})
        self.assertEqual(field('prices', 'new-country', layers)['targetCenters'], {})

    def test_direction_and_fixed_reference(self):
        base = list(range(10))
        self.assertGreater(heat('growth','mexico','1995-Q1',-1,base),
                           heat('growth','mexico','2025-Q1',4,base))
        self.assertGreater(heat('unemployment','mexico','2024-12',8,base),
                           heat('unemployment','mexico','2024-12',3,base))
        self.assertIsNone(heat('growth','mexico','2025-Q1',4,[1, 2]))
        self.assertEqual(yoy_from_levels({'2000-Q1':100,'2001-Q2':90}), {})

    def test_source_precedence_and_frequency(self):
        first={'2008':5,'2020':7}
        second={'2020-Q3':2,'2020-Q4':3}
        f=field('government_debt','brazil',[('Annual','a',first),('Quarterly','q',second)])
        self.assertEqual([(r[0],r[3]) for r in f['rows']], [('2008',0),('2020-Q3',1),('2020-Q4',1)])

    def test_equal_group_weights_and_missing_releases(self):
        def make(group,period,h,core=True):
            return dict(group=group, core=core,rows=[[period,2,h,0]])
        fields=[make('Output','2025-Q2',20),make('Employment','2025-06',70),
                make('Employment','2025-06',30),make('Reference','2010',99,False)]
        self.assertEqual(composite(fields,'2025-Q2'),65)
        self.assertIsNone(composite(fields,'2025-Q3'))
        self.assertIsNone(composite(fields+[make('Public finances','2023',10)],'2025-Q2'))

    def test_quarter_drivers_and_domestic_subtotal(self):
        heats = dict(growth=30, employment=40, unemployment=60, prices=10, budget_balance=90,
                     government_debt=90, ca_gdp=50, niip_gdp=70, credit_gap=0)
        fields = [dict(key=k, group=FIELDS[k][1], core=True, rows=[['2024-Q2', 1, h, 0],
                                                                    ['2024-Q3', 1, 100, 0]])
                  for k, h in heats.items()]
        def read():
            return quarter_diagnostics(fields, '2024-Q2')
        result = read()
        self.assertEqual((result['score'], result['domesticScore']), (60, 70))
        self.assertEqual([(d['group'], d['pressurePoints']) for d in result['drivers']],
                         [('Public finances', 15), ('External financing', 10), ('Employment', 8.33)])
        inputs = quarter_diagnostics(fields, '2024-Q2', include_inputs=True)['inputs']
        self.assertEqual(inputs['employment']['weight'], 1/12)
        self.assertEqual(inputs['growth']['period'], '2024-Q2')
        self.assertAlmostEqual(sum(v['weight'] for v in inputs.values()), 1)
        self.assertAlmostEqual(100 - sum(v['pressurePoints'] for v in inputs.values()), result['score'])
        fields[-1]['rows'][0][0] = '2023-Q2'
        self.assertEqual(quarter_diagnostics(fields, '2024-Q2', include_inputs=True)['inputs']['credit_gap'],
                         {'weight': 1/6})
        self.assertEqual(read(), {'score': None, 'domesticScore': 70, 'drivers': []})
        fields[1]['rows'][0][2] = None
        self.assertIsNone(read()['domesticScore'])

    def test_market_inputs_measure_local_depreciation_and_broad_dollar_appreciation(self):
        values = {'2024-09': 20, '2025-09': 25, '2025-10': 26}
        fx = market_field('EXMXUS', {'EXMXUS': {'values': values}})
        self.assertEqual(len(fx['rows']), 1)
        self.assertAlmostEqual(fx['rows'][0][1], 20)
        dollar = market_field(BROAD_DOLLAR, {BROAD_DOLLAR: {'values': values}})
        self.assertEqual(dollar['rows'], [['2025-09', 25, None, 0]])
        conditions = market_field('NFCI', {'NFCI': {'values': {'2025-09': 1}}})
        self.assertEqual(conditions['rows'][0][:2], ['2025-09', 1])

    def test_empty_sources_keep_event_gaps(self):
        with TemporaryDirectory() as tmp:
            c=build_country('brazil',Path(tmp),{},date(2026,12,15))
        self.assertEqual(c['current'],'2026-Q3')
        self.assertIsNone(c['history'][c['current']]['score'])
        self.assertEqual(len(c['fields']),11)
        self.assertTrue(all(not f['rows'] for f in c['fields']))
