import unittest
from datetime import date
from unittest.mock import patch
from oecd_yields import observations, parse, table_observations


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


    def test_fred_table_recovery_and_validation(self):
        today = date.today()
        start = date(today.year - 5, 1, 1)
        period = f'{today.year - 1}-12-01'
        for market, series in [('Chile', 'IRLTLT01CLM156N'), ('New Zealand', 'IRLTLT01NZM156N')]:
            html = f"""<table aria-label="metadata - benchmark">
                <tr><th>Series ID</th><td>{series}</td></tr>
                <tr><th>Frequency</th><td>Monthly</td></tr>
                <tr><th>Units</th><td>Percent</td></tr>
                <tr><th>Date Range</th><td>2000-01-01 to {period}</td></tr></table>
                <table id="data-table-observations"><tr><th>DATE</th><th>VALUE</th></tr>
                <tr><th>2000-01-01</th><td>9</td></tr>
                <tr><th>{period}</th><td>5.01</td></tr></table>"""
            with self.subTest(market=market), patch('oecd_yields.download', side_effect=[TimeoutError(), html]):
                self.assertEqual(observations(market), [{'date': f'{today.year-1}-12-31', 'yields': {10: 5.01}}])
            with self.assertRaises(ValueError):
                table_observations(html, 'WRONG', today, start)
            with self.assertRaises(ValueError):
                table_observations(html.replace(' to ' + period, ' to 2099-01-01'), series, today, start)
