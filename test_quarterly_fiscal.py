import io
import unittest
from datetime import date
from unittest.mock import patch

from economy_build import record_coverage
from quarterly_fiscal import bea, imf_budget, oecd_budget, verified_balances
from quarterly_macro import cpi_records


class LatestObservationsTests(unittest.TestCase):
    def test_bea_requires_both_values_in_the_same_quarter(self):
        rows = [
            {'observation_date': '2026-07-01', 'AD01RC1Q027SBEA': '-7', 'GDP': '100'},
            {'observation_date': '2026-10-01', 'AD01RC1Q027SBEA': '.', 'GDP': '105'},
        ]
        with patch('quarterly_fiscal.csv_rows', return_value=rows):
            self.assertEqual(bea({'USA'}, '2025'), {'USA': {'2026-Q3': -7}})

    def test_imf_requires_general_government_and_matched_nominal_gdp(self):
        base = dict(COUNTRY='BRA', TIME_PERIOD='2026-Q2', FREQUENCY='Q', SECTOR='S13',
                    ACCOUNTS='SOO', INDICATOR='GNLB_T_XDC', OBS_VALUE='-15')
        gdp = dict(COUNTRY='BRA', TIME_PERIOD='2026-Q2', FREQUENCY='Q', PRICE_TYPE='V',
                   INDICATOR='B1GQ', S_ADJUSTMENT='NSA', TYPE_OF_TRANSFORMATION='XDC', OBS_VALUE='300')
        def rows(url):
            return ([base, dict(base, COUNTRY='MEX'), dict(base, SECTOR='S1311', OBS_VALUE='555'),
                     dict(base, TIME_PERIOD='2026-Q3')] if 'QGFS/' in url else [gdp])
        with patch('quarterly_fiscal.csv_rows', side_effect=rows):
            self.assertEqual(imf_budget({'MEX','BRA'}, '2025'), {'BRA': {'2026-Q2': -5}})

    def test_oecd_net_lending_matches_units_quarters_and_sector(self):
        header = 'REF_AREA,OBS_STATUS,FREQ,ADJUSTMENT,REF_SECTOR,STO,UNIT_MEASURE,PRICES,TRANSFORMATION,TIME_PERIOD,OBS_VALUE,UNIT_MULT'
        rows = ['CO,A,Q,N,S13,B9,XDC,V,N,2026-Q2,-12,6',
                'CO,E,Q,N,S13,B9,XDC,V,N,2026-Q3,-100,6',
                'CO,A,Q,N,S1311,B9,XDC,V,N,2026-Q2,-999,6']
        raw = io.BytesIO(('\n'.join([header, *rows])).encode())
        with patch('quarterly_fiscal.urlopen', return_value=raw), patch(
                'quarterly_fiscal.nominal_gdp', return_value={('COL', '2026-Q2'): 300_000_000}):
            self.assertEqual(oecd_budget({'COL'}, '2026'), {'COL': {'2026-Q2': -4}})

    def test_quarantine_mismatched_currency_units_including_cached_quarters(self):
        values = {'COL': {'2025-Q3': -2.0, '2025-Q4': -18534.47}, 'CAN': {'2025-Q4': -4.5}}
        self.assertEqual(verified_balances(values), {'CAN': values['CAN']})

    def test_coverage_counts_each_indicator_once_per_source(self):
        feeds = {'IMF': {'countries': 0}, 'BEA': {'countries': 0}}
        source = {'feed':'IMF', 'quarterly':{'feed':'BEA'},
                  'values': {'2024':-5, '2025':-6, '2026-Q1':-7, '2026-Q3':-8}}
        record_coverage(feeds, {'series':{'balance':source, 'debt':dict(source, values={'2024':90})}})
        self.assertEqual(feeds['IMF']['observationPeriods'], {'2024':1, '2025':1})
        self.assertEqual(feeds['BEA']['observationPeriods'], {'2026-Q3':1})
        self.assertEqual(feeds['IMF']['countries'], 1)

    def test_new_month_advances_cpi_without_creating_a_partial_quarter(self):
        inputs = {f'2025-{m:02}':100 for m in range(1,13)}
        inputs.update({f'2026-{m:02}':105 for m in range(1,13)})
        monthly, quarterly = cpi_records('BRA','IBGE','url',inputs,date(2026,12,16))
        self.assertEqual(max(monthly[3]['values']), '2026-11')
        self.assertEqual(max(quarterly[3]['values']), '2026-Q3')
        self.assertEqual(monthly[3]['values']['2026-11'][1], 5)
