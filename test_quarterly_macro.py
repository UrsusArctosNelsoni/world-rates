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

    def test_monthly_actuals_use_exact_month_and_year_lags(self):
        from quarterly_macro import monthly_record
        levels = {'2025-01':100,'2025-12':110,'2026-01':121,'2026-03':150,'2026-04':160}
        *_,series = monthly_record('USA','cpi','Source','url','basis',levels,date(2026,4,10))
        self.assertEqual(series['values'],{'2026-01':[10,21]})

    def test_release_preserves_reported_previous_zero_and_absent_forecast(self):
        import json
        from macro_releases import parse_event
        event = dict(event_id=62,event_cycle_suffix='MoM',long_name='Core PPI',page_link='/economic-calendar/core-ppi-62')
        row = dict(event_id=62,occurrence_id=1,unit='%',occurrence_time='2026-12-15T13:30:00Z',
                   previous=0,actual=0.4,forecast=None,reference_period='Nov')
        store = dict(event=event,occurrences=[row],closestOccurrences={})
        payload = dict(props=dict(pageProps=dict(state=dict(economicCalendarEventStore=store))))
        html = '<script id="__NEXT_DATA__">'+json.dumps(payload)+'</script>'
        result = parse_event(html,62,'MoM')['rows']['1']
        self.assertEqual(result['previous'],0)
        self.assertIsNone(result['forecast'])
        with self.assertRaises(ValueError):
            parse_event(html,62,'QoQ')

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

    def test_annual_estimate_uses_latest_published_vintage(self):
        from macro_forecasts import newest_estimate, weo_estimate_columns
        columns = weo_estimate_columns(['F2025gdp','S2026gdp','F2026gdp','S2027gdp'],'gdp',2026)
        self.assertEqual(columns,[(2,'Fall 2026'),(1,'Spring 2026'),(0,'Fall 2025')])
        self.assertEqual(newest_estimate([None,[0,'Spring 2026'],[-1,'Fall 2026']]),[-1,'Fall 2026'])
        self.assertEqual(newest_estimate([[3,'Economic Outlook No 119'],[2,'Economic Outlook No 120']])[0],2)
        self.assertIsNone(newest_estimate([None]))

    def test_consumption_estimates_only_use_matching_annual_growth(self):
        from macro_forecasts import oecd_estimate_rows
        row = dict(REF_AREA='MEX',MEASURE='PCP_YTYPCT',FREQ='A',TIME_PERIOD='2026',UNIT_MEASURE='GR',OBS_VALUE='0')
        rows = [row,dict(row,FREQ='Q',OBS_VALUE='5'),dict(row,TIME_PERIOD='2025'),dict(row,OBS_VALUE='NaN')]
        self.assertEqual(oecd_estimate_rows(rows,2026,'EO 120'),
                         {('MEX','consumption','estimate'):{'2026':[0,'EO 120']}})

    def test_quarterly_outlook_uses_published_levels_at_exact_lags(self):
        from macro_forecasts import quarterly_outlook_rows
        fixed=dict(REF_AREA='MEX',MEASURE='CPI',UNIT_MEASURE='IX',FREQ='Q')
        rows=[dict(fixed,TIME_PERIOD=p,OBS_VALUE=str(v)) for p,v in
              [('2025-Q4',100),('2026-Q2',108),('2026-Q3',110),('2026-Q4',121)]]
        rates=quarterly_outlook_rows(rows,2026,'Economic Outlook No 120')['MEX','cpi','quarter_outlook']
        self.assertEqual(rates['2026-Q4'],[10,21,'Economic Outlook No 120'])
        self.assertIsNone(rates['2026-Q3'][1])
        self.assertNotIn('2026-Q2',rates)
