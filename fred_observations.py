"""Read dated FRED observations through its CSV export or its published series table."""
import csv
from datetime import date
from http.client import HTTPException
import io
import math
from urllib.request import urlopen

from oecd_yields import FredTable

BASE = 'https://fred.stlouisfed.org/'
ERRORS = (OSError, HTTPException, ValueError, KeyError, csv.Error)


class DailyFredTable(FredTable):
    """FRED publishes the long tail of the HTML table in an extra-rows div."""
    extra = False

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag == "div" and dict(attrs).get("id") == "extra-rows":
            self.extra = True

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag == "div":
            self.extra = False

    def handle_data(self, data):
        super().handle_data(data)
        if self.extra:
            self.observations.extend(line.strip().split("|") for line in data.split("#") if line.strip())


def table_pairs(raw, series, frequency=None):
    table = DailyFredTable()
    table.feed(raw)
    table.close()
    span = table.metadata.get('Date Range', '').split(' to ')
    if (table.metadata.get('Series ID') != series or
            (frequency and table.metadata.get('Frequency', '').split(',')[0] != frequency) or
            not table.observations or span != [table.observations[0][0], table.observations[-1][0]]):
        raise ValueError('Unexpected or incomplete FRED table: ' + series)
    return table.observations


def download(url):
    with urlopen(url, timeout=25) as response:
        return response.read().decode('utf-8-sig')


def numbers(pairs):
    values = {}
    today = date.today()
    for day, raw in pairs:
        if date.fromisoformat(day) > today or raw in ('', '.', None):
            continue
        value = float(raw)
        if not math.isfinite(value) or values.setdefault(day, value) != value:
            raise ValueError('Invalid or conflicting FRED observations')
    if not values:
        raise ValueError('Empty FRED observations')
    return dict(sorted(values.items()))


def series_values(series):
    try:
        rows = csv.DictReader(io.StringIO(download(BASE + 'graph/fredgraph.csv?id=' + series)))
        if rows.fieldnames != ['observation_date', series]:
            raise ValueError('Unexpected FRED CSV header')
        return numbers((r['observation_date'], r[series]) for r in rows)
    except ERRORS:
        return numbers(table_pairs(download(BASE + 'data/' + series + '.txt'), series))
