"""Dated policy observations published by the Moroccan and Colombian central banks."""
import re
from datetime import datetime
from html.parser import HTMLParser
from zoneinfo import ZoneInfo

MA_URL = 'https://www.bkam.ma/en'
CO_URL = 'https://totoro.banrep.gov.co/estadisticas-economicas/faces/pages/Buscador.xhtml'


class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in ('style', 'script'):
            self.hidden = True

    def handle_endtag(self, tag):
        if tag in ('style', 'script'):
            self.hidden = False

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def colombia(raw, today):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    page.close()
    text = ' '.join(' '.join(page.parts).split())
    quotes = set(re.findall(
        r'Tasa de política monetaria\s+(?:Consulte aquí la serie de datos\s+)?'
        r'(\d+(?:,\d+)?)\s*%\s*(\d{2}/\d{2}/\d{4})\b', text))
    if len(quotes) != 1:
        raise ValueError('Missing or conflicting BanRep policy rate')
    value, label = quotes.pop()
    day = datetime.strptime(label, '%d/%m/%Y').date()
    if day > today:
        raise ValueError('Future BanRep observation')
    rate = float(value.replace(',', '.'))
    return [(day.isoformat(), rate, rate)]


def morocco(raw, today):
    page = raw.decode('utf-8-sig')
    match = re.search(r"var\s+policy_rate_json_data\s*=\s*eval\('\[(.*?)\]'\)", page, re.S)
    if not match:
        raise ValueError('Missing Bank Al-Maghrib key-rate chart')
    point = r'\{\s*x:\s*(\d{13}),\s*y:\s*(-?\d+(?:\.\d+)?)\s*\}'
    if not re.fullmatch(point + '(?:\\s*,\\s*' + point + ')*', match[1].strip()):
        raise ValueError('Invalid key-rate chart')
    values = {}
    for stamp, value in re.findall(point, match[1]):
        day = datetime.fromtimestamp(int(stamp)/1000, ZoneInfo('Africa/Casablanca')).date()
        rate = float(value)
        if day <= today and values.setdefault(day, rate) != rate:
            raise ValueError('Conflicting key-rate observations')
    if not values:
        raise ValueError('No dated key-rate observations')
    return [(day.isoformat(), rate, rate) for day, rate in sorted(values.items())]
