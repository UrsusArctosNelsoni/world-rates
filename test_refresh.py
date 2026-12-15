from unittest import TestCase
from refresh import refresh

def offline(_):
    raise TimeoutError('offline')

class RefreshTests(TestCase):
    def test_cached_source_outage(self):
        before = {'rows': [{'date':'2026-01-01','yields':{'10':3.0}}], 'fetched':'previous'}
        result = refresh('Canada', before, offline)
        self.assertFalse(result['available'])
        self.assertEqual(result['rows'], before['rows'])
        self.assertEqual(result['fetched'], 'previous')

    def test_empty_source_outage(self):
        result = refresh('United States', None, offline)
        self.assertFalse(result['available'])
        self.assertEqual(result['rows'], [])

    def test_older_provider_response_preserves_newer_verified_quote(self):
        rows = [{'date':'2026-12-10','yields':{'10':3.0}}]
        from sources import MARKETS
        prior = {'rows':rows,'source':MARKETS['Canada'][0],'fetched':'previous'}
        result = refresh('Canada', prior, lambda _:[{'date':'2026-12-08','yields':{'10':4.0}}])
        self.assertEqual(result['rows'],rows)
        self.assertFalse(result['available'])
