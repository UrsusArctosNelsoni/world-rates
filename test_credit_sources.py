import unittest
from credit_sources import build_credit, normalize


class CreditSourceTests(unittest.TestCase):
    def setUp(self):
        self.payload = {'version': 1, 'source': 'Example vendor', 'url': 'https://example.org/data',
                        'observations': [{'country': 'Canada', 'date': '2020-01-03', 'agency': 'DBRS',
                                          'scale':'long-term-foreign-currency-issuer', 'grade': 'AA (high)',
                                          'outlook': 'stable', 'action': 'affirmed'}]}

    def test_no_config_makes_no_request(self):
        self.assertEqual(build_credit({}, self.fail)['status']['ratings'], 'unconfigured')

    def test_normalized_rating_has_only_public_fields(self):
        self.payload['observations'][0]['internal_id'] = 'private'
        row = normalize('ratings', self.payload)['Canada'][0]
        self.assertEqual(row['grade'], 'AA (high)')
        self.assertNotIn('internal_id', row)

    def test_conflicting_grades_and_secret_source_urls_rejected(self):
        self.payload['observations'].append(dict(self.payload['observations'][0], grade='AA'))
        with self.assertRaises(ValueError):
            normalize('ratings', self.payload)
        self.payload['url'] += '?key=private'
        with self.assertRaises(ValueError):
            normalize('ratings', self.payload)

    def test_cds_series_has_one_contract(self):
        row = dict(country='Canada', date='2020-01-03', tenorYears=5, unit='bp',
                   bps=15.2, currency='USD', clause='CR14', entity='Sovereign CA')
        self.payload['observations'] = [row, dict(row, date='2020-01-01', bps=14.2)]
        self.assertEqual(normalize('cds', self.payload)['Canada'][0]['bps'], 14.2)
        self.payload['observations'][1]['currency'] = 'EUR'
        with self.assertRaises(ValueError):
            normalize('cds', self.payload)

    def test_each_feed_fails_independently(self):
        env = {'WORLD_RATES_RATINGS_URL':'https://example.org/ratings',
               'WORLD_RATES_CDS_URL':'https://example.org/cds'}
        result = build_credit(env, lambda url, _: self.payload)
        self.assertEqual(result['status'], {'ratings':'available','cds':'unavailable'})
