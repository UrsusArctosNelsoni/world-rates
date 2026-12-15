"""Release benchmarks and current full-year projections for growth and inflation."""
import csv
import io
import math
import re
from xml.etree import ElementTree
from urllib.request import Request, urlopen

SPF = 'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/median-forecasts'
WORKBOOKS = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/historical-data/'
WEO = 'https://data.imf.org/-/media/iData/External-Storage/Documents/D2AC2BB4C12C4A8CB2B6DAF1159263EB/en/WEOhistorical.xlsx'


def outlook_request(url):
    return Request(url, headers={'User-Agent':'WorldRates/1.0','Accept':'*/*'})


def workbook(url):
    from openpyxl import load_workbook
    with urlopen(outlook_request(url), timeout=40) as response:
        raw = response.read(20_000_001)
    if len(raw) > 20_000_000:
        raise ValueError('Forecast workbook exceeded size limit')
    return load_workbook(io.BytesIO(raw), read_only=True, data_only=True)


def survey_rows(rows, column, year):
    headings = next(rows)
    i = headings.index(column)
    result = {}
    for row in rows:
        y, q = row[:2]
        raw = row[i]
        if type(y) not in (int, float) or y < year-8 or q not in (1,2,3,4):
            continue
        if type(raw) not in (int,float) or not math.isfinite(raw) or raw <= -100:
            continue
        target = f'{int(y)+(q==4)}-Q{int(q)%4+1}'
        result[target] = [round(100*((1+raw/100)**0.25-1),6), f'{int(y)}-Q{int(q)}']
    return result


OECD = 'https://sdmx.oecd.org/public/rest/v1'
OUTLOOK = 'https://www.oecd.org/en/publications/oecd-economic-outlook_16097408.html'


def weo_estimate_columns(headers, sheet, year):
    # Newest published edition first, including the previous autumn at year rollover.
    return [(headers.index(key), f'{season} {edition}') for edition in (year, year-1)
            for prefix, season in [('F','Fall'),('S','Spring')]
            if (key := f'{prefix}{edition}{sheet}') in headers]


def newest_estimate(candidates):
    def edition(item):
        vintage = item[-1]
        number = re.search(r'\d+', vintage)
        return (int(number[0]) if number else 0, vintage.startswith('Fall'))
    return max((item for item in candidates if item is not None), key=edition, default=None)


def consumption_estimates(year):
    url = f'{OECD}/data/OECD.ECO.MAD,DSD_EO@DF_EO,/.PCP_YTYPCT.A?startPeriod={year}&endPeriod={year}&format=csvfile'
    with urlopen(outlook_request(url), timeout=30) as response:
        rows = list(csv.DictReader(io.StringIO(response.read(1_000_000).decode('utf-8-sig'))))
    return oecd_estimate_rows(rows, year, outlook_vintage(rows))


def outlook_vintage(rows):
    version = re.fullmatch(r'OECD\.ECO\.MAD:DSD_EO@DF_EO\(([\d.]+)\)', rows[0]['DATAFLOW'] if rows else '')
    if not version:
        raise ValueError('Missing OECD outlook edition')
    with urlopen(outlook_request(f'{OECD}/dataflow/OECD.ECO.MAD/DSD_EO@DF_EO/{version[1]}'), timeout=30) as response:
        flow = ElementTree.fromstring(response.read(2_000_000)).find('.//{*}Dataflow')
    vintage = next(n.text for n in flow.findall('{*}Name') if n.get('{http://www.w3.org/XML/1998/namespace}lang')=='en')
    descriptions = [n.text or '' for n in flow.findall('{*}Description') if n.get('{http://www.w3.org/XML/1998/namespace}lang')=='en']
    if descriptions:
        month = re.match(r'([A-Z][a-z]+ [0-9]{4})\s*[-–]', re.sub(r'<[^>]+>','',descriptions[0]).strip())
        if month:
            vintage += ' · '+month[1]
    return vintage



