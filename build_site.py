"""Build a dependency-free site for Vercel or any static HTTP server."""
import csv
import io
import json
import shutil
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from urllib.request import urlopen
from refresh import main as refresh

ROOT = Path(__file__).resolve().parent
US = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFEDTARL,DFEDTARU'
CA = 'https://www.bankofcanada.ca/valet/observations/V39079/json?recent=120'

def policy(country):
    url = US if country == 'United States' else CA
    try:
        with urlopen(url, timeout=40) as response:
            raw = response.read().decode('utf-8-sig')
        if country == 'United States':
            rows = [(r['observation_date'], float(r['DFEDTARL']), float(r['DFEDTARU'])) for r in csv.DictReader(io.StringIO(raw)) if r['DFEDTARL'] not in ('','.','NA') and r['DFEDTARU'] not in ('','.','NA')]
        else:
            rows = [(r['d'], float(r['V39079']['v']), float(r['V39079']['v'])) for r in json.loads(raw)['observations'] if r.get('V39079',{}).get('v')]
        rows = sorted(r for r in rows if r[0] <= date.today().isoformat())[-120:]
        return {'url':url,'rows':rows}
    except (OSError,ValueError,KeyError,TypeError) as error:
        print(country, 'policy rate unavailable:', error)
        return {'url':url,'rows':[]}

if __name__ == '__main__':
    refresh()
    dist = ROOT/'dist'
    shutil.copytree(ROOT/'web', dist, dirs_exist_ok=True)
    shutil.copy(ROOT/'preview.html',dist/'explorer.html')
    shutil.copy(ROOT/'observations.json',dist/'yields.json')
    shutil.copy(ROOT/'audit/data-map.md',dist/'connections.md')
    countries = ['United States','Canada']
    with ThreadPoolExecutor(2) as pool:
        rates = dict(zip(countries,pool.map(policy,countries)))
    (dist/'policy.json').write_text(json.dumps(rates))
