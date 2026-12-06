import unittest
from datetime import date

from credit_sources import build_credit
from public_ratings import AGENCIES, HEADINGS, parse_snapshot, refresh_public


def article():
    parts = ['<a href="/w/index.php?title=List_of_countries_by_credit_rating&amp;oldid=123">revision</a>']
    grades = ['AA−', 'Aa3', 'WD', 'A(high)']
    for heading, grade in zip(HEADINGS, grades):
        parts.append(f'<h2>{heading}</h2><table class="wikitable"><tr><th>Country</th><th>Rating</th><th>Outlook</th><th>Date</th></tr>')
        for country, stamp in [('Czechia', '10 March 2024'), ('Japan', '10 March 2034'), ('China', 'undated')]:
            parts.append(f'<tr><td>{country}</td><td>{grade}<sup>[a]</sup></td><td>Positive</td><td>{stamp}</td></tr>')
        parts.append('</table>')
    return ''.join(parts)


class PublicRatingTests(unittest.TestCase):
    def setUp(self):
        self.countries = {'Czech Republic', 'Japan', 'China'}
        self.snapshot = parse_snapshot(article(), self.countries, date(2026, 12, 6))

    def test_normalization_and_dates(self):
        records = self.snapshot['records']
        self.assertEqual([r[2] for r in records], ['AA-', 'Aa3', 'NR', 'A (high)'])
        self.assertEqual({r[0] for r in records}, {'Czech Republic'})
        self.assertEqual({r[4] for r in records}, {'2024-03-10'})
        self.assertEqual(records[2][3], '')

    def test_changed_schema_fails(self):
        with self.assertRaises(ValueError):
            parse_snapshot(article().replace('DBRS Morningstar', 'Unrecognized'), self.countries, date.today())

    def test_live_and_failed_check(self):
        credit = build_credit({})
        refresh_public(credit, self.countries, fetch=lambda _: self.snapshot, poland=lambda _: None)
        self.assertEqual(credit['status']['ratings'], 'available')
        rows = credit['ratings']['Czech Republic']
        self.assertEqual({r['agency'] for r in rows}, set(AGENCIES))
        self.assertTrue(all(r['action'] == '' and r['url'].endswith('/123') for r in rows))

        def offline(_):
            raise OSError('offline')

        cached = build_credit({})
        refresh_public(cached, self.countries, previous=credit, fetch=offline, poland=lambda _: None)
        self.assertEqual(cached['status']['ratings'], 'unavailable')
        self.assertEqual(cached['ratings'], credit['ratings'])
        self.assertEqual(cached['publicRatingSnapshot']['retrieved'], self.snapshot['retrieved'])

    def test_configured_export_keeps_precedence(self):
        configured = build_credit({})
        configured['status']['ratings'] = 'available'
        refresh_public(configured, self.countries, fetch=lambda _: self.fail(), poland=lambda _: self.fail())
        self.assertNotIn('publicRatingSnapshot', configured)

    def test_official_duplicate_wins(self):
        snapshot = dict(self.snapshot, records=[['Poland','S&P','AAA','stable','2025-12-31']])
        official = dict(agency='S&P', grade='A-', date='2025-12-31', source='ministry')

        def ministry(credit):
            credit['ratings'] = {'Poland': [official]}
            credit['status']['ratings'] = 'available'

        result = build_credit({})
        refresh_public(result, {'Poland'}, fetch=lambda _: snapshot, poland=ministry)
        self.assertEqual(result['ratings']['Poland'], [official])
