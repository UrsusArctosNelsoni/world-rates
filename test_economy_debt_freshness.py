import io
import json
import zipfile
import unittest
from unittest.mock import patch

from economy_wdi import ids_ratios, debt_observations, ids_api_ratios
from economy_risks import qpsd_values


class DebtFreshnessTests(unittest.TestCase):
    def test_qpsd_fallback_keeps_indicator_and_quarter(self):
        code = 'DP.DOD.DECT.CR.GG.Z1'
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr(f'API_{code}_DS20_en.csv', 'Data Source,Quarterly Public Sector Debt\n'
                             'Country Name,Country Code,Indicator Name,Indicator Code,2025Q4,2026Q1,2026\n'
                             f'Mexico,MEX,Debt,{code},,43.5,95\nMexico,MEX,Other,WRONG,,8,99\n')
        with patch('economy_risks.read_feed', side_effect=[OSError('unavailable'), output.getvalue()]):
            self.assertEqual(qpsd_values(code, {'MEX'}), {('MEX', '2026-Q1'):43.5})

    def test_ids_api_requires_same_country_year_and_world_counterpart(self):
        def row(code, value, year='YR2025', area='WLD'):
            dims = {'Country':'MEX', 'Counterpart-Area':area, 'Time':year, 'Series':code}
            return {'variable':[{'concept':k, 'id':v} for k,v in dims.items()], 'value':value}
        def page(i, records):
            return io.BytesIO(json.dumps({'page':i, 'pages':2, 'source':{'id':'6','data':records}}).encode())
        pages = [page(1, [row('DT.DOD.DSTC.CD', 2),row('FI.RES.TOTL.CD', 10, 'YR2024')]),
                 page(2, [row('DT.DOD.DSTC.CD', 99, area='USA'), row('FI.RES.TOTL.CD', 8)])]
        with patch('economy_wdi.urlopen', side_effect=pages):
            self.assertEqual(ids_api_ratios({'MEX'}, 2026), {'MEX':{'2025':25}})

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
