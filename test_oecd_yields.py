import unittest
from datetime import date
from oecd_yields import parse


class MonthlyBenchmarks(unittest.TestCase):
    def test_end_of_month_missing_negative_and_incomplete(self):
        raw='observation_date,K\n2024-01-01,.\n2024-02-01,-0.3\n2024-03-01,1.3'
        self.assertEqual(parse(raw, 'K', date(2024,3,10)), [
            {'date':'2024-02-29', 'yields':{10:-0.3}}])

    def test_malformed_row_and_wrong_series(self):
        with self.assertRaises(ValueError):
            parse('observation_date,K\n2020-01-03,1.0', 'K')
        with self.assertRaises(ValueError):
            parse('observation_date,X\n2020-01-01,1.0', 'K')
