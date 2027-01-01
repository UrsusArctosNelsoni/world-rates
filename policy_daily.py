"""Dated observations from national central banks."""
import csv
import io
import json
import math
import re
from datetime import date, datetime, timedelta
from html.parser import HTMLParser
from xml.etree.ElementTree import ParseError, fromstring
from http.client import HTTPException
from urllib.parse import quote, urljoin
from zoneinfo import ZoneInfo

from indonesia_labor import TableRows

MA_URL = 'https://www.bkam.ma/en'
CO_URL = 'https://totoro.banrep.gov.co/estadisticas-economicas/faces/pages/Buscador.xhtml'


KR_ECOS = 'https://ecos.bok.or.kr/'
KR_STAT = '722Y001'
KR_ITEM = '0101000'


def korea(raw, today):
    data = json.loads(raw)
    values = {}
    for row in data.get('StatisticSearch', {}).get('row', []):
        if (row['STAT_CODE'] != KR_STAT or row['ITEM_CODE1'] != KR_ITEM
                or row['ITEM_NAME1'] != 'Bank of Korea Base Rate' or row['UNIT_NAME'] != 'Percent Per Annum'):
            raise ValueError('Unexpected ECOS base rate series or unit')
        day = datetime.strptime(row['TIME'], '%Y%m%d').date()
        rate = float(row['DATA_VALUE'])
        if day > today or not math.isfinite(rate) or values.setdefault(day, rate) != rate:
            raise ValueError('Invalid ECOS base rate observation')
    if not values:
        raise ValueError('No dated ECOS base rate observations')
    return [(d.isoformat(), rate, rate) for d, rate in sorted(values.items())]


def korea_daily(download, today, key):
    start = today - timedelta(days=39)
    url = (f'{KR_ECOS}api/StatisticSearch/{quote(key, safe="")}/json/en/1/40/'
           f'{KR_STAT}/D/{start:%Y%m%d}/{today:%Y%m%d}/{KR_ITEM}')
    try:
        rates = korea(download(url), today)
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        # The key is part of the private request path. Publish only the ECOS site URL.
        raise ValueError('Bank of Korea ECOS daily rate request failed') from None
    return KR_ECOS, rates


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


CO_SDMX = 'https://totoro.banrep.gov.co/sdmx/rest/data/BANREP.CIE,DF_TPM,1.0/all?lastNObservations=45'


def colombia_sdmx(raw, today):
    try:
        root = fromstring(raw)
    except ParseError as error:
        raise ValueError('Invalid BanRep policy-rate XML') from error
    expected = {'REF_AREA':'COL','FREQ':'D','MEASURE':'IRCBRM01','UNIT_MEASURE':'PA',
                'ACTIVITY':'_Z','ADJUSTMENT':'_Z','TRANSFORMATION':'_Z','TIME_HORIZ':'_Z','METHODOLOGY':'_Z'}
    values = {}
    for series in root.iterfind('.//{*}Series'):
        key = {v.get('id'):v.get('value') for v in series.findall('{*}SeriesKey/{*}Value')}
        unit = series.find("{*}Attributes/{*}Value[@id='UNIT_MULT']")
        if key != expected or unit is None or unit.get('value') != '0':
            continue
        for obs in series.findall('{*}Obs'):
            status = obs.find("{*}Attributes/{*}Value[@id='OBS_STATUS']")
            period, value = obs.find('{*}ObsDimension'), obs.find('{*}ObsValue')
            if status is None or status.get('value') != 'A' or period is None or value is None:
                continue
            day = date.fromisoformat(period.attrib['value'])
            rate = float(value.attrib['value'])
            if day <= today and math.isfinite(rate) and values.setdefault(day, rate) != rate:
                raise ValueError('Conflicting BanRep daily observations')
    if not values:
        raise ValueError('No dated BanRep daily policy rates')
    return [(day.isoformat(), rate, rate) for day, rate in sorted(values.items())]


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


IL_URL = ('https://edge.boi.org.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/'
          'BR/1.0/MNT_RIB_BOI_D?format=csv&labels=both&lastNObservations=400')
