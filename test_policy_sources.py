import unittest
import json
import io
from datetime import date, datetime
from unittest.mock import patch
import policy_daily
from policy_sources import _direct, apply_published_decisions, _parse_bis_rows, _series, policy_snapshot

class PolicySourcesTests(unittest.TestCase):
    def test_rba_uses_dated_cash_target_only(self):
        raw = (b"Series ID,OTHER,FIRMMCRTD\n29-Dec-2026,5,4.85\n30-Dec-2026,5,\n"
               b"01-Jan-2027,5,5.25\n")
        self.assertEqual(policy_daily.australia_cash(raw, date(2026, 12, 31)),
                         [('2026-12-29', 4.85, 4.85)])
        with self.assertRaises(ValueError):
            policy_daily.australia_cash(raw + b"29-Dec-2026,5,4.83\n", date(2026, 12, 31))

    def test_hkma_requires_success_and_discount_window_base_rate(self):
        data = {'header': {'success': True, 'err_code':'0000'},
                'result': {'records': [{'end_of_date':'2026-12-31', 'disc_win_base_rate':4.5, 'hibor':2.6}]}}
        self.assertEqual(policy_daily.hong_kong_base(json.dumps(data), date(2027, 1, 1)),
                         [('2026-12-31', 4.5, 4.5)])
        data['result']['records'] = None
        with self.assertRaises(ValueError):
            policy_daily.hong_kong_base(json.dumps(data), date(2027, 1, 1))

    def test_rbi_current_requires_dated_policy_repo(self):
        page = b"Policy Rates Rate Current (*As on January 1, 2027) Policy Repo Rate 6.00% SDF Rate 5.75%"
        self.assertEqual(policy_daily.india_current(page, date(2027, 1, 2)), [('2027-01-01', 6., 6.)])
        with self.assertRaises(ValueError):
            policy_daily.india_current(page, date(2026, 12, 31))
        with self.assertRaises(ValueError):
            policy_daily.india_current(page.replace(b'Policy Repo', b'Reverse Repo'), date(2027, 1, 2))

    def test_india_daily_refresh_preserves_intervening_official_history(self):
        from policy_sources import NATIONAL
        from unittest.mock import Mock
        base = _series([('2026-12-17', 6., 6.)], source='BIS')
        previous = _series([('2026-12-17', 6., 6.), ('2026-12-18', 6., 6.)],
                           nationalSource='Reserve Bank of India')
        download = Mock(return_value=b"Policy Rates Rate Current (*As on December 21, 2026) Policy Repo Rate 6%")
        with patch.dict(NATIONAL, {'India': NATIONAL['India']}, clear=True), \
                patch('policy_sources.parse_bis', return_value={'India':base}), \
                patch('policy_sources._direct', return_value=None):
            checks = {}
            result = policy_snapshot({'India':previous}, download, checks)['India']
        self.assertTrue(checks['India direct'])
        self.assertEqual([r[0] for r in result['rows']], ['2026-12-17','2026-12-18','2026-12-21'])
        self.assertEqual(result['url'], policy_daily.IN_CURRENT)

    def test_bot_uses_mpc_dates_and_official_rate_column(self):
        from openpyxl import Workbook
        book = Workbook()
        sheet = book.active
        sheet.append(['Date', 'Meeting', 'Decision', 'Policy rate (%)'])
        for day, meeting, rate in [(datetime(2006, 1, 1), 'MPC', 9), (datetime(2026, 12, 23), 'MPC', 1),
                                   (datetime(2026, 12, 24), 'Other', 4), (datetime(2027, 2, 1), 'MPC', 7)]:
            sheet.append([day, meeting, 'Hold', rate])
        buf = io.BytesIO()
        book.save(buf)
        self.assertEqual(policy_daily.thailand_decisions(buf.getvalue(), date(2027, 1, 1)), [('2026-12-23', 1., 1.)])

    def test_ecos_requires_the_dated_percent_base_rate(self):
        row = dict(STAT_CODE='722Y001', ITEM_CODE1='0101000', ITEM_NAME1='Bank of Korea Base Rate',
                   UNIT_NAME='Percent Per Annum', TIME='20261221', DATA_VALUE='3.25')
        def response():
            return json.dumps({'StatisticSearch': {'row': [row]}}).encode()
        self.assertEqual(policy_daily.korea(response(), date(2026, 12, 23)), [('2026-12-21', 3.25, 3.25)])
        row['UNIT_NAME'] = 'Index'
        with self.assertRaises(ValueError):
            policy_daily.korea(response(), date(2026, 12, 23))

    def test_colombia_sdmx_excludes_monthly_and_future_values(self):
        dims = dict(REF_AREA='COL', FREQ='D',MEASURE='IRCBRM01',UNIT_MEASURE='PA',ACTIVITY='_Z',
                    ADJUSTMENT='_Z',TRANSFORMATION='_Z',TIME_HORIZ='_Z',METHODOLOGY='_Z')
        key = ''.join(f'<Value id="{k}" value="{v}"/>' for k,v in dims.items())
        obs = '<Obs><Attributes><Value id="OBS_STATUS" value="A"/></Attributes><ObsDimension value="2026-12-24"/><ObsValue value="12.5"/></Obs>'
        series = f'<Series><SeriesKey>{key}</SeriesKey><Attributes><Value id="UNIT_MULT" value="0"/></Attributes>{obs}{obs.replace("12-24","12-30")}</Series>'
        raw = ('<Data>'+series+series.replace('value="D"','value="M"').replace('12.5','9.5')+'</Data>').encode()
        self.assertEqual(policy_daily.colombia_sdmx(raw,date(2026,12,26)),[('2026-12-24',12.5,12.5)])

    def test_serbian_current_target_excludes_corridor_rates(self):
        page = b'Interest rates in the money market Key policy rate 6.00% Deposit facilities interest rate 4.75%'
        self.assertEqual(policy_daily.serbia_current_target(page),6.0)
        with self.assertRaises(ValueError):
            policy_daily.serbia_current_target(page.replace(b'Key policy rate',b'Discount rate'))

    def test_bounds_and_changes(self):
        result = _series([('2025-01-01',0,0.25),('2025-01-02',0.25,0.50),
                          ('2025-01-03',float('nan'),1),('2099-01-01',2,2),
                          ('2025-01-04',1,0)])
        self.assertEqual(result['rows'][-1],['2025-01-02',0.25,0.50])
        self.assertEqual(result['lastChange'],{'date':'2025-01-02','lowerBp':25,'upperBp':25})

    def test_rbi_uses_week_ended_and_primary_rate(self):
        page = b"Item/Week Ended 2025 2026 Dec. 12 Dec. 4 Dec. 11 1 2 3 Policy Repo Rate 5.5 5.75 6.0 Fixed Reverse Repo Rate 3.35"
        self.assertEqual(policy_daily.india(page, date(2026, 12, 18)), [('2026-12-11', 6., 6.)])
        with self.assertRaises(ValueError):
            policy_daily.india(page.replace(b'5.75 ', b''), date(2026, 12, 18))

    def test_turkey_uses_decision_date_and_new_repo_rate(self):
        page = (b"No: 2026-45 December 10, 2026 Press Release on Interest Rates "
                b"reduce the policy rate (the one-week repo auction rate) from 37 percent to 36 percent.")
        self.assertEqual(policy_daily.turkey(page, date(2026, 12, 18)), [('2026-12-10', 36., 36.)])
        with self.assertRaises(ValueError):
            policy_daily.turkey(page, date(2026, 12, 9))

    @patch('policy_sources.table_pairs')
    def test_target_range_fallback_requires_matching_days(self, pairs):
        def download(url):
            if 'fredgraph' in url:
                raise OSError('CSV unavailable')
            return b'published table'
        pairs.side_effect = [[('2025-01-02', '4')], [('2025-01-02', '4.25')]]
        self.assertEqual(_direct('United States', download)['rows'], [['2025-01-02', 4., 4.25]])
        pairs.side_effect = [[('2025-01-02', '4')], [('2025-01-03', '4.25')]]
        with self.assertRaises(ValueError):
            _direct('United States', download)

    def test_israel_requires_daily_percent_observations(self):
        data = (b'SERIES_CODE,FREQ,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE\n'
                b'MNT_RIB_BOI_D,D,PT,0,2026-12-15,3.25\n'
                b'MNT_RIB_BOI_D,M,PT,0,2026-12-15,8.5\n'
                b'MNT_RIB_BOI_D,D,PT,0,2026-12-16,9.5\n')
        self.assertEqual(policy_daily.israel(data, date(2026, 12, 15)), [('2026-12-15', 3.25, 3.25)])

    def test_serbia_uses_decisions_only(self):
        page = (b'<table><th>2026</th><th>Key policy rate</th>'
                b'<th>10 November</th><td data-title="Key policy rate (p.a., in %)">6.00</td>'
                b'<th>10 December</th><td data-title="Key policy rate (p.a., in %)"></td></table>')
        self.assertEqual(policy_daily.serbia(page, date(2026, 12, 15)), [('2026-11-10', 6., 6.)])

    def test_saudi_table_uses_only_effective_official_repo_decisions(self):
        def table(name, rows):
            fields = ['SAMAPublishDate', 'SAMAOfficialRepoRate', 'SAMARateChangePoint']
            header = ''.join(f'<th><div name="{f}" CTXNum="18"></div></th>' for f in fields)
            body = ''.join(f'<tr><td></td><td>{day}</td><td>{rate}</td><td>25</td></tr>'
                           for day, rate in rows)
            return f'<table summary="{name} "><thead><tr>{header}</tr></thead>{body}</table>'.encode()
        cutoff = date(2026, 12, 28)
        reverse = table('Reverse Repo Rate', [('09/12/2026', 4.25)])
        repo = table('Official Repo Rate', [('01/01/2027', 5), ('09/12/2026', 4.75)])
        self.assertEqual(policy_daily.saudi_repo(reverse + repo, cutoff), [('2026-12-09', 4.75, 4.75)])
        for bad in (reverse, repo.replace(b'SAMAOfficialRepoRate', b'Other'),
                    table('Official Repo Rate', [('09/12/2026', 4), ('09/12/2026', 5)])):
            with self.assertRaises(ValueError):
                policy_daily.saudi_repo(bad, cutoff)

    def test_hungarian_target_is_the_effective_base_rate(self):
        html = b'Central bank base rate 26 August 2026 5.5 % Central bank base rate history'
        self.assertEqual(policy_daily.hungary_current_target(html), 5.5)
        for invalid in (html.replace(b'2026', b'2999'), html.replace(b'base rate', b'deposit rate'),
                        html + b' ' + html.replace(b'5.5', b'4.5')):
            with self.assertRaises(ValueError):
                policy_daily.hungary_current_target(invalid)

    def test_norway_uses_only_dated_policy_deposit_rate(self):
        data = (b'FREQ;INSTRUMENT_TYPE;TENOR;UNIT_MEASURE;COLLECTION;TIME_PERIOD;OBS_VALUE\n'
                b'B;KPRA;OL;R;E;2026-12-30;5.5\nB;KPRA;RR;R;E;2026-12-30;3.5\n'
                b'B;KPRA;SD;R;E;2026-12-30;4.5\nB;KPRA;SD;R;E;2027-01-04;7.0\n')
        self.assertEqual(policy_daily.norway_policy(data, date(2026, 12, 31)), [('2026-12-30', 4.5, 4.5)])
        with self.assertRaises(ValueError):
            policy_daily.norway_policy(data + b'B;KPRA;SD;R;E;2026-12-30;9.5\n', date(2026, 12, 31))

    def test_saudi_published_change_and_newer_bis_precedence(self):
        record = dict(available=True, rows=[['2026-11-30', 4.5, 4.5]], nationalSource='SAMA', url='BIS')
        apply_published_decisions({'Saudi Arabia': record}, date(2026, 12, 15))
        self.assertEqual(record['rows'][-1], ['2026-12-09', 4.75, 4.75])
        self.assertEqual(record['lastChange']['upperBp'], 25)
        record['rows'].append(['2026-12-10', 4.75, 4.75])
        apply_published_decisions({'Saudi Arabia': record}, date(2026, 12, 15))
        self.assertEqual(len(record['rows']), 3)

    def test_shared_currency_preserves_accession_dates(self):
        data = iter([
            ['FREQ','REF_AREA','Reference area','SOURCE_REF','2025-12-31','2026-01-02','2026-01-03'],
            ['D','XM','Euro area','ECB','2','2','1.75'],
            ['M','XM','Euro area','ECB','9','9','9'],
            ['D','DE','Germany','Bundesbank','5','5','5'],
            ['D','JP','Japan','Bank of Japan','0','0.25','0.25'],
        ])
        result = _parse_bis_rows(data)
        self.assertEqual(result['Germany']['rows'],result['Euro area']['rows'])
        self.assertEqual(result['Bulgaria']['rows'][0][0],'2026-01-02')
        self.assertEqual(result['Japan']['lastChange']['upperBp'],25)

    def test_independent_outage_retains_good_snapshot(self):
        def fail(_):
            raise TimeoutError
        prior={'Canada':{'rows':[['2025-01-02',2.75,2.75]],'fetched':'previous'}}
        result=policy_snapshot(prior,fail)
        self.assertEqual(result['Canada']['rows'],prior['Canada']['rows'])
        self.assertFalse(result['Canada']['available'])
        self.assertEqual(result['Canada']['fetched'],'previous')

