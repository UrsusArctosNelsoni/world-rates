"""Exercise the rebuilt app's representative read-only controls and save evidence."""
from urllib.parse import unquote
import argparse
import json
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright
from capture import serve_local


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--chromium')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    root = args.dist.resolve()
    origin = 'http://preview.test'
    results = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium)
        page = browser.new_page(viewport={'width': 1440, 'height': 950})
        page.set_default_timeout(7000)
        page.route(origin + '/**', lambda r: serve_local(r, root))

        def visit(path):
            page.goto(origin + path, wait_until='networkidle')
            page.locator('h1').wait_for()

        def verify(label, action):
            try:
                evidence = action()
                filename = f'state-{len(results):02d}.jpg'
                page.screenshot(path=args.out / filename, type='jpeg', quality=78)
                results.append(dict(control=label, evidence=evidence, screenshot=filename, path=page.url))
            except Exception as exc:
                results.append(dict(control=label, error=str(exc), path=page.url))

        visit('/')
        def zoom():
            layer = page.locator('.map-layer')
            before = layer.get_attribute('transform')
            page.get_by_role('button', name='Zoom in').click()
            after = layer.get_attribute('transform')
            assert before != after
            return after
        verify('World map zoom', zoom)

        def map_tip():
            item = page.locator('a[data-map-label^="Canada"]').first
            item.focus()
            tip = page.get_by_role('tooltip')
            assert tip.is_visible() and 'Canada' in tip.inner_text()
            return tip.inner_text()
        verify('Map country tooltip', map_tip)

        def chart_menu():
            page.get_by_role('button', name='Chart context menu').first.click()
            assert page.get_by_role('button', name='Download SVG vector image').is_visible()
            return 'Chart export menu opened'
        verify('World map menu', chart_menu)
        page.keyboard.press('Escape')

        def sort():
            header = page.locator('table thead button[data-sort="0"]').first
            header.click()
            first = page.locator('table tbody tr').first.inner_text()
            header.click()
            second = page.locator('table tbody tr').first.inner_text()
            assert first != second
            return [first, second]
        verify('Country sort reverses row order', sort)

        visit('/country/united-states/')
        def legend():
            chart = page.locator('.detail-chart').first
            overlay = chart.get_by_role('button', name='1M ago', exact=True)
            count = chart.locator('.dc-plot path').count()
            overlay.click()
            assert overlay.get_attribute('aria-pressed') == 'false'
            lines = chart.locator('.dc-plot path').count()
            assert lines == count - 1
            return [count, lines]
        verify('Country curve legend hides series', legend)

        def plot_tip():
            chart = page.locator('.dc-plot').first
            chart.focus()
            page.keyboard.press('ArrowRight')
            tip = page.get_by_role('tooltip')
            assert tip.is_visible()
            text = tip.inner_text()
            assert '%' in text
            rows = tip.locator('.chart-hover-row')
            assert rows.count() > 0
            assert rows.locator('.chart-hover-swatch').count() == rows.count()
            assert all(c != 'rgba(0, 0, 0, 0)' for c in rows.locator('i').evaluate_all('(dots) => dots.map(dot => getComputedStyle(dot).backgroundColor)'))
            return text
        verify('Maturity observation tooltip', plot_tip)

        visit('/bond-historical-data/united-states/10-years/')
        def ranges():
            page.locator('.dc-ranges').get_by_role('button', name='All', exact=True).click()
            first = page.get_by_label('From', exact=True).first
            all_start = first.input_value()
            page.locator('.dc-ranges').get_by_role('button', name='1m', exact=True).click()
            month_start = first.input_value()
            assert month_start > all_start
            return [all_start, month_start]
        verify('Preset changes displayed date range', ranges)

        def custom():
            start = page.get_by_label('From', exact=True).first
            end = page.get_by_label('To', exact=True).first
            chosen = date.fromisoformat(end.input_value()) - timedelta(days=12)
            start.fill(chosen.isoformat())
            start.press('Enter')
            assert start.input_value() == chosen.isoformat()
            note = page.locator('.dc-chart-note').first.inner_text()
            assert 'observations' in note
            return note
        verify('Custom date window', custom)

        def drag():
            slider = page.get_by_role('slider', name='Navigator start')
            first = page.get_by_label('From', exact=True).first
            before = first.input_value()
            slider.focus()
            slider.press('ArrowLeft')
            after = first.input_value()
            assert before != after
            return [before, after]
        verify('Date navigator changes selected interval', drag)

        visit('/world-credit-ratings/')
        def agency():
            page.get_by_role('button', name='Fitch', exact=True).first.click()
            title = page.locator('[data-map-title]').inner_text()
            assert 'Fitch' in title
            return title
        verify('Ratings agency switch', agency)

        visit('/world-rates.html?view=/country/united-states/')
        def us_profile():
            assert page.locator('.us-rates').is_visible() and page.locator('.us-curve').is_visible()
            assert page.locator('.us-disclosure[open]').count() == 0
            page.get_by_role('link', name='Yields by maturity ↓').click()
            assert page.locator('#us-maturities').get_attribute('open') is not None
            return page.locator('.us-quotes').inner_text()
        verify('U.S. profile snapshot and maturity disclosure', us_profile)

        for slug, label in [('germany', 'Germany'), ('mexico', 'Mexico'), ('bahamas', 'Bahamas'), ('afghanistan', 'Afghanistan')]:
            visit('/world-rates.html?view=/country/'+slug+'/')
            def country_profile():
                heading = page.locator('.us-header h1')
                heading.wait_for()
                assert label in heading.inner_text()
                assert page.locator('.us-disclosure[open]').count() == 0
                page.locator('.us-metric').first.wait_for()
                cards = page.locator('.us-metric')
                assert 1 <= cards.count() <= 4
                assert cards.locator('strong').count() == cards.count()
                if slug == 'mexico':
                    assert page.locator('#profile-benchmark .dc-plot svg').is_visible()
                if slug == 'bahamas':
                    assert page.locator('.us-curve').count() == 0
                    assert page.locator('#us-economy').is_visible()
                assert '/economic-environment/'+slug+'/' in unquote(page.get_by_role('link', name='All indicators').get_attribute('href'))
                sections = page.locator('.rate-subnav')
                sections.get_by_role('link', name='FX pressure', exact=True).click()
                assert sections.locator('[aria-current]').inner_text() == 'FX pressure'
                monitor = page.locator('#fx-pressure')
                monitor.locator('.fx-dial').wait_for()
                assert monitor.locator('.fx-dial').count() == 1
                assert monitor.locator('.fx-horizon h4').all_text_contents() == ['Short term · 1–4 weeks', 'Medium term · 3–6 months']
                assert page.locator('#market').input_value() == slug
                return heading.inner_text()
            verify(label+' country snapshot and economic link', country_profile)

        visit('/world-rates.html?view=/country/canada/')
        def country_prefix():
            picker = page.get_by_role('combobox', name='Select a country')
            picker.fill('m')
            matches = page.get_by_role('listbox').get_by_role('option')
            assert matches.count() > 1
            picker.press_sequentially('e')
            assert matches.first.inner_text().endswith('Mexico')
            assert page.locator('#market').input_value() == 'canada'
            picker.press('Escape')
            assert picker.input_value().endswith('Canada')
            picker.fill('me')
            picker.press('Enter')
            page.wait_for_url('**/*mexico*')
            return page.url
        verify('Country prefix search and keyboard selection', country_prefix)

        visit('/world-rates.html?view=/economic-environment/&econView=heatmap')
        def heatmap_search():
            picker = page.get_by_role('combobox', name='Find country', exact=True)
            picker.fill('sudan')
            options = page.get_by_role('listbox', name='Find country').get_by_role('option')
            assert 'Sudan' in options.all_text_contents() and 'South Sudan' in options.all_text_contents()
            assert options.filter(has_text='South Sudan').locator('.flag-SS').is_visible()
            picker.press('Enter')
            rows = page.locator('.hm-scroll tbody th')
            assert rows.all_text_contents() == ['Sudan']
            assert picker.locator('..').locator('.country-input-flag .flag-SD').is_visible()
            picker.fill('no such country')
            assert picker.locator('..').locator('.country-input-flag .flag').count() == 0
            assert page.get_by_text('No matching countries', exact=True).is_visible()
            picker.fill('')
            picker.press('Escape')
            assert rows.count() > 100
            return 'Suggestions, exact selection, no matches and clear'
        verify('Heatmap country search', heatmap_search)

        visit('/world-rates.html?view=/economic-environment/mexico/&econView=table')
        def field_help():
            row = page.locator('tr[data-account="current_account"]')
            button = row.get_by_role('button', name='About Current account balance', exact=True)
            button.hover()
            tip = page.get_by_role('tooltip').filter(has_text='net current transfers')
            tip.wait_for()
            assert row.locator('[data-disclose]').get_attribute('aria-expanded') == 'false'
            page.keyboard.press('Escape')
            tip.wait_for(state='hidden')
            button.focus()
            tip.wait_for()
            return tip.inner_text()
        verify('Country table field help and disclosure independence', field_help)

        page.set_viewport_size({'width':390, 'height':844})
        visit('/')
        def mobile():
            menu = page.locator('#menu')
            menu.click()
            assert menu.get_attribute('aria-expanded') == 'true'
            assert page.locator('#nav').is_visible()
            return page.locator('#nav').inner_text()
        verify('Mobile header menu', mobile)
        page.keyboard.press('Escape')
        if page.locator('#menu').get_attribute('aria-expanded') != 'false':
            results.append(dict(control='Mobile menu dismissal', error='Escape did not close menu'))
        browser.close()

    (args.out/'interactions.json').write_text(json.dumps(results, indent=2))
    failures = [r for r in results if 'error' in r]
    print(f'{len(results)} interaction checks; {len(failures)} failed')
    for result in failures:
        print(result['control'], result['error'])
    return bool(failures)


if __name__ == '__main__':
    raise SystemExit(main())