RS_URL = 'https://www.nbs.rs/en/ciljevi-i-funkcije/monetarna-politika/sednica-izvrsnog-odbora/'


def israel(raw, today):
    values = {}
    for row in csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))):
        if (row['SERIES_CODE'], row['FREQ'], row['UNIT_MEASURE'], row['UNIT_MULT']) != ('MNT_RIB_BOI_D', 'D', 'PT', '0'):
            continue
        if not row['OBS_VALUE']:
            continue
        day = date.fromisoformat(row['TIME_PERIOD'])
        rate = float(row['OBS_VALUE'])
        if day <= today and math.isfinite(rate) and values.setdefault(day, rate) != rate:
            raise ValueError('Conflicting Bank of Israel rates')
    if not values:
        raise ValueError('No dated Bank of Israel rate')
    return [(day.isoformat(), rate, rate) for day, rate in sorted(values.items())]


def serbia(raw, today):
    for table in re.findall(r'<table\b[^>]*>(.*?)</table>', raw.decode('utf-8-sig'), re.S | re.I):
        year = re.search(r'<th>\s*(\d{4})\s*</th>\s*<th>\s*Key policy rate', table, re.I)
        if not year:
            continue
        quotes = re.findall(r'<th>\s*(\d{1,2} [A-Za-z]+)\s*</th>\s*'
                            r'<td\b[^>]*data-title="Key policy rate [^"]*"[^>]*>\s*(\d+(?:\.\d+)?)\s*</td>', table, re.I)
        values = []
        for label, value in quotes:
            day = datetime.strptime(f'{label} {year[1]}', '%d %B %Y').date()
            if day <= today:
                values.append((day.isoformat(), float(value), float(value)))
        if values:
            return sorted(values)
    raise ValueError('No published National Bank of Serbia decisions')


TR_URL = 'https://www.tcmb.gov.tr/wps/wcm/connect/EN/TCMB%20EN/MPC/MPC%20Meeting%20Decisions'
IN_URL = 'https://www.rbi.org.in/scripts/'


def turkey(raw, today):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    release = re.search(r'No:\s*\d{4}-\d+\s+([A-Z][a-z]+ \d{1,2}, \d{4})\s+Press Release on Interest Rates', text)
    rate = re.search(r'policy rate\s*\(the one-week repo auction rate\)\s+'
                     r'(?:from \d+(?:\.\d+)? (?:percent )?)?(?:at|to) (\d+(?:\.\d+)?) percent\b', text, re.I)
    if not release or not rate:
        raise ValueError('Unrecognised TCMB one-week repo decision')
    day = datetime.strptime(release[1], '%B %d, %Y').date()
    if day > today:
        raise ValueError('Future TCMB decision')
    return [(day.isoformat(), float(rate[1]), float(rate[1]))]


def india(raw, today):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    dates = re.search(r'Item/Week Ended\s+((?:20\d{2}\s+)+)((?:[A-Z][a-z]+\.?\s+\d{1,2}\s+)+)1\s+2\b', text)
    rates = re.search(r'Policy Repo Rate\s+((?:\d+(?:\.\d+)?\s+)+)Fixed Reverse Repo Rate', text)
    if not dates or not rates:
        raise ValueError('Unrecognised RBI weekly repo table')
    labels = re.findall(r'([A-Z][a-z]+)\.?\s+(\d{1,2})', dates[2])
    values = rates[1].split()
    if len(labels) != len(values):
        raise ValueError('RBI dates and rates do not align')
    month, day = labels[-1]
    end = datetime.strptime(f'{month[:3]} {day} {dates[1].split()[-1]}', '%b %d %Y').date()
    if end > today:
        raise ValueError('Future RBI observation')
    value = float(values[-1])
    return [(end.isoformat(), value, value)]


