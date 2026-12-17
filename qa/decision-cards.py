"""Verify country cards against the global table and the published policy data.

For a scheduled rebuild, pass --built-after with the UTC trigger timestamp.
Pass --at to reproduce a time-zone boundary independently of the system clock.
"""
import argparse
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright
from capture import serve_local

COUNTRIES = ('Mexico', 'Sweden', 'Czech Republic', 'Colombia', 'Russia')


def next_day(calendar, instant):
    local = instant.astimezone(ZoneInfo(calendar['timeZone']))
    today = local.date().isoformat()
    time = calendar.get('releaseTime')
    return next((day for day in calendar['dates']
                 if day > today or (day == today and (not time or local.strftime('%H:%M') < time))), None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', default='https://world-rates-nu.vercel.app')
    parser.add_argument('--dist', type=Path)
    parser.add_argument('--chromium')
    parser.add_argument('--at', type=datetime.fromisoformat)
    parser.add_argument('--built-after', type=datetime.fromisoformat)
    parser.add_argument('--viewer', default='America/Los_Angeles')
    args = parser.parse_args()
    instant = args.at or datetime.now(timezone.utc)
    if instant.tzinfo is None or (args.built_after and args.built_after.tzinfo is None):
        parser.error('Include a time-zone offset for each timestamp.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium, args=['--no-sandbox', '--disable-gpu'])
        context = browser.new_context(timezone_id=args.viewer)
        if args.dist:
            context.route('**/*', lambda route: serve_local(route, args.dist.resolve()))
        page = context.new_page()
        page.clock.set_fixed_time(instant)
        origin = args.origin.rstrip('/')
        page.goto(origin+'/central-bank-rates/', wait_until='domcontentloaded')
        def data(file):
            return page.evaluate("""async path => {
                const response = await fetch(path, {cache:'no-store'});
                if (!response.ok) throw Error(path+' '+response.status);
                return response.json();
            }""", '/'+file+'.json')
        if args.built_after:
            built = datetime.fromisoformat(data('monitor-coverage')['refresh']['checkedAt'])
            if built <= args.built_after:
                raise RuntimeError('Production still serves the build checked at '+built.isoformat())
            print('Published build checked at', built.isoformat())
        policies = data('policy')
        for country in COUNTRIES:
            calendar = policies[country]['decisionCalendar']
            day = next_day(calendar, instant)
            value = page.locator(f'tr:has(td[data-value="{country}"]) td:last-child')
            expect(value).to_have_attribute('data-value',day or '')
            profile = context.new_page()
            profile.clock.set_fixed_time(instant)
            slug = country.lower().replace(' ', '-')
            profile.goto(origin+'/country/'+slug+'/', wait_until='domcontentloaded')
            notes = profile.locator('.us-rate-notes')
            expect(notes).to_be_visible()
            link = notes.locator('p').filter(has_text='Next policy decision').locator('a')
            if day:
                source = calendar.get('sourcesByYear', {}).get(day[:4], calendar['url'])
                expect(link).to_have_text(day)
                expect(link).to_be_visible()
                expect(link).to_have_attribute('href',source)
                expect(value.locator('a')).to_have_attribute('href',source)
            else:
                expect(link).to_have_count(0)
                expect(value).to_contain_text('Date unavailable')
            print(country, day or 'Date unavailable', '· card and table matched')
            profile.close()
        browser.close()


if __name__ == '__main__':
    main()
