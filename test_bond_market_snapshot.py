import json
import unittest
from unittest.mock import patch

from bond_market_snapshot import fill_missing, number, quarter_closes, refresh


class BondMarketSnapshotTest(unittest.TestCase):
    def test_missing_and_zero_are_distinct(self):
        self.assertIsNone(number('n.a.'))
        self.assertEqual(number('0.00 %'), 0)
        self.assertEqual(number('-3.7 bp'), -3.7)
        with self.assertRaises(ValueError):
            number('see note')

    def test_benchmark_archive_uses_last_dated_close_and_checks_the_instrument(self):
        config = dict(FUNCTION='Bond', COUNTRY1={'URL_PAGE':'turkey'}, OBJ1={'DURATA':120}, OBJ={'UNIT':'%'})
        quotes = {'1': {'DATA_VAL':'2020-06-30', 'CLOSE_VAL':12.5},
                  '2': {'DATA_VAL':'2020-06-29', 'CLOSE_VAL':13},
                  '3': {'DATA_VAL':'2020-09-30', 'CLOSE_VAL':None}}
        page = 'var jsGlobalVars = ' + json.dumps(config) + ';'
        with patch('bond_market_snapshot.request', side_effect=[page, json.dumps({'success':True, 'result':{'quote':quotes}})]):
            self.assertEqual(quarter_closes('turkey'), {'2020-06-30':12.5})
        with patch('bond_market_snapshot.request', return_value=page), self.assertRaises(ValueError):
            quarter_closes('colombia')

    def test_curve_failure_preserves_only_that_countrys_dated_curve(self):
        curve = {'date': '2026-12-15'}
        old = {'asOf': '2026-12-15', 'markets': {'a': {'curve': curve}}}
        current = {'asOf': '2026-12-16', 'markets': {'a': {}, 'b': {}}}
        def load(slug):
            if slug == 'a':
                raise ValueError('feed unavailable')
            return {'date': '2026-12-16'}
        with patch('bond_market_snapshot.request', return_value='{}'), \
                patch('bond_market_snapshot.overview', return_value=current), \
                patch('bond_market_snapshot.fetch_curve', side_effect=load):
            markets = refresh(old)['markets']
        self.assertEqual(markets['a']['curve'], dict(curve, cached=True))
        self.assertEqual(markets['b']['curve']['date'], '2026-12-16')
        self.assertTrue(markets['b']['curve']['checkedAt'])

    def test_yields_retain_term_dates_and_do_not_replace_national_history(self):
        curve = {'terms': [{'date':'2026-12-15','months':4,'value':0},
                           {'date':'2026-12-16','months':24,'value':4.855}]}
        snapshot = {'asOf':'2026-12-16', 'markets':{'mauritius':{'name':'Mauritius','curve':curve,'policy':5}}}
        snapshot['checkedAt'] = '2026-12-17T06:05:00+00:00'
        curve['checkedAt'] = '2026-12-17T06:05:35+00:00'
        yields, rates, credit = {}, {}, {'ratings':{}}
        fill_missing(snapshot, yields, rates, credit)
        self.assertEqual(yields['Mauritius']['fetched'], curve['checkedAt'])
        self.assertEqual(rates['Mauritius']['fetched'], snapshot['checkedAt'])
        out = yields['Mauritius']['rows']
        self.assertEqual([r['date'] for r in out], ['2026-12-15','2026-12-16'])
        self.assertEqual(out[-1]['yields'], {'2':4.855})
        self.assertEqual(rates['Mauritius']['rows'], [['2026-12-16',5,5]])
        national = {'source':'national','rows': out[:1]}
        yields['Mauritius'] = national
        fill_missing(snapshot, yields, rates, credit)
        self.assertIs(yields['Mauritius'], national)