def india_weekly(download, today):
    friday = today - timedelta(days=(today.weekday()-4) % 7)
    for week in (friday, friday-timedelta(weeks=1)):
        index = IN_URL + f'WSSViewDetail.aspx?TYPE=Basic&PARAM1={week.month}/{week.day}/{week.year}'
        try:
            html = download(index).decode('utf-8-sig')
            report = re.search(r'''href\s*=\s*["']?(WSSView\.aspx\?Id=\d+)["']?\s*>\s*Ratios and Rates\s*</a>''', html, re.I)
            if report:
                url = IN_URL + report[1]
                return url, india(download(url), today)
        except (OSError, ValueError):
            continue
    raise ValueError('No dated RBI weekly policy repo observation')


KR_URL = 'https://www.bok.or.kr/eng/main/main.do'


def korea_current_target(raw):
    """Read the current policy target, not a dated daily observation."""
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    quotes = set(re.findall(r'\bBOK\s+Base\s+Rate\s+(\d+(?:\.\d+)?)\s*%', text, re.I))
    if len(quotes) != 1:
        raise ValueError('Missing or conflicting Bank of Korea target')
    value = float(quotes.pop())
    if not math.isfinite(value) or not 0 <= value <= 30:
        raise ValueError('Invalid Bank of Korea target')
    return value


RS_TARGET = 'https://www.nbs.rs/en/ciljevi-i-funkcije/monetarna-politika/kamatne-stope/index.html'


def serbia_current_target(raw):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    rates = set(re.findall(r'Interest rates in the money market\s+Key policy rate\s+(\d+(?:\.\d+)?)\s*%\s+Deposit facilities', text, re.I))
    if len(rates) != 1:
        raise ValueError('No unique National Bank of Serbia key policy rate')
    return float(rates.pop())


SA_REPO = 'https://www.sama.gov.sa/en-US/MonetaryPolicy/MonetaryPolicyTools/Pages/RepoRate.aspx'


def saudi_repo(raw, today):
    """Read the effective decisions from SAMA's official repo table."""
    html = raw.decode('utf-8-sig')
    table = re.search(r'<table\b[^>]*\bsummary="Official Repo Rate\s*"[^>]*>(.*?)</table>', html, re.I | re.S)
    if not table:
        raise ValueError('Official SAMA repo table missing')
    header, _, body = table[1].partition('</thead>')
    fields = re.findall(r'\bname="([^"]+)"\s+CTXNum=', header)
    if fields[:3] != ['SAMAPublishDate', 'SAMAOfficialRepoRate', 'SAMARateChangePoint']:
        raise ValueError('Unexpected SAMA repo table columns')
    parser = TableRows()
    parser.feed(body)
    rates = {}
    for row in parser.rows:
        if len(row) != len(fields) + 1:
            raise ValueError('Incomplete SAMA repo decision')
        day = datetime.strptime(row[1], '%d/%m/%Y').date()
        rate = float(row[2])
        if day <= today:
            if not math.isfinite(rate) or rates.setdefault(day, rate) != rate:
                raise ValueError('Invalid SAMA repo rate')
    if not rates:
        raise ValueError('No effective SAMA repo decision')
    return [(d.isoformat(), rate, rate) for d, rate in sorted(rates.items())]


HU_TARGET = 'https://www.mnb.hu/en'
NO_POLICY = 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R?format=csv&locale=en&lastNObservations=40'


def hungary_current_target(raw):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    quotes = set(re.findall(r'Central bank base rate (\d{1,2} [A-Za-z]+ \d{4}) '
                            r'(\d+(?:\.\d+)?)\s*% Central bank base rate history', text, re.I))
    if len(quotes) != 1:
        raise ValueError('Missing or conflicting MNB current base rate')
    label, rate = quotes.pop()
    if datetime.strptime(label, '%d %B %Y').date() > date.today():
        raise ValueError('Future MNB effective date')
    return float(rate)


def norway_policy(raw, today):
    observations = {}
    for row in csv.DictReader(io.StringIO(raw.decode('utf-8-sig')), delimiter=';'):
        if tuple(row[k] for k in ('FREQ','INSTRUMENT_TYPE','TENOR','UNIT_MEASURE','COLLECTION')) != (
                'B','KPRA','SD','R','E'):
            continue
        day = date.fromisoformat(row['TIME_PERIOD'])
        rate = float(row['OBS_VALUE'])
        if day <= today:
            if not math.isfinite(rate) or observations.setdefault(day, rate) != rate:
                raise ValueError('Invalid Norges Bank policy observation')
    if not observations:
        raise ValueError('No dated Norges Bank policy observations')
    return [(d.isoformat(), rate, rate) for d, rate in sorted(observations.items())]


