from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from economy_health import build_country, yoy_from_levels
from health_monitor import composite, field, heat, policy_target


class HealthPilotTests(unittest.TestCase):
    def test_historical_targets_and_pre_target_gaps(self):
        self.assertIsNone(heat('prices', 'mexico', '1994-12', 8, []))
        self.assertIsNone(heat('prices', 'united-states', '2008-11', 2, []))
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

    def test_empty_sources_keep_event_gaps(self):
        with TemporaryDirectory() as tmp:
            c=build_country('brazil',Path(tmp),{},date(2026,12,15))
        self.assertEqual(c['current'],'2026-Q3')
        self.assertIsNone(c['history'][c['current']]['score'])
        self.assertEqual(len(c['fields']),11)
        self.assertTrue(all(not f['rows'] for f in c['fields']))
