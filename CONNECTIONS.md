# How the dashboard is connected

The pipeline is **official provider → build adapter → normalized JSON → browser view**. Vercel runs `python3 build_site.py` for production. The Python build reaches the publishers. The browser loads same-origin snapshots and calculates charts and comparisons. Dates displayed on the market pages refer to the underlying observations. A deployment keeps its data until another build. The scheduled GitHub workflow triggers a fresh Vercel production build.

Open the dashboard’s Data connections page for the actual market names, source links, observation dates, frequency and maturities in the deployed build. A country appearing in the navigation can have policy data, yield data, both or neither.

## Public news feeds

Each build refreshes the RSS and Atom sources listed in `news_feeds.py` and writes `dist/news.json`. News shows up to 30 dated headlines per publisher from the preceding 30 days, with publication times in UTC and links to the original articles or data releases. Atom feeds that provide only an update time use that timestamp. Data connections lists each publisher's feed, refresh status and latest headline date. If a refresh fails and a previous snapshot is available, the page labels eligible saved headlines as cached.

## Government yields

The bond markets ranking follows the [World Government Bonds overview](https://www.worldgovernmentbonds.com/). Each build discovers its listed countries and reads their published country tables and four comparison curves. The market table uses the publisher’s S&P entry, ten-year yield, policy rate and three spreads, including its estimated-ten-year flag. The country profile labels the market snapshot separately from the national series. Maturity rows retain individual quote dates, changes, zero-coupon prices and capital growth. The country coverage CSV records the number and maturities of published quotes in each market. A failed refresh retains the dated snapshot and marks it cached.

| Provider | Series and methodology | Frequency and use |
|---|---|---|
| US Department of the Treasury | Daily nominal Treasury par yield curve, annual files identified through the rates manifest, including fractional-month bills where published | Daily US curve. Cite the US Treasury. [Treasury manifest](https://home.treasury.gov/api/rates/manifest.json) |
| Bank of Canada | Valet BD.CDN.*YR.DQ.YLD benchmark bonds | Business-daily Canadian curve. Credit the Bank, indicate changes and respect the third-party exceptions and notice for paid services. [Terms](https://www.bankofcanada.ca/terms/) |
| Japan Ministry of Finance | Japanese government bond constant-maturity yield history | Daily curve including long maturities. Source attribution must accompany displays. [MOF interest-rate data](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/index.htm) |
| Deutsche Bundesbank | BBSIS federal securities term structure, par yields derived using annual coupons | Daily German fitted par curve. [Statistics](https://www.bundesbank.de/en/statistics/time-series-and-real-time-data) |
| Reserve Bank of Australia | F2 nominal government benchmark yields interpolated at 2, 3, 5 and 10 years | Daily Australian curve. Use the RBA series-specific source attribution. [Statistical tables](https://www.rba.gov.au/statistics/tables/) |
| Norges Bank | GOVT_GENERIC_RATES government benchmark maturities | Daily Norwegian bill/bond rates for securities nearest each residual maturity. [Open data](https://data.norges-bank.no/) |
| Sveriges Riksbank | SWEA government bond series. Provider metadata identifies underlying Refinitiv observations. | Daily where available. An independently labeled ECB monthly benchmark can substitute during rate limiting. [SWEA API](https://www.riksbank.se/en-gb/statistics/interest-rates-and-exchange-rates/retrieving-interest-rates-and-exchange-rates-via-api/) |
| Bank of England | Database nominal par gilt yields IUDSNPY, IUDMNPY and IUDLNPY | Daily UK fitted 5-, 10- and 20-year yields. Contains Bank of England Database information licensed under the Open Government Licence v3.0. [Terms](https://www.bankofengland.co.uk/legal) |
| ECB | IRS convergence benchmark, one representative long-term national government bond yield per participating market | Monthly averages. Dates identify the reference month. No full curve is inferred from a single benchmark. [ECB Data Portal](https://data.ecb.europa.eu/) |
| OECD via FRED | Long-term national benchmarks in the IRLTLT01 family | Monthly observations, dated at month end. Exact series and source conditions are in [the source note](ASIA-BENCHMARKS.md). |

`sources.py` contains the requests, source identifiers, date windows, numeric units and frequency classification. Missing values stay missing. Negative rates are valid. Data adapters retain independent histories; an identical maturity label does not make a fitted par rate and a traded benchmark identical. Treasury, FRED and ECB identifiers describe the chosen series. The reference's own vendor contracts and exact prices were unavailable.

## Policy rates and changes

Japan’s yield adapter combines the ministry’s historical CSV with its [current-month file](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv) on each build.

The BIS bulk data file supplies national policy instruments. Each build also reads the dated policy-rate indicator from [Banco de la República](https://totoro.banrep.gov.co/estadisticas-economicas/faces/pages/Buscador.xhtml) and the daily key-rate chart from [Bank Al-Maghrib](https://www.bkam.ma/en). Set the deployment environment variable `BOK_ECOS_API_KEY` to enable the Bank of Korea’s daily ECOS base-rate series (table 722Y001, item 0101000). The BIS series supplies Korea when the key is absent. Newer national observations extend the policy histories. Argentina’s discontinued daily BIS series retains its final observation date. The US Federal Reserve target band and Bank of Canada overnight target are also fetched directly. The euro area and member-state displays identify the common authority. Daily series can be disseminated weekly, and a discontinued rate can have an older last observation. Rate changes are derived from the published history. For use of BIS statistics, credit the BIS and national source and observe the conditions on further dissemination. [BIS dataset](https://data.bis.org/topics/CBPOL) · [Terms of permitted use](https://data.bis.org/help/legal)

## Calculations and charts

- Curve overlays select observations on or before their labeled comparison dates. Missing maturities and lookbacks stay unavailable. Tenor histories and chart tooltips use the observations actually supplied.
- Spreads are 100 times the difference between two yields expressed in percentage points. Daily comparisons require matching observation dates. Mixed monthly/daily comparisons use aligned monthly means; consult the view for the comparison period.
- Historical and simulated prices are calculations with assumptions shown in the view. They are not a bond-level trade-price feed.
- The forecast screen uses an independent trend calculation. It fits the preceding year of available observations to elapsed calendar days and projects from the latest value to four quarter ends. At least 60 daily or nine monthly observations are required. The reference describes a trend-following algorithm but does not disclose its fitted parameters.
- Natural Earth outlines supply geography. Missing country observations remain uncolored. No commercial chart service is required.

## Credit and other missing coverage

The ratings and five-year CDS views support optional licensed records and provide source/status details for empty feeds. To connect them, use [CREDIT.md](CREDIT.md). Set the normalized HTTPS export URLs and any bearer tokens only in Vercel's Production environment, then rebuild. No credentials are required for the public yield and policy adapters. Do not send secrets in chat or commit them to git.

China's CDS and yield data, global agency rating histories and other uncovered markets need separately verified data and redistribution rights. A China spread stays blank when its government benchmark is absent. The [reference data map](audit/data-map.md) distinguishes observed browser endpoints, visible credits, and inferred or unverified methodology. The reference's advertising and proprietary feeds are not embedded.

## Outages

A previously populated local build can reuse an adapter's dated cache. A clean deployment can have fewer available markets if publishers are down or rate-limiting requests. Inspect the live Connections page and deployment logs. Coverage depends on the retrieved snapshot; a successful HTML build alone does not establish that all providers returned observations.

## Policy decision dates

The policy table shows the observation date of the last target change and the next scheduled announcement. Euro-area members use the ECB calendar. The countdown compares the bank’s published date with the viewer’s local calendar date, including across daylight-saving transitions. The date stays marked Today through that calendar day.

Each production build checks the rolling calendars supported by `decision_calendars.py`. Other authorities, and sources that cannot be reached or parsed, use the source-linked published dates in `data/decision-calendars.json`. The date link’s tooltip shows when the schedule was checked. Extend the saved schedules when a bank publishes another calendar. A row with no future verified date shows Date unavailable.

## Economic Environment

Each build requests the providers directly without API keys. The source panel shows the check time, country coverage and failures. Annual and quarterly periods refer to the economic observations. A build date does not advance a source's observation date. If a feed fails, a build with an earlier output available retains its observations and flags the failure. A clean build can show missing data. An earlier published structural forecast is marked Stale and carries its edition.

| Source | Coverage and transformations |
| --- | --- |
| [IMF Balance of Payments](https://data.imf.org/en/datasets/IMF.STA:BOP) and [International Investment Position](https://data.imf.org/en/datasets/IMF.STA:IIP) | Annual data from 2000 and a recent quarterly window. USD billions. BOP measures flows and IIP measures positions. Worksheet-style growth-seeking and yield-seeking flows and the financial account excluding reserve transactions have method notes. |
| [World Development Indicators](https://databank.worldbank.org/source/world-development-indicators) | Annual GDP, current account/GDP, reserves/GDP, three-year average inflation and short-term external debt/reserves. The World Bank debt measure is a proxy for the course measure. Net IIP/GDP matches a year-end IMF position with GDP for the same calendar year. |
| [IMF WEO](https://data.imf.org/en/datasets/IMF.RES:WEO) and [Fiscal Monitor](https://data.imf.org/en/datasets/IMF.FAD:FM) | WEO fiscal balance and gross debt stop at each series' last actual year. The adjusted primary balance is an IMF estimate. Gross financing needs and projected interest minus growth carry the forecast edition and horizon from the published fiscal appendix. |
| [ILOSTAT](https://ilostat.ilo.org/data/bulk/) and [OECD labour statistics](https://data-explorer.oecd.org/) | Fallback employment and unemployment releases. ILOSTAT uses a single national labour-force survey for ages 15+. OECD employment covers ages 15–64. Survey breaks delimit comparable histories. |
| [OECD quarterly national accounts](https://data-explorer.oecd.org/) and [Statistics Norway](https://www.ssb.no/en/statbank/table/09190) | Reported year-over-year real GDP growth. Norway uses whole-economy GDP at market prices. |
| [Statistics Sweden CPIF](https://www.statistikdatabasen.scb.se/pxweb/en/ssd/START__PR__PR0101__PR0101G/KPIF2020/) | Monthly twelve-month change in CPI with a fixed interest rate. The monitor uses the Riksbank’s 2% CPIF objective from the first full calendar year after adoption. |
| [BIS credit gaps](https://data.bis.org/topics/CREDIT_GAPS) and [debt service ratios](https://data.bis.org/topics/DSR) | Quarterly private nonfinancial sector indicators. The DSR gap requires 80 consecutive reported quarters to calculate its trailing mean. |
| [World Bank quarterly public sector debt](https://www.worldbank.org/en/programs/debt-statistics/qpsd) | Foreign-currency and nonresident-held shares require corresponding numerator and denominator for the same country, quarter and government sector. Coverage depends on reporting. |

The country directory includes territories and the euro area. A country can have observations from only some providers. Missing pairs, withheld values and unreported periods stay empty. The course workbooks are reference material and are not distributed with the app.

**Observation dates.** Each country's Economic Environment tab includes **Latest observations by indicator**, with the last annual and quarterly period and the date of the source check. Annual and quarterly coverage can differ within the same country. Forecast rows carry the publication edition. The scheduled refresh also checks the [World Bank International Debt Statistics release](https://www.worldbank.org/en/programs/debt-statistics/ids) for completed years beyond the published WDI short-term debt/reserves ratio. It uses the world-counterpart short-term debt stock and gold-inclusive reserves from the same country, year and release. A failure in either debt source is reported.

## Currency health monitors

Every country profile uses the same FX component. The nightly GitHub Actions workflow on `main` requests a rebuild of the Vercel production deployment at midnight America/Chicago. Each build fetches exchange rates and joins the latest published market, policy and economic observations. The FX directory at `fx/index.json` records country, currency, regime and source health. Countries that use the same currency load the same `fx/CODE.json` history. Data connections lists observation dates and feed status. No new API keys are required.

Local currency charts quote units per U.S. dollar. A rising line means depreciation. USD profiles use the Federal Reserve’s broad dollar index, where a rising line means appreciation. Reference rates can differ from prices available to a trader. Daily and lower-frequency observations keep their published frequency. [BIS exchange rates](https://data.bis.org/topics/XRU), [Frankfurter reference rates](https://frankfurter.dev/), [Federal Reserve broad dollar index](https://fred.stlouisfed.org/series/DTWEXBGS).

The standard gauge weights the two horizons equally and requires four usable inputs. The short-term reading tracks the broad dollar and the change in the policy-rate differential against the United States. If a matched differential is unavailable, the model can use recent daily currency momentum adjusted for the broad dollar. Mexico first uses the bill yield differential. USD uses the broad dollar against its basket and a U.S.–ECB rate comparison. The medium-term reading tracks changes in the current account relative to GDP and external financial buffers. Depending on coverage, the buffer is short-term debt relative to reserves, net external assets relative to GDP or reserves relative to GDP. Each country page names the measures used. The rules describe financing conditions and currency support. They have no calibrated probability interpretation.

Shared-currency assessments use the issuing economy or monetary area for currency direction, with local financing flows and ratings shown separately. For identified pegs, multiple-tender or segmented markets, the gauge measures the country's external financing conditions. The same view applies when a daily reference series stays within a 0.1% range over six months. Its two inputs are the current account and the external buffer. A peg change requires a separate assessment. Incomplete observations leave the needle hidden and the available evidence visible.

Historical comparisons use the selected currency's own observations. The daily analogue screen compares 28-day currency and broad-dollar moves before looking at subsequent returns. Other historical views show realized gains and losses using observations at their published frequency. USD uses index returns. Mexico also retains its documented case studies.

### Mexico market inputs

The existing site build generates `mexico-fx.json` for Mexico’s country profile. Every scheduled build requests the [Mexican peso spot rate](https://fred.stlouisfed.org/series/DEXMXUS), [broad U.S. dollar index](https://fred.stlouisfed.org/series/DTWEXBGS), [28-day Mexican CETES auction yield](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=22&accion=consultarCuadro&idCuadro=CF107&locale=en) and [one-month U.S. Treasury yield](https://fred.stlouisfed.org/series/DGS1MO). These connections use public series and require no API keys. Data connections shows the outcome and observation date for each feed. If retrieval fails, the build can retain dated observations when an earlier local output is available.

The near-term assessment compares changes in the short-rate differential and broad dollar. The medium-term assessment uses Mexico’s published external accounts. Expand the drivers to see dates, units, missing coverage and context from spot, financing flows and credit ratings. Historical comparisons use peso returns measured in dollars. The three closest historical windows are selected using only the peso and broad-dollar moves observable by each window’s start. The later outcomes illustrate the range of experience and carry no forecast probability.

### Multi-maturity country profiles

Brazil uses ANBIMA’s daily nominal BRL federal zero-coupon curve and SUSEP’s archived month-end files. Published vertices use a 252-business-day year. The 9-month and 10-year model points are included only when the parameters reproduce published yields and the maturity is supported by the source instruments.

Country profiles also display Atlantis Data Solutions sovereign yield-to-maturity curves with source attribution, observation date and currency. Each deployment refreshes the latest country rates and the publisher’s snapshot calendar. Opening a curve fetches dated comparisons from the public API when available. The portfolio estimates have their own maturity table. USD sovereign borrowing and local-currency sovereign borrowing are displayed separately.
