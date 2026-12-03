# Sovereign ratings and CDS

## Coverage and evidence

The European Securities and Markets Authority (ESMA) maintains a searchable ratings platform. The register includes third-party agency material, and its agreement directs users to the originating providers' terms. ESMA's reuse permission for its own material does not establish a blanket commercial display grant for agency grades or histories. Independently confirm the rights to a particular feed before supplying it to this app. The register reports ratings submitted by participating agencies, subject to statutory scope and exceptions. [Register agreement](https://registers.esma.europa.eu/publication/searchRegister?core=esma_registers_radar) · [Platform mandate](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/crar/article-11a-european-rating-platform)

S&P Global offers CDS single-name data with evaluated and observed prices, end-of-day and intraday products, and licensed delivery. Coverage and historical depth for a particular sovereign, contract and date must be confirmed with the provider. Pricing and display rights require a quotation. No freely redistributable comprehensive global daily five-year sovereign quote archive was verified for the reference site's table. [CDS pricing data](https://www.spglobal.com/market-intelligence/en/solutions/products/pricing-data-cds) · [Single-name pricing](https://www.spglobal.com/market-intelligence/en/solutions/products/single-name-pricing-data)

## Connect a rights-cleared export

1. Choose a provider that permits the intended preview and downstream display, including display of historical observations. The operator supplies one normalized HTTPS JSON export per feed; the vendor's proprietary raw response needs to be mapped to the schema below.
2. In Vercel's **Preview** environment configure `WORLD_RATES_RATINGS_URL` and/or `WORLD_RATES_CDS_URL`. For bearer authentication set the corresponding `WORLD_RATES_RATINGS_TOKEN` or `WORLD_RATES_CDS_TOKEN` as sensitive variables. URLs must refer directly to the export, with no redirects. Both feeds are optional. No website account or subscription has been purchased.
3. Rebuild the preview. The build writes only normalized display fields to `credit.json`. Once deployed, those observations are readable by anyone who can access that deployment. The private endpoint, its headers, provider responses and credentials stay outside the published bundle. The source attribution URL must be a separate, publicly shareable HTTPS URL without query parameters or credentials.
4. Inspect `credit.json` for each feed's status: `available`, `unconfigured`, `empty`, or `unavailable`. An unavailable feed does not suppress a successful import of the other feed. The build fetches a complete snapshot, with no implicit persistence across deployments.

## Export schema (version 1)

The envelope has integer `version` 1, a human-readable `source` attribution, public provider `url`, and an `observations` array. The maximum export size is 16 MiB per feed. A configured HTTPS export can equally be served by an existing data pipeline or a private, rights-cleared static object.

**Rating observation:** supply `country` (app country display name), `date` (ISO calendar date), `agency` (S&P, Moody's, Fitch or DBRS), `scale` (long-term-foreign-currency-issuer), `grade` (native agency notation), `outlook` (positive, negative, stable, developing, or none), and `action` (the supplied action description). Supply one end-of-day rating state per country and agency. Use NR for a withdrawn grade and preserve the actual action description. This feed represents the status at day-end; multiple conflicting actions on the same day require the producer to select the final state before export.

**CDS observation:** supply `country`, `entity` (sovereign reference entity identifier), `date`, `tenorYears` (number 5), `currency` (uppercase three-letter currency code), `clause` (document convention), `unit` (bp) and nonnegative, finite numeric `bps`. Supply a single consistent quote convention per country, including the same entity, currency and documentation clause across the history. Supply a running spread; an upfront price is a different quote measure. Publish provider-attributed observations and their dates. A five-year tenor alone does not determine a default-probability model.

The adapter retains the provider's reported date. It sorts observations and collapses exact duplicates, rejects inconsistent same-day observations or mixed CDS contracts, and excludes fields outside the public display schema. An unconfigured feed performs no network request. `python -m unittest test_credit_sources` exercises validation and isolation using local synthetic fixtures.
