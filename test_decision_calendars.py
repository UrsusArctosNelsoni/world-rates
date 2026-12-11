import unittest
from datetime import date

from decision_calendars import PARSERS, attach_calendars, fed


class DecisionCalendarTests(unittest.TestCase):
    def test_fed_uses_announcement_day_and_ignores_strategy_meetings(self):
        page = ('2026 FOMC Meetings Oct/Nov 31-1 December 8-9* 2027 FOMC Meetings January 26-27 '
                'Monetary Policy Strategy Meeting November 16-17 December 7-8* '
                'Note: A two-day meeting is scheduled for January 25-26, 2028.')
        self.assertEqual(fed(page), ['2026-11-01','2026-12-09','2027-01-27','2027-12-08'])

    def test_ecb_uses_only_day_two_of_monetary_meetings(self):
        page = ('16/12/2026 Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1) '
                '17/12/2026 Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2) '
                '24/02/2027 Governing Council of the ECB: non-monetary policy meeting (virtual)')
        self.assertEqual(PARSERS['Euro area'](page), ['2026-12-17'])

    def test_replacement_and_fallback_are_isolated(self):
        def get(url):
            if 'ecb.europa.eu' in url:
                return '18/12/2026 Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2)'
            raise TimeoutError('offline')
        rows = {'France':{'authority':'Euro area'}, 'United States':{}, 'Japan':{'discontinued':True},
                'Unknown':{'decisionCalendar':{'dates':['2001-01-01']}}}
        attach_calendars(rows, get, date(2026,12,8))
        self.assertEqual(rows['France']['decisionCalendar']['dates'], ['2026-12-18'])
        self.assertIn('2026-12-09', rows['United States']['decisionCalendar']['dates'])
        self.assertNotIn('decisionCalendar', rows['Japan'])
        self.assertNotIn('decisionCalendar', rows['Unknown'])
