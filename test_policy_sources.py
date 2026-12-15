import unittest
from datetime import date
import policy_daily
from policy_sources import apply_published_decisions, _parse_bis_rows, _series, policy_snapshot

class PolicySourcesTests(unittest.TestCase):
    def test_bounds_and_changes(self):
        result = _series([('2025-01-01',0,0.25),('2025-01-02',0.25,0.50),
                          ('2025-01-03',float('nan'),1),('2099-01-01',2,2),
                          ('2025-01-04',1,0)])
        self.assertEqual(result['rows'][-1],['2025-01-02',0.25,0.50])
        self.assertEqual(result['lastChange'],{'date':'2025-01-02','lowerBp':25,'upperBp':25})

    def test_israel_requires_daily_percent_observations(self):
        data = (b'SERIES_CODE,FREQ,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE\n'
                b'MNT_RIB_BOI_D,D,PT,0,2026-12-15,3.25\n'
                b'MNT_RIB_BOI_D,M,PT,0,2026-12-15,8.5\n'
                b'MNT_RIB_BOI_D,D,PT,0,2026-12-16,9.5\n')
        self.assertEqual(policy_daily.israel(data, date(2026, 12, 15)), [('2026-12-15', 3.25, 3.25)])

    def test_serbia_uses_decisions_only(self):
        page = (b'<table><th>2026</th><th>Key policy rate</th>'
                b'<th>10 November</th><td data-title="Key policy rate (p.a., in %)">6.00</td>'
                b'<th>10 December</th><td data-title="Key policy rate (p.a., in %)"></td></table>')
        self.assertEqual(policy_daily.serbia(page, date(2026, 12, 15)), [('2026-11-10', 6., 6.)])

    def test_saudi_published_change_and_newer_bis_precedence(self):
        record = dict(available=True, rows=[['2026-11-30', 4.5, 4.5]], nationalSource='SAMA', url='BIS')
        apply_published_decisions({'Saudi Arabia': record}, date(2026, 12, 15))
        self.assertEqual(record['rows'][-1], ['2026-12-09', 4.75, 4.75])
        self.assertEqual(record['lastChange']['upperBp'], 25)
        record['rows'].append(['2026-12-10', 4.75, 4.75])
        apply_published_decisions({'Saudi Arabia': record}, date(2026, 12, 15))
        self.assertEqual(len(record['rows']), 3)

    def test_shared_currency_preserves_accession_dates(self):
        data = iter([
            ['FREQ','REF_AREA','Reference area','SOURCE_REF','2025-12-31','2026-01-02','2026-01-03'],
            ['D','XM','Euro area','ECB','2','2','1.75'],
            ['M','XM','Euro area','ECB','9','9','9'],
            ['D','DE','Germany','Bundesbank','5','5','5'],
            ['D','JP','Japan','Bank of Japan','0','0.25','0.25'],
        ])
        result = _parse_bis_rows(data)
        self.assertEqual(result['Germany']['rows'],result['Euro area']['rows'])
        self.assertEqual(result['Bulgaria']['rows'][0][0],'2026-01-02')
        self.assertEqual(result['Japan']['lastChange']['upperBp'],25)

    def test_independent_outage_retains_good_snapshot(self):
        def fail(_):
            raise TimeoutError
        prior={'Canada':{'rows':[['2025-01-02',2.75,2.75]],'fetched':'previous'}}
        result=policy_snapshot(prior,fail)
        self.assertEqual(result['Canada']['rows'],prior['Canada']['rows'])
        self.assertFalse(result['Canada']['available'])
        self.assertEqual(result['Canada']['fetched'],'previous')

if __name__ == '__main__':
    unittest.main()