AU_CASH = 'https://www.rba.gov.au/statistics/tables/csv/f1-data.csv'
HK_BASE = ('https://api.hkma.gov.hk/public/market-data-and-statistics/'
           'daily-monetary-statistics/daily-figures-interbank-liquidity?pagesize=45')
IN_CURRENT = 'https://www.rbi.org.in/current-rates'
TH_RATES = 'https://www.bot.or.th/en/our-roles/monetary-policy/mpc-publication/policy-interest-rate.html'


def dated_rates(pairs, today):
    values = {}
    for day, value in pairs:
        if day <= today and value not in ('', None):
            rate = float(value)
            if not math.isfinite(rate) or values.setdefault(day, rate) != rate:
                raise ValueError('Invalid or conflicting policy observation')
    if not values:
        raise ValueError('No dated policy observations')
    return [(day.isoformat(), rate, rate) for day, rate in sorted(values.items())]


def australia_cash(raw, today):
    rows = csv.reader(io.StringIO(raw.decode('utf-8-sig')))
    header = next((r for r in rows if r and r[0].strip() == 'Series ID'), [])
    index = header.index('FIRMMCRTD')  # Cash rate target; adjacent rates describe the money market.
    return dated_rates(((datetime.strptime(r[0], '%d-%b-%Y').date(), r[index])
                        for r in rows if len(r) > index and r[0][:1].isdigit()), today)


def hong_kong_base(raw, today):
    data = json.loads(raw)
    try:
        if data['header']['success'] is not True or data['header']['err_code'] != '0000':
            raise ValueError('HKMA base-rate request failed')
        return dated_rates(((date.fromisoformat(r['end_of_date']), r['disc_win_base_rate'])
                            for r in data['result']['records']), today)
    except (KeyError, TypeError) as exc:
        raise ValueError('Malformed HKMA base-rate response') from exc


def india_current(raw, today):
    page = VisibleText()
    page.feed(raw.decode('utf-8-sig'))
    text = ' '.join(' '.join(page.parts).split())
    quotes = set(re.findall(r'Policy Rates Rate Current\s*\(\*?\s*As on '
                            r'([A-Za-z]+ \d{1,2}, \d{4})\)\s*Policy Repo Rate\s+'
                            r'(\d+(?:\.\d+)?)\s*%', text, re.I))
    if len(quotes) != 1:
        raise ValueError('Missing or conflicting dated RBI policy repo rate')
    label, rate = quotes.pop()
    return dated_rates([(datetime.strptime(label, '%B %d, %Y').date(), rate)], today)


def thailand_decisions(raw, today):
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise ValueError('Thai policy workbook reader unavailable') from exc
    book = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    try:
        rows = iter(book.active.values)
        header = next(rows, ())
        day = header.index('Date')
        meeting = header.index('Meeting')
        rate = next((i for i, cell in enumerate(header) if 'Policy rate (%)' in ' '.join(str(cell).split())), None)
        if rate is None:
            raise ValueError('Thai policy rate percent column missing')
        return dated_rates(((r[day].date(), r[rate]) for r in rows if isinstance(r[day], datetime)
                            and r[day].date() >= date(2007, 1, 17) and r[meeting] == 'MPC'), today)
    finally:
        book.close()


def thailand_workbook(download, today):
    page = download(TH_RATES).decode('utf-8-sig')
    prefix = '/content/dam/bot/documents/en/our-roles/monetary-policy/mpc-publication/policy-interest-rate/'
    links = set(re.findall(r'href=["\'](' + re.escape(prefix) + r'table-mpc-[\w.-]+\.xlsx)["\']', page))
    if len(links) != 1:
        raise ValueError('Missing or ambiguous BOT policy workbook')
    url = urljoin(TH_RATES, links.pop())
    return url, thailand_decisions(download(url), today)
