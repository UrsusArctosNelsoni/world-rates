import unittest
from datetime import date
from policy_sources import _parse_bis_rows, _series, policy_snapshot

class PolicySourcesTests(unittest.TestCase):
    def test_bounds_and_changes(self):
        result = _series([('2025-01-01',0,0.25),('2025-01-02',0.25,0.50),
                          ('2025-01-03',float('nan'),1),('2099-01-01',2,2),
                          ('2025-01-04',1,0)])
        self.assertEqual(result['rows'][-1],['2025-01-02',0.25,0.50])
        self.assertEqual(result['lastChange'],{'date':'2025-01-02','lowerBp':25,'upperBp':25})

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
