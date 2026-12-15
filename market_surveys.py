"""Read full-year GDP consensus directly from published economist surveys."""
import io
import json
import re
from datetime import date
from pathlib import Path
from urllib.parse import quote, urljoin
from urllib.request import Request, urlopen

BANXICO = ('https://www.banxico.org.mx/publicaciones-y-prensa/encuestas-sobre-las-expectativas-'
           'de-los-especialis/encuestas-expectativas-del-se.html')
PHILLY = ('https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/'
          'survey-of-professional-forecasters/')
MONTHS = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split()


def download(url):
    with urlopen(Request(url,headers={'User-Agent':'WorldRates/1.0'}),timeout=15) as response:
        data = response.read(8_000_001)
    if len(data)>8_000_000:
        raise ValueError('Invalid survey size')
    return data


def mexico(saved):
    from pypdf import PdfReader
    index = download(BANXICO).decode('latin1')
    link = re.search(r'<a\s+href="([^"]+/\{[\da-f-]+\}\.pdf)"\s+aria-label="Texto completo de Encuesta sobre las expectativas[^"]*?:\s*([a-z]+)\s+(\d{4})"',index,re.I)
    if not link:
        raise ValueError('Unrecognized survey index')
    url = urljoin(BANXICO,quote(link[1], safe='/'))
    if saved.get('annual',{}).get('url') == url and saved.get('quarterly',{}).get('url') == url:
        return saved
    vintage = date(int(link[3]),MONTHS.index(link[2].lower())+1,1).strftime('%B %Y')
    reader = PdfReader(io.BytesIO(download(url)))
    annual, quarters = {}, {}
    for page in reader.pages:
        plain = page.extract_text() or ''
        if 'Cuadro 6.' in plain and 'Pronósticos de la variación del PIB' in plain:
            table = page.extract_text(extraction_mode='layout')
            for y,median in re.findall(r'Para (\d{4})\s+[-\d.]+\s+[-\d.]+\s+[-\d.]+\s+(-?\d+\.\d+)',table):
                annual[y] = [float(median),vintage]
        if 'trimestral con ajuste estacional del PIB de' in plain:
            table = page.extract_text(extraction_mode='layout')
            for y,q,values in re.findall(r'trimestral con ajuste estacional del PIB de\s+(\d{4})-\s*(IV|III|II|I)\s*\n[^\n]*\n\s*Mediana([^\n]+)',table):
                value = values.split()[-1]
                if re.fullmatch(r'-?\d+(?:\.\d+)?',value):
                    quarters[y+'-Q'+str(['I','II','III','IV'].index(q)+1)] = [float(value),vintage]
    if link[3] not in annual or not quarters:
        raise ValueError('Incomplete GDP survey tables')
    return {freq:dict(source='Banco de México survey of private-sector economists (median)',url=url,values=data)
            for freq,data in [('annual',annual),('quarterly',quarters)]}


def us_annual(today):
    from pypdf import PdfReader
    current_q = (today.month-1)//3+1
    for ordinal in (today.year*4+current_q-1,today.year*4+current_q-2):
        year,q = divmod(ordinal,4)
        url = f'{PHILLY}{year}/spfQ{q+1}{year%100:02d}.pdf'
        try:
            text = PdfReader(io.BytesIO(download(url))).pages[0].extract_text(extraction_mode='layout')
            table = re.split(r'Annual data \(projections are based on annual\s*-average levels\):',text,maxsplit=1)[1]
            values = {y:[float(v),f'{year}-Q{q+1}'] for y,v in
                      re.findall(r'^\s*(\d{4})\s+(?:-?\d+\.\d+|N\.A\.)\s+(-?\d+\.\d+)',table,re.M)}
            if str(today.year) in values:
                return {'annual':dict(source='Philadelphia Fed Survey of Professional Forecasters',
                                      url=url,values=values)}
        except (ValueError,IndexError,OSError):
            continue
    raise ValueError('No full-year GDP forecast located')


def surveys(today):
    data = json.loads(Path(__file__).with_name('data').joinpath('market-surveys.json').read_text())
    for iso, read in [('MEX',lambda:mexico(data.get('MEX',{}).get('gdp',{}))),('USA',lambda:us_annual(today))]:
        try:
            data[iso] = {'gdp':read()}
        except Exception as exc:
            print(f'GDP survey · {iso}: {exc}',flush=True)
    return data
