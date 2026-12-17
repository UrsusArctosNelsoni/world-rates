import unittest
from datetime import date, timedelta
from unittest.mock import patch

from sources import START, normalize, observations, read_australia, read_europe, read_germany, read_japan, read_norway
from refresh import refresh


class OfficialSourceTests(unittest.TestCase):
    def test_cold_build_seed_used_only_on_outage_without_local_data(self):
        import gzip, json
        from refresh import ROOT
        seeds = json.loads(gzip.decompress((ROOT/'data'/'yield-fallback.json.gz').read_bytes()))
        self.assertEqual(set(seeds), {'United States','United Kingdom','Canada','Chile','New Zealand'})
        seed = seeds['United States']
        self.assertEqual(len(seed['rows']), 500)
        def offline(_):
            raise TimeoutError('offline')
        cold = refresh('United States', None, offline, seed)
        self.assertFalse(cold['available'])
        self.assertIn('fallback snapshot', cold['notice'])
        self.assertEqual(cold['fetched'], seed['fetched'])
        local = dict(seed, rows=seed['rows'][-2:])
        self.assertEqual(refresh('United States', local, offline, seed)['rows'], local['rows'])
        live = refresh('United States', None, lambda _: local['rows'], seed)
        self.assertTrue(live['available'])
        self.assertNotIn('notice',live)

    def test_treasury_archive_header_formats(self):
        from sources import read_us
        for heading in ('Date,2 Mo,4 Mo,10 Yr', 'date,2 mo,4 mo,10 yr'):
            day, cells = next(read_us(heading + '\n12/02/2026,4.30,4.45,5.07'))
            self.assertEqual(day.isoformat(), '2026-12-02')
            self.assertEqual(cells, {2/12:'4.30', 4/12:'4.45', 10:'5.07'})

    def test_cleaning_combines_tenors_and_keeps_negative_and_zero(self):
        day = date.today() - timedelta(days=3)
        result = normalize([(day,{1:0,2:'-0.04',3:'-',4:'NaN'}),(day,{10:3.01}),(day+timedelta(days=14),{5:8})])
        self.assertEqual(result,[{'date':day.isoformat(),'yields':{1:0,2:-0.04,10:3.01}}])

    def test_monthly_average_date_is_end_of_period(self):
        parsed = read_europe('REF_AREA,TIME_PERIOD,OBS_VALUE\nFR,2024-02,2.8\nU2,2024-02,3\n')
        self.assertEqual(parsed,{'FR':[(date(2024,2,29),{10:'2.8'})]})

    def test_eurostat_fallback_preserves_country_period_and_units(self):
        import json
        from sources import ecb_snapshot
        fixture = dict(id=['freq', 'int_rt', 'geo', 'time'], size=[1, 1, 3, 2],
                       dimension={name: {'category': {'index': dict(zip(keys, range(len(keys))))}}
                                  for name, keys in [('freq', ['M']), ('int_rt', ['MCBY']),
                                                     ('geo', ['EL', 'EU27_2020', 'LV']),
                                                     ('time', ['2024-01','2024-02'])]},
                       value={'0': 2.1, '2': 4, '5': 0})
        with patch('sources.urlopen', side_effect=TimeoutError('offline')), \
                patch('sources.download', return_value=json.dumps(fixture)):
            rows, error = ecb_snapshot.__wrapped__()
        self.assertIsNone(error)
        self.assertEqual(rows, {'GR': [(date(2024,1,31), {10:2.1})],
                                'LV': [(date(2024,2,29), {10:0})]})

    def test_rba_excludes_inflation_indexed_tenor(self):
        raw = 'Table F2\nSeries ID,FCMYGBAGID,FCMYGBAG10D,FCMYGBAG5D,FCMYGBAG2D,FCMYGBAG3D\n01-Jan-2024,8,4,3,2,2.1\n'
        day, values = next(read_australia(raw))
        self.assertEqual(day,date(2024,1,1))
        self.assertEqual(values,{2:'2',3:'2.1',5:'3',10:'4'})

    def test_jgb_reads_headers_and_skips_footnotes(self):
        raw = 'Interest Rate,percent\nDate,1Y,10Y,40Y\n2024/1/4,-0.1,0.9,1.1\nEnd of release\n'
        self.assertEqual(list(read_japan(raw)),[(date(2024,1,4),{1:'-0.1',10:'0.9',40:'1.1'})])

    def test_bundesbank_semicolon_delimited_tenor_codes(self):
        raw = 'BBK_SEIS_MATURITY;TIME_PERIOD;OBS_VALUE\nR20XX;2024-01-05;-0.35\n'
        self.assertEqual(list(read_germany(raw)),[(date(2024,1,5),{20:'-0.35'})])

    def test_norwegian_months_do_not_collide_with_years(self):
        raw = 'TENOR;TIME_PERIOD;OBS_VALUE\n3M;2024-01-05;4.6\n3Y;2024-01-05;3.7\n12M;2024-01-05;4.0\n'
        self.assertEqual([list(c) for _,c in read_norway(raw)],[[0.25],[3],[1]])

    @patch('refresh.european_benchmark', return_value=[{'date':'2024-02-29','yields':{10:2.6}}])
    def test_daily_feed_outage_uses_labelled_monthly_fallback(self, fallback):
        with patch('sources.download', side_effect=TimeoutError('offline')):
            entry = refresh('Sweden', None)
        self.assertEqual(entry['frequency'], 'monthly')
        self.assertEqual(entry['rows'][-1]['yields'], {10:2.6})
        self.assertIn('ECB', entry['source'])
        self.assertIn('monthly', entry['notice'].lower())

    @patch('refresh.european_benchmark', side_effect=TimeoutError('offline'))
    def test_prior_monthly_fallback_is_preserved_during_total_outage(self, fallback):
        prev = {'frequency':'monthly','source':'ECB statistics','url':'https://data.ecb.europa.eu/',
                'rows':[{'date':'2024-02-29','yields':{10:2.6}}]}
        with patch('sources.download', side_effect=TimeoutError('offline')):
            entry=refresh('Sweden', prev)
        self.assertFalse(entry['available'])
        self.assertEqual(entry['frequency'], 'monthly')
        self.assertEqual(entry['source'], 'ECB statistics')
        self.assertEqual(entry['rows'], prev['rows'])
