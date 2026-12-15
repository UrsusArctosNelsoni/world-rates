# World Government Bonds · Data connection map, December 3

## What the reference shows

The footer visibly credits Investing.com and TradingEconomics.com. This does not establish either as vendor for a particular observation. Highcharts draws the geographic maps and charts. The REST paths below are first-party routes under https://www.worldgovernmentbonds.com/wp-json/. See the observed status and exact URL by view in evidence.json. Route names alone cannot establish redistribution rights.

| View | Route from existing audit | Visible measure and limits |
|---|---|---|
| Overview | home/v1/main | Country 10Y yield, rating, policy rate and spreads to Bund, Treasury and policy rate. The footnote marks countries whose 10Y is calculated from other maturities. Interpolation method unknown. |
| Inversions | inverse/v1/main (declared in page configuration) | 10Y−2Y, 5Y−2Y, 2Y−1Y. Negative spreads drive inversion groups; exact flat threshold and category precedence unverified. |
| Country | country/v1/main | Tenor curve, period changes, year-end history, spreads, ratings, policy rate and CDS. Price simulation uses face value 100. Coupon timing, compounding, interpolation and source timestamps remain open. |
| Current spreads and country comparisons | spread/v1/table-home; comparison/v1/detail | Current Spreads shows 10Y benchmarks versus Germany, US, China and Australia. Difference in percentage points × 100 gives basis points. Calendar reconciliation and rounding unknown. |
| Yield, spread and CDS histories | common/v1/historical | Same route family serves distinct views. Tables present period extremes and changes. Underlying licensed history and sampling conventions unverified. |
| Ratings | ratings/v1/main; ratings/v1/historical | The overview names S&P, Moody’s, Fitch and DBRS. Direction markers represent outlook and recent changes have color highlighting. Agency labels establish whose scale is presented, not the chain of supply. |
| Policy rates and news | cbrates/v1/main; news/v1/main | Policy-rate value, last change, change period. News states that the window is based on upload date and can include earlier events. |
| Sovereign CDS | cds/v1/main | Five-year premium, monthly and six-month variation, implied default probability and quote date. The supplied screenshot explicitly assumes 40% recovery. US 33.03 bp / 6000 ≈ 0.55%, consistent with an annual spread/loss-given-default approximation. It does not establish the time horizon, formula, or capping rule for every row. |
| Forecast | forecast/v1/yield | Dated yield targets and differences. Forecast generation and training data unverified. |

## App source choices

| Need | Candidate and coverage | Frequency, history and cost | Display rights and decision |
|---|---|---|---|
| US curve and derived spreads | Federal Reserve Board H.15, distributed via FRED; use aligned observation dates | Daily, free, historical depth varies by tenor | Cite Board and FRED. DGS10 is tagged public domain, citation requested. Check series-specific tags before extending. https://fred.stlouisfed.org/series/DGS10 |
| Canadian benchmarks | Bank of Canada Valet; 2Y, 5Y, 10Y verified previously | Business daily, free, 90 observations previously tested; first date per tenor unverified | Credit Bank, identify changes, respect third-party exceptions and purchaser notice for paid services. https://www.bankofcanada.ca/terms/ |
| Policy rates across economies | BIS CBPOL, reported by central banks, more than 40 economies | Free access. Daily observations released around midweek. Most daily series start after 1980; some extend to 1946. | Attribute national source and observe BIS terms; confirm intended commercial display. Preserve rate-instrument breaks and distinguish observation date from release date. https://data.bis.org/topics/CBPOL and https://data.bis.org/help/legal |
| Comprehensive daily tradable yields, ratings and CDS | Official national curves where available; agency releases for individual actions; licensed agency/vendor history for broad coverage | Public coverage and delay vary. No verified freely reusable comprehensive global daily CDS or ratings history. Vendor price requires quotation. | Obtain explicit history and display rights for paid feeds. Free access to an agency announcement does not grant republication rights. Leave unavailable values missing. |
| Derived views | Calculate curves, spreads and inversion flags from licensed or reusable inputs; label forecasts as model outputs | No incremental feed fee for arithmetic; history limited to aligned inputs | Preserve source, observation timestamps, maturity and instrument definitions. Separate estimated yields from observed yields. |

## Additional connection evidence from scrolling

On the US 10-year history page, scrolling to the country maturity list produced an HTTP 200 response from `/wp-json/bond/v1/country-list`; the list rendered maturity, yield and forecast links. On the Australia–US 10-year spread history page, scrolling produced `/wp-json/spread/v1/country-comparison` alongside the initial `common/v1/historical` response. The US history page displayed a series span of April 30, 2007 through December 2, 2026. Its “Available Data Source” label gives dates, without naming a vendor. The history table's green yearly candle denotes falling yield and red denotes rising yield. These observations establish what the browser receives and displays.

The site's public history-page script also declares `/wp-json/bond/v1/main-spread` and `/wp-json/bond/v1/price`. The price request includes the latest yield. These two declarations are code evidence, distinct from a captured successful network response. The renderer exits when its historical observation count is zero or absent. This explains a possible empty plot; individual diagnostics are in evidence.json. Script: https://www.worldgovernmentbonds.com/wp-content/themes/acgpt-child/js/common.js?ver=1.0.1
