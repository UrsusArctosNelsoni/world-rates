"""Build a dependency-free site for Vercel or any static HTTP server."""
from datetime import datetime, timezone
import json
import shutil
from pathlib import Path
import bond_market_snapshot
from credit_sources import build_credit
from decision_calendars import attach_calendars
from economy_build import build_economy
from ecb_benchmarks import attach_benchmarks
from economy_health import build_health
from economy_dashboards import build_dashboards
from fitted_curves import build as build_fitted_curves
from global_fx import build_global_fx
from macro_comparisons import build as build_macro_comparisons
from quarterly_macro import build as build_quarterly_macro
from peer_markets import build_peer_markets
from mexico_fx import build_mexico_fx
from country_news import build_country_news
from news_feeds import build_news
from public_ratings import refresh_public
from refresh_audit import build_refresh_audit
from sources import MARKETS
from policy_sources import policy_snapshot
from refresh import main as refresh

ROOT = Path(__file__).resolve().parent
if __name__ == '__main__':
    refresh()
    dist = ROOT/'dist'
    shutil.copytree(ROOT/'web', dist, dirs_exist_ok=True, ignore=shutil.ignore_patterns('review'))
    news = build_news(dist / 'news.json')
    build_fitted_curves(dist/'sovereign-fits.json')
    shutil.copy(dist/'index.html', dist/'world-rates.html')
    (dist/'explorer.html').unlink(missing_ok=True)
    if (dist/'review').exists():
        shutil.rmtree(dist/'review')
    snapshot = bond_market_snapshot.build(dist)
    yields = json.loads((ROOT/'observations.json').read_text())
    shutil.copy(ROOT/'audit/data-map.md',dist/'connections.md')
    policy_file = dist/'policy.json'
    previous = json.loads(policy_file.read_text()) if policy_file.exists() else {}
    policy_checks = {}
    rates = policy_snapshot(previous, checks=policy_checks)
    attach_calendars(rates)
    credit_file = dist/'credit.json'
    previous_credit = json.loads(credit_file.read_text()) if credit_file.exists() else {}
    credit = build_credit()
    countries = set(json.loads((dist/'inventory.json').read_text())) | set(MARKETS) | set(rates)
    countries.update(name for _, name in json.loads((ROOT/'data/economies.json').read_text()).values())
    refresh_public(credit, countries, previous_credit)
    credit['policyChecks'] = policy_checks
    credit['checkedAt'] = datetime.now(timezone.utc).isoformat()
    for kind in ('ratings', 'cds'):
        if credit['status'][kind] == 'unavailable' and previous_credit.get(kind):
            if kind == 'ratings' and (credit.get('publicRatingSnapshot') or credit.get('ratingsCoverage') != previous_credit.get('ratingsCoverage')):
                continue
            credit[kind] = previous_credit[kind]
    bond_market_snapshot.fill_missing(snapshot, yields, rates, credit)
    attach_benchmarks(dist, yields)
    (dist/'yields.json').write_text(json.dumps(yields, separators=(',', ':'), allow_nan=False))
    policy_file.write_text(json.dumps(rates, separators=(',', ':'), allow_nan=False))
    credit_file.write_text(json.dumps(credit, allow_nan=False, separators=(',', ':')))
    build_macro_comparisons(dist / "macro-comparisons")
    build_quarterly_macro(dist / "quarterly-macro")
    build_economy(dist / "economy")
    build_peer_markets(dist / "economy", dist / "peer-markets.json")
    build_dashboards(dist / "economy", dist / "yields.json")
    market = build_mexico_fx(dist / 'mexico-fx.json')
    fx_dir = dist / 'fx'
    fx_dir.mkdir(exist_ok=True)
    (fx_dir / 'broad-dollar.json').write_text(json.dumps(market['series']['dollar'], allow_nan=False, separators=(',', ':')))
    build_global_fx(dist)
    build_country_news(dist, news)
    build_health(dist)
    build_refresh_audit(dist)
