# World Rates connections

The Vercel preview runs `python3 build_site.py`. The build fetches official observations, validates dates and produces static JSON and HTML in dist. Browser navigation uses the reference site's URL families and loads those files from the preview origin. No secrets or paid accounts are required for the connected series. Observations refresh on build. No periodic refresh job is configured.

| Data | Source and series | How the preview uses it |
|---|---|---|
| US yields | FRED CSV for Federal Reserve Board H.15: DGS2, DGS5, DGS10, DGS30 | Daily 2-, 5-, 10- and 30-year benchmarks |
| Canadian yields | Bank of Canada Valet: BD.CDN.2YR.DQ.YLD, BD.CDN.5YR.DQ.YLD, BD.CDN.10YR.DQ.YLD | Daily benchmarks; latest 90 usable observations |
| US policy | FRED CSV: DFEDTARL and DFEDTARU | Lower and upper target bounds; changes when either bound moves |
| Canadian policy | Bank of Canada Valet: V39079 | Overnight target and changes |
| Geography | Natural Earth 1:110m via world-atlas countries-110m | Static geographic outlines, independently styled. Geometry source: https://github.com/topojson/world-atlas |

The overview, curve, observed history, comparisons, spreads and inversion tables consume the yield adapter. One percentage point equals 100 basis points. Cross-market spreads use matching observation dates. Country curves choose the last available observation on or before each lookback date. Disabled lookbacks have insufficient history. Changes in policy targets generate the News list; it is an independent event list.

## Remaining connections

For global country/tenor coverage, obtain reusable national benchmark series or a feed with explicit web-display and history rights. Map each source identifier to country, maturity, units, observation date, publication date and methodology before expanding the adapter in sources.py. For sovereign CDS, obtain five-year sovereign quotes with reference entity, currency, contract convention, quote date and historical display rights. For ratings, obtain agency grades, outlooks and dated actions with redistribution rights. The forecast section requires a documented model or licensed forecasts. The reference company's upstream accounts, contracts, pricing and forecasting algorithm were not verified. A reference REST endpoint is evidence of browser delivery, not a license. No subscription has been purchased.

See [the audited endpoint and calculation map](audit/data-map.md) for reference routes and evidence. The portal does not use those private backend arrangements. Policy and yield series are independent, and may have different observation dates. A fresh cloud build without a cache marks failed yield sources unavailable. The map has white countries without observations.

## Verification and limits

Run `python3 build_site.py` and `python3 -m unittest`. Serve dist using a static server with SPA fallback for extensionless routes. Vercel uses the checked-in rewrite. The previous explorer is available at /explorer.html. The preview covers a subset of reference interactions. It does not reproduce advertisements, agency coverage, the complete reference history, or the reference site's original forecast series.
