from datetime import date, timedelta
from unittest import TestCase
from unittest.mock import patch

import sovereign_curves
from refresh import refresh_market
from sovereign_curves import bono_yield


class NationalCurveTests(TestCase):
    def test_bono_dirty_price_between_coupon_dates(self):
        # Two remaining cashflows, with 42 days elapsed in the coupon period.
        coupon = 8 * 182 / 360
        discount = 1 / (1 + .0925 * 182 / 360)
        price = coupon * discount**(140/182) + (100 + coupon) * discount**(322/182)
        self.assertAlmostEqual(bono_yield(322, price, 8), 9.25, places=5)
        self.assertEqual(bono_yield(182, 100, 0), 0)
        self.assertIsNone(bono_yield(0, price, 8))

    def test_curve_failure_keeps_dated_snapshot(self):
        src = sovereign_curves.SOURCES['Mexico'][0]
        seed = {'source':src,'fetched':'old','rows':[{'date':'2025-01-01','yields':{'10':8}}]}
        with patch.dict(sovereign_curves.LOADERS, {'Mexico': lambda _: (_ for _ in ()).throw(TimeoutError())}):
            result = refresh_market('Mexico', None, seed)
        self.assertFalse(result['available'])
        self.assertEqual(result['fetched'], 'old')
        self.assertEqual(result['rows'], seed['rows'])

    def test_live_curve_replaces_backup_and_preserves_same_source_history(self):
        today = date.today()
        old = {'date':(today - timedelta(days=30)).isoformat(),'yields':{'10':8}}
        cached = {'source':sovereign_curves.SOURCES['Mexico'][0], 'rows':[old]}
        with patch.dict(sovereign_curves.LOADERS, {'Mexico':lambda _: [(today, {1:0,10:7})]}):
            result = refresh_market('Mexico', cached)
        self.assertTrue(result['available'])
        self.assertEqual(result['rows'][0], old)
        self.assertEqual(result['rows'][-1]['yields'][1], 0)
