# China and OECD benchmarks

## China

China’s National Financial Regulatory Administration displays the ChinaBond Government Bond Yield Curve for onshore RMB treasury securities, with 3M, 6M, 1Y, 3Y, 5Y, 7Y, 10Y and 30Y tenors. It identifies China Central Depository & Clearing (CCDC) as producer. ChinaBond’s methodology describes end-of-day dissemination through its DQ financial terminal and authorized distributors and public display of selected representative curves. A grant covering reuse of historical and current yields in this app was not verified. Obtain a CCDC or authorized distributor agreement covering the applicable tenors, retention, web display and derived spreads before attaching that daily series. Comparison should use matching trading dates and show the observation date. [NFRA reference](https://www.nfra.gov.cn/en/view/pages/zztp.html) · [CCDC methodology and distribution](https://www.chinabond.com.cn/zzsj/zzsj_zzjgcp/zzjgcp_cpdt/cpdt_cpbz/cpbz_gzsm_ath/202312/P020260313508212819484.pdf)

## National multi-maturity feeds

Mexico uses Banco de México SIE CF300. CETES have quoted yields. For nominal BONOS the build solves the yield from dirty price, outstanding coupon and days to maturity using 182-day coupon periods and actual/360. The maturity labels on bonds identify the publisher’s benchmark bands. The sustainable fixed-rate BONO MS has its own 12-year series. Inflation-linked and floating-rate issues are excluded from the nominal curve. [Banxico CF300](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?accion=consultarCuadro&idCuadro=CF300&locale=en)

Singapore uses the MAS daily export for benchmark government bills and bonds, including the 50-year issue. Switzerland uses fitted CHF Confederation spot yields from the SNB. These Swiss daily values are released in monthly batches. [MAS benchmark issues](https://eservices.mas.gov.sg/Statistics/fdanet/BenchmarkPricesAndYields.aspx) · [SNB Confederation spot rates](https://data.snb.ch/en/topics/ziredev/cube/rendeiduebd)

Italy uses the Banca d’Italia BDS monthly benchmark BTP series at 3, 5, 10 and 30 years. [Banca d’Italia statistical database](https://www.bancaditalia.it/statistiche/basi-dati/bds/index.html)

Spain uses daily secondary-market yields from table 1.3. The separately dated monthly bill and bond tables extend the available maturities through 30 years. [Banco de España daily interest rates](https://www.bde.es/webbe/es/estadisticas/otras-clasificaciones/publicaciones/tipos-interes/tipos-interes.html) · [Statistical Bulletin tables 22.6 and 22.7](https://www.bde.es/webbe/es/estadisticas/otras-clasificaciones/publicaciones/boletin-estadistico/capitulo-22.html)

## OECD monthly observations

OECD (2026), *Main Economic Indicators: Interest Rates, Long-Term Government Bond Yields, 10-Year Main Benchmark*, via FRED, Federal Reserve Bank of St. Louis (reviewed 3 December 2026). The public series pages identify OECD as source and mark the data “Copyrighted: Citation Required.” OECD's data terms permit extraction, embedding and distribution with attribution subject to series-specific restrictions. Retain dataset, source URL and access date in derivative uses and require downstream licensees to carry the same acknowledgment. [OECD data terms, section 3](https://www.oecd.org/en/about/terms-conditions.html)

| Country | Series |
|---|---|
| South Korea | [IRLTLT01KRM156N](https://fred.stlouisfed.org/series/IRLTLT01KRM156N) |
| India | [INDIRLTLT01STM](https://fred.stlouisfed.org/series/INDIRLTLT01STM) |
| Chile | [IRLTLT01CLM156N](https://fred.stlouisfed.org/series/IRLTLT01CLM156N) |
| Israel | [IRLTLT01ILM156N](https://fred.stlouisfed.org/series/IRLTLT01ILM156N) |
| Mexico | [IRLTLT01MXM156N](https://fred.stlouisfed.org/series/IRLTLT01MXM156N) |
| New Zealand | [IRLTLT01NZM156N](https://fred.stlouisfed.org/series/IRLTLT01NZM156N) |
| South Africa | [IRLTLT01ZAM156N](https://fred.stlouisfed.org/series/IRLTLT01ZAM156N) |
| Switzerland | [IRLTLT01CHM156N](https://fred.stlouisfed.org/series/IRLTLT01CHM156N) |

Mexico and Switzerland retain these series as single-benchmark fallbacks. Each OECD value represents a monthly period, encoded in this app using its final calendar date. The 10-year point alone does not establish a yield curve. Preserve the published frequency when comparing markets. The matching FRED identifiers for China, Colombia and Brazil did not return a series on the review date. The Icelandic series stopped in August 2022; these feeds are omitted.

For Chile and New Zealand, the build first reads the FRED CSV. If it fails, the build reads the same monthly series from FRED’s full observations table and checks its series ID, units, frequency and final period. If both live downloads fail, a clean build can display the dated snapshot with a **Down** status. [Chile observations](https://fred.stlouisfed.org/data/IRLTLT01CLM156N.txt) · [New Zealand observations](https://fred.stlouisfed.org/data/IRLTLT01NZM156N.txt)
