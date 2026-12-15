"""Capture one instance of each app page family using Playwright.

python -m pip install playwright
python -m playwright install chromium
python qa/capture.py --dist dist --out /tmp/world-rates-captures
"""
import argparse
import json
from html import escape
from pathlib import Path
from urllib.parse import urlsplit, unquote

from playwright.sync_api import sync_playwright

ROUTES = {
    'overview': '/',
    'inversions': '/inverted-yield-curves/',
    'spreads': '/spread-historical-data/',
    'ratings': '/world-credit-ratings/',
    'policy': '/central-bank-rates/',
    'cds': '/sovereign-cds/',
    'news': '/latest-news/',
    'country': '/country/united-states/',
    'yield-history': '/bond-historical-data/united-states/10-years/',
    'spread-history': '/spread/canada-10-years-vs-united-states-10-years/',
    'comparison': '/country-comparison/canada-vs-united-states/',
    'rating-history': '/credit-rating/united-states/',
    'cds-history': '/cds-historical-data/united-states/5-years/',
    'forecast': '/bond-forecast/united-states/10-years/',
    'connections': '/connections/',
    'explorer': '/explorer.html',
    'glossary': '/glossary/',
    'treasury-guide': '/10-year-treasury-yield/',
    'bond-guide': '/bonds-definition/',
    'government-bond-guide': '/government-bonds-definition/',
    'country-index': '/country-detail/',
    'rating-index': '/credit-rating/',
    'forecast-index': '/bond-forecast/',
    'yield-history-index': '/bond-historical-data/',
    'comparison-index': '/country-comparison/',
    'cds-history-index': '/cds-historical-data/',
    'fractional-us-history': '/bond-historical-data/united-states/0.25-years/',
    'three-month-us-history': '/bond-historical-data/united-states/3-months/',
    'terms': '/terms-privacy-policy/',
    'app-privacy': '/app-privacy-policy/',
    'author': '/author/admin/',
}
VIEWPORTS = {'desktop': (1440, 950), 'mobile': (390, 844)}
SNAPSHOT = """() => {
  const rect = el => {
    if (!el) return null;
    const {x,y,width,height} = el.getBoundingClientRect();
    return [x,y,width,height].map(Math.round);
  };
  return {
    title: document.title,
    heading: document.querySelector('h1')?.innerText,
    headingBox: rect(document.querySelector('h1')),
    firstTableBox: rect(document.querySelector('table')),
    firstChartBox: rect(document.querySelector('main svg')),
    tableRows: [...document.querySelectorAll('table')].map(t => t.rows.length),
    charts: document.querySelectorAll('main svg').length,
    sections: [...document.querySelectorAll('h2')].map(el=>el.innerText),
    linkedRoutes: [...new Set([...document.querySelectorAll('a[href]')]
        .map(a=>new URL(a.getAttribute('href'), location.href))
        .filter(u=>u.origin===location.origin && !u.hash)
        .map(u=>u.pathname))].sort(),
    pageHeight: document.documentElement.scrollHeight,
    pageWidth: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }
}"""


def serve_local(route, root):
    path = (root / unquote(urlsplit(route.request.url).path).lstrip('/')).resolve()
    if not path.is_relative_to(root):
        return route.fulfill(status=403)
    if path.is_dir() and (path / 'index.html').is_file():
        path = path / 'index.html'
    detail = path.relative_to(root).parts[:1] in [('bond-historical-data',), ('bond-forecast',), ('spread',)]
    if not path.is_file() and (not path.suffix or detail):
        path = root / 'index.html'
    if not path.is_file():
        return route.fulfill(status=404)
    return route.fulfill(path=path)