def oecd_estimate_rows(rows, year, vintage):
    result = {}
    for row in rows:
        if (row['MEASURE'],row['FREQ'],row['TIME_PERIOD'],row['UNIT_MEASURE']) != ('PCP_YTYPCT','A',str(year),'GR'):
            continue
        try:
            growth = float(row['OBS_VALUE'])
        except (ValueError,TypeError):
            continue
        if math.isfinite(growth):
            result[row['REF_AREA'],'consumption','estimate'] = {str(year): [round(growth,6),vintage]}
    return result


def quarterly_outlook_rows(rows, year, vintage):
    indicators = {'GDPV':('gdp','XDC'),'CPI':('cpi','IX'),'PCP':('consumption','GR')}
    levels = {}
    for row in rows:
        indicator = indicators.get(row['MEASURE'])
        if not indicator or row['UNIT_MEASURE']!=indicator[1] or row['FREQ']!='Q':
            continue
        period = re.fullmatch(r'(\d{4})-Q([1-4])',row['TIME_PERIOD'])
        try:
            value = float(row['OBS_VALUE'])
        except (ValueError,TypeError):
            continue
        if period and math.isfinite(value) and value>0:
            n = int(period[1])*4+int(period[2])-1
            levels.setdefault((row['REF_AREA'],indicator[0],'quarter_outlook'),{})[n] = value
    outlook = {}
    for key, points in levels.items():
        for n, value in points.items():
            if n//4<year or n-1 not in points:
                continue
            growth = round(100*(value/points[n-1]-1),6)
            yoy = round(100*(value/points[n-4]-1),6) if n-4 in points else None
            outlook.setdefault(key,{})[f'{n//4}-Q{n%4+1}'] = [growth,yoy,vintage]
    return outlook


def forecasts(provider, year):
    result = {}
    if provider == 'oecd_quarters':
        url = f'{OECD}/data/OECD.ECO.MAD,DSD_EO@DF_EO,/.GDPV+CPI+PCP.Q?startPeriod={year-1}-Q1&endPeriod={year+1}-Q4&format=csvfile'
        with urlopen(outlook_request(url),timeout=30) as response:
            rows = list(csv.DictReader(io.StringIO(response.read(4_000_000).decode('utf-8-sig'))))
        return quarterly_outlook_rows(rows,year,outlook_vintage(rows))
    if provider == 'oecd':
        return consumption_estimates(year)
    if provider == 'weo':
        book = workbook(WEO)
        try:
            for sheet, metric in [('ngdp_rpch','gdp'),('pcpi_pch','cpi')]:
                rows = iter(book[sheet].values)
                headers = next(rows)
                columns = {y:headers.index(f'F{y-1}{sheet}') for y in range(year-8,year+1)
                           if f'F{y-1}{sheet}' in headers}
                editions = weo_estimate_columns(headers,sheet,year)
                for row in rows:
                    iso, y = row[2:4]
                    if iso and y == year:
                        for i, vintage in editions:
                            v = row[i]
                            if type(v) in (int,float) and math.isfinite(v):
                                result[iso,metric,'estimate'] = {str(year):[round(v,6),vintage]}
                                break
                    if not iso or y not in columns:
                        continue
                    value = row[columns[y]]
                    if type(value) in (int,float) and math.isfinite(value):
                        result.setdefault((iso,metric,'annual'),{})[str(y)] = [round(value,6),f'Fall {y-1}']
        finally:
            book.close()
    else:
        growth = provider == 'spf_gdp'
        book = workbook(WORKBOOKS+('medianGrowth.xlsx' if growth else 'medianLevel.xlsx'))
        try:
            for sheet,metric,column in ([('RGDP','gdp','drgdp3')] if growth else
                                         [('CPI','cpi','CPI3'),('PCE','consumption','PCE3')]):
                result['USA',metric,'quarterly'] = survey_rows(iter(book[sheet].values),column,year)
        finally:
            book.close()
    return result
