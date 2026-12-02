# Reference data map

The reference page HTML declares the following WordPress REST paths in its page configuration. The site's credits name Investing.com and Trading Economics. Neither the credits nor these first-party routes establish the upstream vendor of an individual observation. Our app downloads its data independently.

| Reference view | Declared path following /wp-json/ | Interpretation and app coverage |
|---|---|---|
| Homepage map and ranking | home/v1/main | Benchmark yields and spread bands. App covers US and Canadian benchmarks. |
| Inverted curves | inverse/v1/main | Inversion depends on the maturity pair. App marks negative 10Y minus 2Y. Exact reference rules unverified. |
| Spread historical data | spread/v1/table-home | Reference benchmark selection and historical synchronization unverified. App provides same-market 10Y minus 2Y in basis points. |
| Country detail, US | country/v1/main | Page config identifies the US. App shows dated tenors and a history plot. |
| Central bank rates | cbrates/v1/main | Policy rates are distinct from government bond yields. National central banks are candidates for free coverage. |
| Sovereign CDS | cds/v1/main | Market quotes require rights covering display and history. No freely reusable comprehensive daily quote source verified. Obtain a vendor quotation before committing to coverage. |
| Credit ratings | Unverified | Rating actions and licensed ratings histories need separate permissions. |
| Forecasts, individual bond histories, news | Unverified | No forecast algorithm, vendor lineage, or republication rights established. |

The homepage also loads Highcharts Highmaps and a sorting script. A charting library supplies rendering, not financial observations. Site-wide gallery coverage and control validation are tracked separately from the app.
