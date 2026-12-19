"""Daily country news pages combining domestic releases with publisher-attributed RSS search results."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from http.client import HTTPException
import json
import re
import unicodedata
from urllib.parse import urlencode
from xml.etree.ElementTree import ParseError

from economy_build import write_json
from news_feeds import WINDOW, download, headlines

ALIASES = {
    'United States': ('U.S.', 'US', 'American economy', 'Federal Reserve'),
    'United Kingdom': ('UK', 'Britain', 'British', 'Bank of England'),
    'Mexico': ('Mexican', 'Banxico'), 'Brazil': ('Brazilian', 'Brasil'),
    'Niger': ('Nigerien', 'Niamey'),
    'Chad': ('Chadian', 'Tchad', "N'Djamena"),
    'China': ('Chinese',), 'Japan': ('Japanese',), 'South Korea': ('South Korean',),
    'Russia': ('Russian',), 'Turkey': ('Türkiye', 'Turkish'), 'India': ('Indian',),
    'Germany': ('German',), 'France': ('French',), 'Greece': ('Greek',),
    'Portugal': ('Portuguese',), 'Spain': ('Spanish',), 'Italy': ('Italian',),
    'Czech Republic': ('Czechia', 'Czech'), 'Euro area': ('Eurozone',),
    'West Bank and Gaza': ('West Bank', 'Gaza', 'Palestinian'),
    'Democratic Republic of the Congo': ('DR Congo', 'DRC', 'Congo-Kinshasa'),
    'Republic of the Congo': ('Congo-Brazzaville', 'Congo Republic'),
    'Timor-Leste': ('East Timor',), 'Myanmar': ('Burmese',), 'Eswatini': ('Swaziland',),
}
DISAMBIGUATE = {
    'Georgia': ('Tbilisi', 'Georgian lari', 'National Bank of Georgia', 'Geostat', 'Sakartvelo'),
    'Chad': ('Tchad', 'N’Djamena', "N'Djamena", 'Chadian', 'Republic of Chad', "Chad’s economy", "Chad's economy"),
}
TOPICS = '(economy OR inflation OR "central bank" OR GDP OR debt OR tariffs OR exports OR investment)'
FAILURES = (OSError, ValueError, HTTPException, ParseError, LookupError)


def normalized(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c))


def search_terms(name):
    return (name, *ALIASES.get(name, DISAMBIGUATE.get(name, ())))


def relevant(title, name):
    text = normalized(title)
    if name == 'Republic of the Congo' and re.search(r'democratic republic', text, re.I):
        return False
    if name == 'Chad' and re.search(r'\bChad\b', text):
        # A first name also matches “Chad”. Look for a neighboring economy,
        # a domestic institution, or an economic action identifying the country.
        context = (r'\b(?:Cameroon|Libya|Niger|Sudan|Nigerian|Trans-Saharan|Sahel|CEMAC|BEAC)\b'
                   r'|\b(?:Government|Republic|economy|oil sector|exports|imports) of Chad\b'
                   r"|\bChad(?:[’']s)? (?:nationali[sz]ation|petroleum|central bank|economy)\b"
                   r'|\bChad to (?:adopt|export|import|ratify|repay|issue|negotiate)\b')
        if re.search(context, text, re.I):
            return True
    if name == 'Guinea':
        text = re.sub(r'Papua New Guinea|Equatorial Guinea|Guinea[- ]Bissau', '', text, flags=re.I)
    if name == 'Niger':
        text = re.sub(r'\bNiger (?:Delta|States?|River)\b|\bNiger(?:,| and) [A-Za-z]+ States\b', '', text, flags=re.I)
        if re.search(r'\b(?:Bago|Minna|NASENI)\b', text, re.I):
            # These local identifiers refer to Nigeria's Niger State. Keep
            # cross-border stories that separately identify the country.
            text = re.sub(r'\bNiger\b(?! Republic)', '', text, flags=re.I)
            if re.search(r'\b(?:Republic of Niger|Niger Republic)\b', title, re.I):
                return True
    if name == 'Sudan':
        text = re.sub(r'South Sudan', '', text, flags=re.I)
    for term in DISAMBIGUATE.get(name, search_terms(name)):
        pattern = r'(?<!\w)' + re.escape(normalized(term)) + r'(?!\w)'
        if re.search(pattern, text, 0 if term.isupper() else re.I):
            return True
    return False


def country_article(item, name):
    publisher = item.get('publisher')
    if publisher == 'Britannica' and (item['title'].startswith(name + ' - ') or item['title'].endswith('?')):
        return False
    return bool(publisher and relevant(item['title'], name))


def build_country_news(dist, news, fetch=download):
    directory = json.loads((dist/'economy/index.json').read_text())['countries']
    out = dist/'news'
    out.mkdir(exist_ok=True)
    now = datetime.fromisoformat(news['checkedAt'])
    cutoff = (now - WINDOW).isoformat(timespec='seconds')

    def collect(entry):
        slug, country = entry
        name = country['name']
        path = out/(slug + '.json')
        sources = {key: dict(feed, items=list(feed['items'])) for key, feed in news['sources'].items() if feed['market'] == name}
        seen = {normalized(item['title']).casefold() for feed in sources.values() for item in feed['items']}
        terms = ' OR '.join('"'+term+'"' for term in search_terms(name))
        query = urlencode({'q': '('+terms+') '+TOPICS+' when:30d', 'hl':'en-US', 'gl':'US', 'ceid':'US:en'})
        url = 'https://news.google.com/rss/search?' + query
        try:
            try:
                raw = fetch(url)
            except (OSError, HTTPException):
                raw = fetch(url)
            candidates = headlines(raw, url, now, syndicated=True)
            for item in candidates:
                publisher = item.get('publisher')
                title = normalized(item['title']).casefold()
                if title in seen or not country_article(item, name):
                    continue
                seen.add(title)
                if publisher not in sources:
                    sources[publisher] = dict(topic='Economic news', market=name, status='ok', items=[])
                sources[publisher]['items'].append(item)
            if not sources:
                sources['Google News search'] = dict(topic='Economic news', market=name, status='ok', items=[])
        except FAILURES as exc:
            print(f'Country news · {name}: {exc}', flush=True)
            try:
                # Production builds start in a fresh directory. The previous
                # deployment remains available until the new build publishes.
                saved = json.loads(path.read_bytes() if path.exists() else
                                   fetch('https://world-rates-nu.vercel.app/news/' + slug + '.json'))
                previous = saved['sources'] if saved['country'] == name else {}
            except FAILURES:
                previous = {}
            for publisher, feed in previous.items():
                if publisher not in sources and feed['topic'] == 'Economic news':
                    items = [i for i in feed['items'] if i['published'] >= cutoff and country_article(i, name)]
                    if items:
                        sources[publisher] = dict(feed, items=items, status='unavailable')
            sources['Google News search'] = dict(topic='Economic news', market=name, status='unavailable', items=[])
        write_json(path, dict(checkedAt=now.isoformat(), country=name, sources=sources))

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(collect, directory.items()))
