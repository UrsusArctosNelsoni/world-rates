"""Build-time import of dated sovereign grades compiled by Wikipedia contributors."""
import json
import re
from collections import Counter
from datetime import date, datetime
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen

from credit_sources import AGENCIES
from poland_ratings import refresh_poland

PAGE = 'https://en.wikipedia.org/wiki/List_of_countries_by_credit_rating'
SOURCE = 'Wikipedia contributors · List of countries by credit rating · adapted under CC BY-SA 4.0'
HEADINGS = {"Standard & Poor's": 'S&P', "Moody's": "Moody's", 'Fitch': 'Fitch', 'DBRS Morningstar': 'DBRS'}
ALIASES = {'Türkiye': 'Turkey', 'Czechia': 'Czech Republic', 'Republic of Korea': 'South Korea'}
SEED = Path(__file__).resolve().parent / 'data' / 'public-ratings.json'


class AgencyTables(HTMLParser):
    def __init__(self):
        super().__init__()
        self.heading = None
        self.agency = None
        self.active = False
        self.cell = None
        self.row = []
        self.skip = None
        self.tables = {}
        self.revision = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ('h2', 'h3'):
            self.agency = None
            self.heading = []
        elif tag == 'table':
            self.active = self.agency is not None and 'wikitable' in attrs.get('class', '').split()
            if self.active:
                self.tables.setdefault(self.agency, [])
        elif self.active and tag == 'tr':
            self.row = []
        elif self.active and tag in ('td', 'th'):
            self.cell = []
        elif tag in ('sup', 'style', 'script'):
            self.skip = tag
        elif tag == 'a':
            match = re.search(r'[?&]title=List_of_countries_by_credit_rating&oldid=(\d+)(?:&|$)', attrs.get('href', ''))
            if match:
                self.revision = match[1]

    def handle_data(self, data):
        if self.skip is None:
            if self.heading is not None:
                self.heading.append(data)
            if self.cell is not None:
                self.cell.append(data)

    def handle_endtag(self, tag):
        if tag == self.skip:
            self.skip = None
        elif tag in ('h2', 'h3') and self.heading is not None:
            self.agency = HEADINGS.get(''.join(self.heading).strip())
            self.heading = None
        elif tag in ('td', 'th') and self.cell is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        elif self.active and tag == 'tr':
            self.tables[self.agency].append(self.row)
        elif tag == 'table':
            self.active = False


def parse_snapshot(raw, countries, today):
    parser = AgencyTables()
    parser.feed(raw)
    parser.close()
    if not parser.revision:
        raise ValueError('Missing article revision')
    records = []
    seen = set()
    for agency in AGENCIES:
        table = parser.tables.get(agency, [])
        if not table or table[0][1:4] != ['Rating', 'Outlook', 'Date'] or table[0][0] not in ('Country', 'Country/Territory'):
            raise ValueError(f'Missing or changed {agency} table')
        for row in table[1:]:
            country = ALIASES.get(row[0], row[0]) if row else ''
            if country not in countries or len(row) < 4:
                continue
            grade, outlook, stamp = row[1:4]
            grade = re.sub(r'\s*\((high|low)\)', r' (\1)', grade.replace('−', '-'))
            outlook = outlook.lower()
            if grade == 'WD' or outlook == 'ratings withdrawn':
                grade, outlook = 'NR', ''
            if not re.fullmatch(AGENCIES[agency], grade):
                continue
            try:
                day = datetime.strptime(stamp, '%d %B %Y').date()
            except ValueError:
                continue
            if day > today:
                continue
            if (country, agency) in seen:
                raise ValueError(f'Duplicate {agency} entry for {country}')
            seen.add((country, agency))
            records.append([country, agency, grade, outlook if outlook in ('stable','positive','negative','developing') else '', day.isoformat()])
    if set(x[1] for x in records) != set(AGENCIES):
        raise ValueError('Incomplete agency coverage')
    return {'revision': parser.revision, 'retrieved': today.isoformat(), 'source': PAGE,
            'license': 'https://creativecommons.org/licenses/by-sa/4.0/', 'records': records}


def fetch_snapshot(countries):
    request = Request(PAGE, headers={'User-Agent': 'WorldRatesPreview/1.0 (https://github.com/UrsusArctosNelsoni/world-rates)'})
    with urlopen(request, timeout=25) as response:
        raw = response.read(6_000_001)
    if len(raw) > 6_000_000:
        raise ValueError('Ratings article exceeds size limit')
    return parse_snapshot(raw.decode('utf-8'), countries, date.today())


def refresh_public(credit, countries, previous=None, fetch=fetch_snapshot, poland=refresh_poland):
    if credit['status']['ratings'] != 'unconfigured':
        return
    poland(credit)
    ministry_ok = credit['status']['ratings'] == 'available'
    cached = False
    try:
        snapshot = fetch(countries)
    except (OSError, HTTPException, ValueError) as error:
        print(f'Public rating table refresh failed: {error}')
        saved = (previous or {}).get('publicRatingSnapshot')
        bundled = json.loads(SEED.read_text())
        snapshot = max((s for s in (saved, bundled) if s),
                       key=lambda s: (s['retrieved'], len(s['records'])))
        cached = True
    credit['publicRatingSnapshot'] = snapshot
    entries = credit['ratings']
    if not ministry_ok:
        # Keep verified historical ministry observations independently of the public table.
        from poland_ratings import PAGE as ministry_page
        old = [r for r in (previous or {}).get('ratings', {}).get('Poland', []) if r.get('url') == ministry_page]
        if old:
            entries['Poland'] = old
    url = 'https://en.wikipedia.org/wiki/Special:PermanentLink/' + snapshot['revision']
    # Include dated releases before importing the compilation so a same-day
    # summary cannot erase the agency's reported action. Later observations win.
    for release in json.loads(SEED.with_name('sovereign-rating-actions.json').read_text()):
        country = release.pop('country')
        if country in countries and release['date'] <= date.today().isoformat():
            entries.setdefault(country, []).append(release)
    counts = Counter()
    for country, agency, grade, outlook, day in snapshot['records']:
        if country not in countries:
            continue
        rows = entries.setdefault(country, [])
        counts[agency] += 1
        if any(r['agency'] == agency and r['date'] == day for r in rows):
            continue
        rows.append(dict(agency=agency, grade=grade, outlook=outlook, date=day, action='', source=SOURCE, url=url))
    for rows in entries.values():
        rows.sort(key=lambda r: (r['date'], r['agency']))
    credit['status']['ratings'] = 'unavailable' if cached else 'available'
    coverage = ', '.join(f'{agency} {counts[agency]}' for agency in AGENCIES)
    credit['ratingsCoverage'] = (f'Wikipedia compilation retrieved {snapshot["retrieved"]}. {coverage}. '
                                 + ('Live compilation check failed. Showing a dated copy. ' if cached else '')
                                 + ('Polish ministry history included.' if ministry_ok else 'Polish ministry history refresh failed.'))
