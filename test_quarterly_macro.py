import unittest
from datetime import date

from quarterly_macro import growth_rates, quarter_averages, deflator


class QuarterlyMacroTests(unittest.TestCase):
    def test_calendar_comparisons_and_unfinished_quarters(self):
        levels = {'2024-Q4':100, '2025-Q3':110, '2025-Q4':121, '2026-Q1':120}
        result = growth_rates(levels,date(2026,2,10))
        self.assertEqual(result,{'2025-Q4':[10.0,21.0]})

    def test_missing_quarter_is_not_bridged_or_filled(self):
        levels = {'2024-Q3':100,'2025-Q1':115,'2025-Q3':112}
        self.assertEqual(growth_rates(levels,date(2025,10,1)),{'2025-Q3':[None,12.0]})

    def test_cpi_uses_only_complete_three_month_averages(self):
        months = {'2025-01':90,'2025-02':100,'2025-03':110,'2025-04':108,'2025-06':112}
        self.assertEqual(quarter_averages(months),{'2025-Q1':100})

    def test_deflator_matches_period_and_excludes_zero_denominators(self):
        self.assertEqual(deflator({'2025-Q1':120,'2025-Q2':105,'2025-Q3':99},
                                  {'2025-Q1':100,'2025-Q3':0}),{'2025-Q1':120})

    def test_forecast_targets_next_quarter_with_consistent_growth_units(self):
        from macro_forecasts import survey_rows
        rows = iter([('YEAR','QUARTER','CPI2','CPI3'),(2024,4,17,4),(2025,1,19,'.')])
        result = survey_rows(rows,'CPI3',2026)
        self.assertEqual(list(result),['2025-Q1'])
        rate, vintage = result['2025-Q1']
        self.assertEqual(vintage,'2024-Q4')
        self.assertAlmostEqual((1+rate/100)**4,1.04,places=7)
