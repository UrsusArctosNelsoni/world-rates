"""Attach official announcement dates to the existing policy rows during the nightly build."""
import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen

from policy_daily import VisibleText

CATALOG = Path(__file__).parent / 'data' / 'decision-calendars.json'
MONTHS = 'January February March April May June July August September October November December'.split()


def fed(text):
    dates = []
    sections = re.split(r'\b(20\d{2}) FOMC Meetings\b', text)
    for year, section in zip(sections[1::2], sections[2::2]):
        section = re.split(r'\bNote:|\* Meeting associated', section)[0]
        month = '|'.join(MONTHS + [name[:3] for name in MONTHS])
        pattern = rf'\b({month})(?:/({month}))?\s+\d{{1,2}}\s*[-–]\s*(\d{{1,2}})\b'
        for match in re.finditer(pattern, section):
            prefix = section[max(0, match.start()-42):match.start()].strip()
            if prefix.endswith('Strategy Meeting'):
                continue
            last_month = (match[2] or match[1])[:3]
            dates.append(datetime.strptime(f'{year} {last_month} {match[3]}', '%Y %b %d').date().isoformat())
    return dates


def annual_uk(text):
    dates = []
    blocks = re.split(r'\b(20\d{2}) (?:confirmed|provisional) dates\b', text, flags=re.I)
    for year, section in zip(blocks[1::2], blocks[2::2]):
        for day, month in re.findall(r'\bThursday (\d{1,2}) ('+'|'.join(MONTHS)+r')\s+\w+ MPC Summary', section):
            dates.append(date(int(year), MONTHS.index(month)+1, int(day)).isoformat())
    return dates


def australian(text):
    result = []
    sections = re.split(r'Board meeting schedule (20\d{2})', text)
    month = '(?:'+'|'.join(MONTHS)+')'
    for year, block in zip(sections[1::2], sections[2::2]):
        if 'Monetary Policy Board' not in block or 'Payments System Board' not in block:
            continue
        for day, name in re.findall(r'\b\d{1,2}(?: '+month+r')?\s*[–-]\s*(\d{1,2}) ('+month+r')\b',block):
            result.append(date(int(year), MONTHS.index(name)+1, int(day)).isoformat())
    return result


def extract(text, pattern, fmt):
    return [datetime.strptime(s,fmt).date().isoformat() for s in re.findall(pattern,text)]


PARSERS = {
    'United States': fed,
    'Australia': australian,
    'Canada': lambda s: extract(s, r'([A-Z][a-z]+ \d{1,2}, \d{4}) Interest Rate Announcement\b', '%B %d, %Y'),
    'New Zealand': lambda s: extract(s, r'(\d{1,2} [A-Z][a-z]+ 20\d{2}) \(Monetary Policy (?:Statement|Review)\)', '%d %B %Y'),
    'Iceland': lambda s: extract(s, r'(\d{1,2} [A-Z][a-z]+ 20\d{2}) \d{1,2}:\d{2} Statement of the Monetary Policy Committee Interest rate decision', '%d %B %Y'),
    'United Kingdom': annual_uk,
    'Euro area': lambda s: extract(s, r'(\d{2}/\d{2}/\d{4}) Governing Council of the ECB: monetary policy meeting [^()]{0,100}\(Day 2\)', '%d/%m/%Y'),
    'Norway': lambda s: extract(s, r'Policy rate decisions (\d{1,2} [A-Z][a-z]{2} \d{4})\b', '%d %b %Y'),
    'Switzerland': lambda s: extract(s, r'(\d{2}\.\d{2}\.\d{4}) \d{2}:\d{2} Monetary policy assessment of [^()]{1,40}\(press release\)', '%d.%m.%Y'),
}


LIVE_URLS = {
    'Canada': 'https://www.bankofcanada.ca/press/upcoming-events/',
}


def download(url):
    with urlopen(url, timeout=10) as response:
        raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError('Unexpected calendar size')
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    page.close()
    return ' '.join(' '.join(page.parts).split())


def attach_calendars(rates, fetch=download, today=None):
    today = today or date.today()
    catalog = json.loads(CATALOG.read_text())
    calendars = catalog['authorities']
    for calendar in calendars.values():
        calendar['asOf'] = catalog['verified']
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = {bank: pool.submit(fetch, LIVE_URLS.get(bank, calendars[bank]['url'])) for bank in PARSERS}
        for bank, future in jobs.items():
            try:
                found = sorted(set(PARSERS[bank](future.result())))
                if not any(day >= today.isoformat() for day in found):
                    raise ValueError('No upcoming decision dates parsed')
                calendars[bank].update(dates=found, asOf=today.isoformat(), url=LIVE_URLS.get(bank, calendars[bank]['url']))
            except (OSError, ValueError, HTTPException) as error:
                logging.warning('%s calendar: using published schedule (%s)', bank, error)
    for country, policy in rates.items():
        policy.pop('decisionCalendar', None)
        authority = policy.get('authority') or country
        if authority in calendars and not policy.get('discontinued'):
            policy['decisionCalendar'] = calendars[authority]
