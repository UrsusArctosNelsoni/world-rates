from datetime import datetime, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from country_news import country_article
from news_feeds import build_news, headlines

NOW = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
URL = "https://example.org/rss"
ATOM = b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry>
<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">GDP growth</div></title>
<link rel="self" href="/api/entry"/><link rel="alternate" href="/release"/>
<published>2026-12-14T08:30:00-05:00</published><updated>2026-12-15T08:00:00Z</updated>
</entry></feed>'''


class NewsFeedTests(unittest.TestCase):
    def test_niger_headlines_exclude_state_news_and_reference_pages(self):
        def news(title, publisher='Publisher'):
            return country_article(dict(title=title, publisher=publisher), 'Niger')
        self.assertFalse(news('Investment in Niger, Kano States'))
        self.assertFalse(news('Bago seeks investment in Niger'))
        self.assertFalse(news('Niger - Independence, Conflict, Sahel', 'Britannica'))
        self.assertTrue(news('Niger and Nigeria discuss investment in Niamey'))
        self.assertTrue(news('Niger expands oil exports'))
        self.assertTrue(news('Bago meets delegation from the Republic of Niger'))

    def test_atom_links_and_publication_dates(self):
        self.assertEqual(headlines(ATOM, URL, NOW), [
            {"title": "GDP growth", "published": "2026-12-14T13:30:00+00:00", "url": "https://example.org/release"}])

    def test_rdf_dates_deduplication_and_window(self):
        items = "".join(f'<item><title>Report {n}</title><link>{link}</link><dc:date>{day}T08:00Z</dc:date></item>'
                        for n, (day, link) in enumerate([
                            ("2026-12-01", "/a"), ("2026-12-14", "/a"), ("2026-09-02", "/old"),
                            ("2026-12-16", "/future"), ("2026-12-15", "javascript:alert(1)")]))
        raw = f'<rdf xmlns:dc="http://purl.org/dc/elements/1.1/">{items}</rdf>'.encode()
        self.assertEqual([x['title'] for x in headlines(raw, URL, NOW)], ['Report 1'])

    def test_one_failed_source_keeps_its_dated_items(self):
        feeds = [('A', 'News', 'Global', URL), ('B', 'News', 'Global', URL + '/b')]
        def partial(url):
            if url == URL:
                raise TimeoutError()
            return ATOM
        with TemporaryDirectory() as directory, patch("news_feeds.FEEDS", feeds):
            path = Path(directory) / "news.json"
            build_news(path, lambda _: ATOM, NOW)
            build_news(path, partial, NOW)
            sources = json.loads(path.read_text())['sources']
            self.assertEqual(sources['A']['status'], 'unavailable')
            self.assertEqual(sources['B']['status'], 'ok')
            self.assertEqual(sources['A']['items'], sources['B']['items'])
