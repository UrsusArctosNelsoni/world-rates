# World Rates

Run `python3 refresh.py` with Python 3.9+ and open `preview.html` in a browser. Re-run the command to update the observations. No server, API key, or Python packages are required. Run `python3 -m unittest` for the outage tests.

Select a market and observation date to inspect the curve. Change maturity to plot its history through that date. Hover a point for its observation. The preview works offline after a successful refresh. Each market retains its last good data independently. A warning appears if the latest observation is over seven calendar days old.

## Integration

Import `observations(market)` from `sources.py` for dated percentage yields by maturity in years. The renderer and snapshot generator are separate from the data adapter. US Treasury constant maturities and Canadian benchmark bond yields use different methodologies. The spread is 100 times the difference between the same day's 10-year and 2-year yields. Missing tenors are excluded from calculations.

## Data

| Provider | Coverage and history | Frequency and cost | Display terms |
|---|---|---|---|
| Federal Reserve Board H.15 via FRED CSV | US 2, 5, 10, 30 years. Combined feed begins in 1962. Individual series start later. App retains 90 available dates. | Daily, free | FRED tags the 10-year series public domain and requests citation. Attribute the Board and FRED. [Series notes](https://fred.stlouisfed.org/series/DGS10) |
| Bank of Canada Valet | Canadian 2-, 5-, 10-year benchmarks. App requests 90 recent observations. Earliest available history not verified. | Business daily, free | Credit the Bank, identify modifications, observe third-party exceptions, and provide the required notice before resale. [Terms](https://www.bankofcanada.ca/terms/) |

See REFERENCE.md for the reference-site findings.
