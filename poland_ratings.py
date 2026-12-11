"""Poland's Ministry of Finance annual sovereign rating history, dataset 813."""
import io
import json
import re
import zipfile
from datetime import date
from urllib.request import urlopen
from xml.etree import ElementTree as ET

from credit_sources import AGENCIES

API = 'https://api.dane.gov.pl/1.4/datasets/813/resources'
PAGE = 'https://dane.gov.pl/pl/dataset/813'
SOURCE = 'Ministry of Finance, Poland · Rating Polski · normalized annual observations (CC BY 4.0)'

def fetch_bytes(url):
    with urlopen(url, timeout=25) as response:
        data = response.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError('Unexpected resource size')
    return data

def read_workbook(raw, as_of):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        def xml(path):
            if archive.getinfo(path).file_size > 4_000_000:
                raise ValueError('Unexpected sheet size')
            return ET.fromstring(archive.read(path))
        strings = [''.join(item.itertext()) for item in xml('xl/sharedStrings.xml')]
        sheet = xml('xl/worksheets/sheet1.xml')
    agency = None
    groups = {}
    for row in sheet.findall('.//{*}row'):
        cells = {}
        for cell in row.findall('{*}c'):
            raw_value = cell.findtext('{*}v')
            if raw_value is not None:
                col = cell.attrib['r'].rstrip('0123456789')
                cells[col] = strings[int(raw_value)] if cell.get('t') == 's' else raw_value
        first, second = cells.get('A',''), cells.get('B','')
        if first in ('S&P', "Moody's", 'Fitch'):
            agency = first
            groups[agency] = {}
            foreign = long_term = False
        elif agency and first == 'Rok':
            foreign = second == 'Waluta zagraniczna'
        elif agency and not first and second == 'Długoterm.':
            long_term = True
        elif agency and re.fullmatch(r'[0-9]{4}', first):
            if not foreign or not long_term or int(first) in groups[agency]:
                raise ValueError('Unexpected rating columns or repeated year')
            groups[agency][int(first)] = second.strip()
    result = []
    for agency, years in groups.items():
        grade = None
        for year, value in sorted(years.items()):
            if year > as_of.year:
                raise ValueError('Invalid observation year')
            if value in ('no', '-', ''):
                grade = None
            elif value != 'bz':
                if not re.fullmatch(AGENCIES[agency], value):
                    raise ValueError('Unexpected grade')
                grade = value
            if grade:
                result.append(dict(agency=agency, grade=grade, outlook='', action='',
                                   date=min(date(year,12,31), as_of).isoformat(),
                                   source=SOURCE, url=PAGE))
    if not result:
        raise ValueError('No annual sovereign ratings')
    return sorted(result, key=lambda r:(r['date'], r['agency']))

def refresh_poland(credit, fetch=fetch_bytes):
    if credit['status']['ratings'] != 'unconfigured':
        return
    credit['ratingsCoverage'] = 'Poland only · Ministry of Finance annual history. Dates represent period ends or the workbook as-of date. Outlooks and action dates are unavailable.'
    try:
        listing = json.loads(fetch(API))['data']
        options = [r['attributes'] for r in listing if r['attributes']['title']=='Historyczne zmiany ratingu' and r['attributes']['format']=='xlsx']
        resource = max(options, key=lambda r:r['data_date'])
        url = resource['file_url']
        as_of = date.fromisoformat(resource['data_date'])
        if not url.startswith('https://api.dane.gov.pl/media/resources/') or as_of > date.today():
            raise ValueError('Unexpected resource metadata')
        rows = read_workbook(fetch(url), as_of)
    except (OSError, ValueError, KeyError, TypeError, IndexError, zipfile.BadZipFile, ET.ParseError):
        credit['status']['ratings'] = 'unavailable'
        return
    credit['ratings'] = {'Poland': rows}
    credit['status']['ratings'] = 'available'
