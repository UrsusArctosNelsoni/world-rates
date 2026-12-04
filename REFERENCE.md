# Reference data map

The reference page HTML declares the following WordPress REST paths in its page configuration. The site's credits name Investing.com and Trading Economics. Neither the credits nor these first-party routes establish the upstream vendor of an individual observation. Our app downloads its data independently.

| Reference view | Declared path following /wp-json/ | Interpretation and app coverage |
|---|---|---|
| Homepage map and ranking | home/v1/main | Benchmark yields and spread bands. App covers US and Canadian benchmarks. |
| Inverted curves | inverse/v1/main | Inversion depends on the maturity pair. App marks negative 10Y minus 2Y. The site classifies negative 10Y–2Y as fully inverted and negative 5Y–2Y or 2Y–1Y as partial inversion. |
| Spread historical data | spread/v1/table-home | Reference benchmark selection and historical synchronization unverified. App provides same-market 10Y minus 2Y in basis points. |
| Country detail, US | country/v1/main | Page config identifies the US. App shows dated tenors and a history plot. |
| Central bank rates | cbrates/v1/main | Policy rates are distinct from government bond yields. National central banks are candidates for free coverage. |
| Sovereign CDS | cds/v1/main | Market quotes require rights covering display and history. No freely reusable comprehensive daily quote source verified. Obtain a vendor quotation before committing to coverage. |
| Credit ratings | ratings/v1/main and ratings/v1/historical | Rating actions and licensed ratings histories need separate permissions. |
| Forecasts | forecast/v1/yield | The Argentina 1Y view returned a forecast table with historical target dates. Model and training data unverified. |
| Bond, CDS and spread history | common/v1/historical | Distinct pages share the first-party route. The period tables report change, minimum and maximum. Sampling, handling of missing dates and upstream data unverified. |
| Two-country comparison | comparison/v1/detail | Tenor-by-tenor spread, yields, policy rates and credit views share a comparison payload. |
| News | news/v1/main | Feed delivery observed. Article redistribution rights unverified. |

The homepage also loads Highcharts Highmaps and a sorting script. A charting library supplies rendering, not financial observations. Site-wide gallery coverage and control validation are tracked separately from the app.

Playwright recorded HTTP 200 responses from each mapped route except the inversion route, which was found in page configuration. The US country page describes year-end sampling and a face-value-100 bond price simulation with alternative coupons. Compounding conventions, the CDS probability model and any upstream rounding remain unverified. [Country methodology](https://www.worldgovernmentbonds.com/country/united-states/) · [Inversion definitions](https://www.worldgovernmentbonds.com/inverted-yield-curves/)
