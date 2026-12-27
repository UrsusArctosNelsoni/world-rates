import io
import unittest
from unittest.mock import patch

from health_sources import external_accounts


class EurostatAccountsTests(unittest.TestCase):
    def test_rolling_gdp_and_missing_quarter(self):
        amounts = {'IRL': {'2024-Q4': 8, '2025-Q1': -4, '2025-Q2': 2, '2025-Q3': 6, '2026-Q1': 5}}
        gdp = {'IRL': {'2024-Q4': 90, '2025-Q1': 100, '2025-Q2': 110, '2025-Q3': 100,
                       '2025-Q4': 95, '2026-Q1': 105}}
        with patch('health_sources.eurostat', side_effect=[amounts, gdp]):
            self.assertEqual(external_accounts('eurostat_ca', {}), {'IRL': {'2025-Q3': 3}})
        with patch('health_sources.eurostat', side_effect=[amounts, gdp]):
            ratios = external_accounts('eurostat_niip', {})
        self.assertEqual(ratios['IRL']['2025-Q3'], 1.5)
        self.assertAlmostEqual(ratios['IRL']['2026-Q1'], 500/410)


class FiscalSourceTests(unittest.TestCase):
    def test_exclude_estimates_and_other_debt_definitions(self):
        from national_health import reported_fiscal
        valid = dict(REF_AREA='KOR', TIME_PERIOD='2024', MEASURE='LES13_FD4', TRANSACTION='LE',
                     FREQ='A', SECTOR='S13', UNIT_MEASURE='PT_B1GQ', UNIT_MULT='0', OBS_STATUS='A', OBS_VALUE='56.428')
        rows = [valid, dict(valid, TIME_PERIOD='2025', OBS_STATUS='E'),
                dict(valid, TIME_PERIOD='2023', MEASURE='LES13_FD3')]
        self.assertEqual(reported_fiscal('debt', {'KOR'}, rows), {'KOR': {'2024': 56.428}})

    def test_fiscal_release_rejects_partial_payload(self):
        from national_health import fiscal_release
        rows = [{'MEASURE':'B9S13'}, {'MEASURE':'LES13_FD4'}]
        with patch('national_health.oecd_rows', side_effect=[rows[:1], rows]) as source:
            self.assertEqual(fiscal_release(), rows)
            self.assertEqual(source.call_count, 2)

class CreditGapExportTests(unittest.TestCase):
    def test_empty_csv_falls_back_to_equivalent_sdmx_observations(self):
        from health_sources import ecb_credit
        xml = b'''<Data><Series FREQ="Q" REF_AREA="SK" CURRENCY="EUR" PROVIDER_FM="4F"
         INSTRUMENT_FM="CR" PROVIDER_FM_ID="DCGDPG" DATA_TYPE_FM="RO" UNIT="PC" UNIT_MULT="0">
         <Obs TIME_PERIOD="2025-Q1" OBS_VALUE="-3.1" OBS_STATUS="A"/>
         <Obs TIME_PERIOD="2025-Q2" OBS_VALUE="10" OBS_STATUS="E"/>
         </Series></Data>'''
        with patch('health_sources.urlopen',side_effect=[io.BytesIO(b'no records'),io.BytesIO(xml)]):
            self.assertEqual(ecb_credit(None,{'SVK':('SK','Slovakia')}),{'SVK':{'2025-Q1':-3.1}})