def capture(context, origin, out, viewport_name, width, routes):
    records = []
    for name, route in routes.items():
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('response', lambda res: errors.append(f'HTTP {res.status}: {res.url}')
                if res.status >= 400 and res.url.startswith(origin) else None)
        record = dict(name=name, route=route, viewportName=viewport_name, errors=errors)
        try:
            page.goto(origin + route, wait_until='networkidle', timeout=30000)
            page.locator('h1').first.wait_for(timeout=5000)
            record.update(page.evaluate(SNAPSHOT))
            if record['pageWidth'] > width:
                errors.append('Page overflows viewport horizontally')
            if record['heading'] == 'Page unavailable':
                errors.append('Unexpected route fallback')
            for suffix, full in [('full', True), ('viewport', False)]:
                file = f'{viewport_name}-{name}-{suffix}.jpg'
                page.screenshot(path=out / file, full_page=full, type='jpeg', quality=75,
                                animations='disabled', timeout=20000)
                record[suffix] = file
        except Exception as error:
            errors.append(str(error))
        finally:
            page.close()
        records.append(record)
    return records


def write_gallery(out, records):
    cards = []
    for record in records:
        name = escape(record['name'])
        viewport = escape(record['viewportName'])
        if 'viewport' in record and 'full' in record:
            image = (f'<a href="{escape(record["full"])}"><img loading="lazy" '
                     f'src="{escape(record["viewport"])}" alt="{name}, {viewport}"></a>')
        else:
            image = '<p>Screenshot missing</p>'
        path = escape(record['route'])
        issues = escape(' · '.join(record['errors']))
        cards.append(f'<article><h2>{name} · {viewport}</h2>{image}<p>{path}</p><p>{issues}</p></article>')
    (out / 'index.html').write_text(
        '<!doctype html><html lang="en"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<title>World Rates app screenshots</title><style>'
        'body{font:16px system-ui;margin:2rem}main{display:grid;gap:1rem;'
        'grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr))}'
        'h2{font-size:1rem}img{width:100%;height:220px;object-fit:contain;object-position:top left}'
        'input{padding:.6rem;width:min(28rem,90%)}p{overflow-wrap:anywhere}</style>'
        '<h1>World Rates app screenshots</h1><p>Select an image to inspect its full page.</p>'
        '<label>Find a view <input type="search" id="find"></label><main>'
        + ''.join(cards) + '</main><script>'
        'document.querySelector("#find").oninput=e=>document.querySelectorAll("article")'
        '.forEach(a=>a.hidden=!a.textContent.toLowerCase().includes(e.target.value.toLowerCase()));'
        '</script></html>', encoding='utf-8')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, default=Path('dist'))
    parser.add_argument('--origin', help='Capture hosted app instead of local dist')
    parser.add_argument('--out', type=Path, required=True, help='Private output directory')
    parser.add_argument('--country', action='append', default=[], metavar='SLUG',
                        help='Also capture a country with verified provider coverage')
    parser.add_argument('--chromium', help='Optional path to an existing Chromium binary')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    root = args.dist.resolve()
    if not args.origin and not (root / 'index.html').is_file():
        parser.error(f'Build output missing at {root}')
    origin = args.origin.rstrip('/') if args.origin else 'http://preview.test'
    routes = dict(ROUTES)
    for slug in args.country:
        if not slug or not all(char.isascii() and (char.isalpha() or char == '-') for char in slug):
            parser.error(f'Invalid country slug: {slug}')
        routes[f'country-{slug}'] = f'/country/{slug}/'
    records = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        for name, (width, height) in VIEWPORTS.items():
            ctx = browser.new_context(viewport={'width': width, 'height': height},
                                      device_scale_factor=1, reduced_motion='reduce')
            if not args.origin:
                ctx.route(origin + '/**', lambda route: serve_local(route, root))
            records.extend(capture(ctx, origin, args.out, name, width, routes))
            ctx.close()
        browser.close()
    (args.out / 'coverage.json').write_text(json.dumps(records, indent=2))
    write_gallery(args.out, records)
    failures = [r for r in records if r['errors']]
    print(f'{len(records)} route/viewport combinations; {len(failures)} with errors')
    for r in failures:
        print(r['viewportName'], r['name'], r['errors'])
    return bool(failures)


if __name__ == '__main__':
    raise SystemExit(main())