from policy_daily import korea_current_target
from policy_sources import verify_target

class KoreaTargetTests(unittest.TestCase):
    def test_current_target_parses_visible_text(self):
        self.assertEqual(korea_current_target(b'<script>BOK Base Rate 8%</script><p>BOK Base Rate <strong>3.25%</strong></p>'),3.25)

    def test_conflicting_missing_or_invalid_target_rejected(self):
        for body in (b'<p>No target</p>',b'<p>BOK Base Rate 2.50% BOK Base Rate 3.25%</p>',b'<p>BOK Base Rate 300%</p>'):
            with self.assertRaises(ValueError):
                korea_current_target(body)

    def test_verification_preserves_observation_and_change_date(self):
        prior={'available':True,'rows':[['2026-12-07',3.25,3.25]],'lastChange':{'date':'2026-11-26'},'stale':True}
        after=verify_target(prior,3.25,policy_daily.KR_URL,'2026-12-22T20:00:00+00:00')
        self.assertEqual(after['rows'],prior['rows'])
        self.assertEqual(after['lastChange'],prior['lastChange'])
        self.assertEqual(after['currentTargetVerifiedAt'],'2026-12-22T20:00:00+00:00')
        self.assertTrue(after['stale'])  # The underlying observation still has its original age.
        self.assertTrue(prior['stale'])

    def test_lagged_bis_history_keeps_dated_bok_observation(self):
        entry = dict(available=True, rows=[['2026-11-25', 3.0, 3.0]],
                     nationalSource='Bank of Korea', url='BIS')
        apply_published_decisions({'South Korea': entry}, date(2026, 12, 22))
        self.assertEqual(entry['rows'][-1], ['2026-11-26', 3.25, 3.25])
        self.assertEqual(entry['historySourceUrl'], 'BIS')
        self.assertEqual(entry['source'], 'Bank of Korea')
        checked = verify_target(entry, 3.25, policy_daily.KR_URL, '2026-12-22T20:00:00+00:00')
        self.assertEqual(checked['rows'], [['2026-11-25', 3.0, 3.0], ['2026-11-26', 3.25, 3.25]])
        self.assertEqual(checked['lastChange']['date'], '2026-11-26')
        self.assertEqual(checked['url'], entry['url'])
        self.assertTrue(checked['stale'])

    def test_different_or_cached_history_rejected(self):
        for entry in ({'available':True,'rows':[['2026-12-07',3,3]]},{'available':False,'rows':[['2026-12-07',3.25,3.25]]},{}):
            with self.assertRaises(ValueError):
                verify_target(entry,3.25,policy_daily.KR_URL)



if __name__ == '__main__':
    unittest.main()
