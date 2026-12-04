# World Government Bonds

[Protected Vercel preview](https://world-rates-git-feature-bon-7a9525-ursusarctosnelsonis-projects.vercel.app/) · [Connection guide](CONNECTIONS.md) · [Credit feed setup](CREDIT.md) · [Reference data audit](audit/data-map.md)

The overview opens country curves and tenor histories. Country comparisons, domestic and cross-border spreads, inversion tables, policy changes and independently calculated forecasts use the dates and maturities available from each provider. The Connections page lists actual coverage in the current deployment.

## Local build

Use Python 3.9 or later. Run `python3 build_site.py` to refresh the observations and build `dist/`. The application and build require only Python's standard library and a modern browser. Serve `dist/` with a static HTTP server that falls back to `index.html` for application routes. Vercel reads the build command, output directory and rewrite from `vercel.json`. The preview branch is `feature/bond-observatory`.

Run `python3 -m unittest discover` to test the source adapters and outage behavior. The optional Playwright tests take desktop and mobile screenshots and exercise chart controls. Install Playwright and Chromium for that step. Use `python3 qa/capture.py --help` and `python3 qa/interactions.py --help` for the capture options. Keep reference screenshots outside the repository.

## Integration

The modules under `web/` render the portal. The router loads yield, policy, geographic and credit JSON snapshots and passes the same data context to the global, drilldown and secondary page modules. `sources.py` and the individual provider modules retrieve benchmark observations; `policy_sources.py` handles central bank targets and `credit_sources.py` validates optional rights-cleared credit feeds. Reuse the adapters or the generated snapshots in the larger finance application. The app requires no Equity Terminal components.
