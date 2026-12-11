import io
import unittest
from unittest.mock import patch

from economy_wdi import ids_ratios, debt_observations


class DebtFreshnessTests(unittest.TestCase):
    def test_matching_countries_periods_and_counterpart(self):
        raw = """Country Code,Counterpart-Area Code,Series Code,2023,2024,2025,2026
MEX   ,WLD,DT.DOD.DSTC.CD,,0,25,12
MEX   ,WLD,FI.RES.TOTL.CD,15,20,100,100
MEX   ,USA,DT.DOD.DSTC.CD,50,50,50,50
ARG,WLD,DT.DOD.DSTC.CD,80,80,80,80
"""
        self.assertEqual(ids_ratios(io.StringIO(raw), {'MEX', 'ARG'}, 2026),
                         {'MEX': {'2024': 0, '2025': 25}})

    @patch('economy_wdi.urlopen', side_effect=OSError('offline'))
    @patch('economy_wdi._fetch', return_value={'MEX': {'2024': 26.36}})
    def test_failed_ids_preserves_wdi_and_reports_failure(self, *_):
        values, error = debt_observations({'MEX'})
        self.assertEqual(values, {'MEX': {'2024': 26.36}})
        self.assertIn('IDS: offline', error)
