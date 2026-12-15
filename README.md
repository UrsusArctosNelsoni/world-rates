# World Government Bonds

[Connection guide](CONNECTIONS.md) · [Credit feed setup](CREDIT.md) · [Reference data audit](audit/data-map.md)

The overview opens country curves and tenor histories. Country comparisons, domestic and cross-border spreads, inversion tables, policy changes and independently calculated forecasts use the dates and maturities available from each provider. The Connections page lists actual coverage in the current deployment.

## Local build

Use Python 3.9 or later. Run `python3 build_site.py` to refresh the observations and build `dist/`. The app runs in a modern browser. To refresh the IMF fiscal appendix from its PDF, install Poppler or run `python3 -m pip install -r requirements-structural.txt` in a virtual environment. A build without either reader can still serve the dated April 2026 fallback. Serve `dist/` with a static HTTP server that falls back to `index.html` for application routes. Vercel reads the build command, output directory and rewrite from `vercel.json`. Vercel deploys `main` to production. Set the Actions secret `WORLD_RATES_PRODUCTION_DEPLOY_HOOK` to a Vercel deploy hook for `main` to enable scheduled refreshes.

Run `python3 -m unittest discover` to test the source adapters and outage behavior. The optional Playwright tests take desktop and mobile screenshots and exercise chart controls. Install Playwright and Chromium for that step. Use `python3 qa/capture.py --help` and `python3 qa/interactions.py --help` for the capture options. Keep reference screenshots outside the repository.

## Integration

The modules under `web/` render the portal. The router loads yield, policy, geographic and credit JSON snapshots and passes the same data context to the global, drilldown and secondary page modules. `sources.py` and the individual provider modules retrieve benchmark observations; `policy_sources.py` handles central bank targets and `credit_sources.py` validates optional rights-cleared credit feeds. Reuse the adapters or the generated snapshots in the larger finance application. The app requires no Equity Terminal components.

## Economic Environment

Open **World Rates → Economic Environment**. Under **Global**, choose Fragility heatmap or Yield vs vulnerability. Under **Country**, choose a page and then use the country picker. The country table and indicator charts cover Balance of payments, International investment position and Fragility indicators. Each chart has an observations table, source, unit, frequency and retrieval status. Country, indicator and frequency can be shared in the URL. Quarterly coverage varies by series.

The existing Vercel build refreshes these feeds whenever it builds the app. To refresh just the new section locally, run `python3 economy_build.py`. The build writes an index plus one JSON file per country under `dist/economy/`. The terminal downloads the selected country's file on demand. The render module is `web/economy.js`; the build adapters are independent of the terminal UI.

The **Country table** puts each indicator on a row and shows up to five consecutive quarters or years. It opens at the latest available reporting frequency and period. Select **Table frequency** and the ending period to explore its history. **Compare with** puts the two countries under each period. Select an indicator name to open its chart. The table uses reported annual values and identifies year-end Q4 readings for quarterly-only debt and credit measures.

Each signed change compares the same country with its previous calendar quarter or year. Missing quarters keep their place when comparing countries. Quarterly changes use the source observations directly and can reflect seasonality. Deep-red review thresholds apply to annual observations. Percentage levels change in percentage points. Green and red refer to the specific financing pressure, debt exposure or reserve buffer described in the signal tooltip. Gray records a change that needs context. The IMF's [external balance framework](https://www.imf.org/en/blogs/articles/2026/04/06/global-imbalances-old-questions-new-answers) and [reserve adequacy guidance](https://www.imf.org/external/np/spr/ara/index.htm) explain why country conditions matter.

Account details open with the arrow or the account name. The outline starts collapsed. Expand **Current account → Goods and services balance** for exports and imports, or **Financial account excluding reserve transactions → Net direct investment** for the asset and liability branches. The adjacent chart icon opens a parent account's history. The official financial-account total including reserves is under **Memo items**.

A deep-red cell with **! Review** identifies a historical country-year that meets a review threshold. Hover, focus, or tap the cell to see the calculation and its economic meaning. The screen uses three complete annual current-account/GDP ratios (mean below −4%), net IIP/GDP below −35%, and World Bank short-term debt/reserves above 100%. Corresponding dollar balances use the ratio for the same country and year. The first two reference levels come from the [European Commission scoreboard](https://economy-finance.ec.europa.eu/economic-governance-framework/macroeconomic-imbalance-procedure/scoreboard_en). The debt measure is an original-maturity proxy for the liquidity question discussed in the [IMF reserve adequacy guidance](https://www.elibrary.imf.org/view/journals/007/2016/018/article-A001-en.xml). Each threshold is a screening choice for this app. A country assessment also depends on funding structure, maturity and policy context.

### Economic dashboards

| View | How to use it |
| --- | --- |
| Current-account breakdown | Select a quarter and compare with the previous quarter or the same quarter last year. Goods and Services open export and import details. A residual reconciles the components to the reported balance. |
| Fragility heatmap | Search for a country, choose one of 15 indicators, or filter for annual review thresholds, pressure changes, source warnings and missing data. Select a cell for its period, source and interpretation. |
| External financing mix | Compare eight quarters of net liability transactions and net asset purchases across direct investment, portfolio equity, portfolio debt and other investment. Charts share a scale. Open the observations table for exact values. |
| Yield vs vulnerability | Compare each available 10-year sovereign yield with the country's latest quarterly or annual current-account/GDP or net-IIP/GDP observation. Quarterly ratios use four consecutive quarters of nominal USD GDP. The current account uses flows over that window, and net IIP uses its closing stock. Four shaded regions split the indicator at zero and yields at the unweighted median of the plotted economies. Zero belongs to the nonnegative side and a yield equal to the median belongs to the lower-yield side. Hover, focus or tap a region title for the borrower’s perspective. Select a flag to inspect its region and both dates. The coverage list explains exclusions. |

The country selector and **Compare with** apply to the two quarterly dashboards. Copy the page URL to share the selected dashboard, countries, quarter and quarterly comparison basis. At build time, `economy_dashboards.py` combines the country snapshots and `dist/yields.json` into `dist/economy/dashboard.json`. The two global views load that file on demand.
