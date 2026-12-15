"""Historical forecasts selected before the reference period began."""
import io
import math
from urllib.request import urlopen

SPF = 'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/median-forecasts'
WORKBOOKS = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/historical-data/'
WEO = 'https://data.imf.org/-/media/iData/External-Storage/Documents/D2AC2BB4C12C4A8CB2B6DAF1159263EB/en/WEOhistorical.xlsx'


def workbook(url):
    from openpyxl import load_workbook
    with urlopen(url, timeout=40) as response:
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


def forecasts(provider, year):
    result = {}
    if provider == 'weo':
        book = workbook(WEO)
        try:
            for sheet, metric in [('ngdp_rpch','gdp'),('pcpi_pch','cpi')]:
                rows = iter(book[sheet].values)
                headers = next(rows)
                columns = {y:headers.index(f'F{y-1}{sheet}') for y in range(year-8,year+1)
                           if f'F{y-1}{sheet}' in headers}
                for row in rows:
                    iso, y = row[2:4]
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
