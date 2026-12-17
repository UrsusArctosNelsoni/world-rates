import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from economy_quarters import GDP, add_quarters
from economy_build import build_economy, join_niip


class EconomicSnapshotTests(unittest.TestCase):
    def test_niip_ratio_matches_year_end_to_positive_annual_gdp(self):
        series = {"niip": {"values": {"2022-Q4": -4, "2023-Q3": 9, "2024": 3}},
                  "nominal_gdp_usd_bn": {"values": {"2022": 20, "2023": 20, "2024": 0}}}
        self.assertEqual(join_niip({"series": series}), {"2022": -20.0})

    def test_quarterly_ratios_require_four_matching_flows_but_one_closing_stock(self):
        gdp = {"2025-Q3": 20, "2025-Q4": 30, "2026-Q1": 10, "2026-Q2": 40, "2026-Q4": 20}
        empty = {"values": {}}
        def field(key, values):
            return {"values": values, "feed": key, "source": key, "sourceUrl": "https://data.imf.org", "label": key}
        series = {"q_nominal_gdp_usd_bn": {"values": gdp}, "nominal_gdp_usd_bn": {"values":{"2025": 89}},
                  "ca_gdp": {"values":{"2025": 1}}, "reserves_gdp": dict(empty), "niip_gdp": dict(empty),
                  "niip": field("iip", {"2026-Q2": -31, "2026-Q4": 5}),
                  "reserves": field("iip", {"2026-Q2": 8}),
                  "current_account": field("bop", dict.fromkeys(gdp, -2))}
        feeds = {f: {"status": "ok", "cached": False} for f in [GDP, "iip", "bop"]}
        add_quarters({"series":series, "feeds":feeds}, {})
        self.assertEqual(series["niip_gdp"]["values"], {"2026-Q2": -31})
        self.assertEqual(series["ca_gdp"]["values"], {"2025": 1, "2026-Q2": -8})
        self.assertEqual(series["reserves_gdp"]["values"], {"2026-Q2": 8})
        self.assertTrue(series["niip_gdp"]["quarterly"]["feed"] in feeds)

    def test_partial_source_preserves_prior_periods_and_marks_derived_ratio(self):
        fields = {"niip": "iip", "nominal_gdp_usd_bn": "gdp"}
        schema = {key: {"label": key, "source": "https://data.imf.org", "feed": feed}
                  for key, feed in fields.items()}
        def first(countries, emit):
            emit("iip", {"CHE": {"niip": {"2023": 2, "2024": 4}}})
            emit("gdp", {"CHE": {"nominal_gdp_usd_bn": {"2023": 10, "2024": 20}}})
        def second(countries, emit):
            emit("iip", {"CHE": {"niip": {"2024": 6}}}, "Quarterly pull failed")
            emit("gdp", {"CHE": {"nominal_gdp_usd_bn": {"2023": 10, "2024": 20}}})
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            for collect in (first, second):
                adapter = SimpleNamespace(SERIES=schema, collect=collect)
                build_economy(output, (adapter,), {"CHE": ("CH", "Switzerland")})
            country = json.loads((output / "switzerland.json").read_text())
            self.assertEqual(country["series"]["niip_gdp"]["values"], {"2023": 20, "2024": 30})
            for feed in ("iip", "NIIP and nominal GDP"):
                self.assertEqual(country["feeds"][feed]["status"], "down")
                self.assertTrue(country["feeds"][feed]["cached"])

    def test_clean_build_keeps_verified_external_baseline_during_wdi_outage(self):
        fields = {"niip": "iip", "ca_gdp": "wdi_ca_gdp", "nominal_gdp_usd_bn": "wdi_nominal_gdp_usd_bn"}
        schema = {key: {"label": key, "source": "https://data.worldbank.org", "feed": feed}
                  for key, feed in fields.items()}

        def offline(countries, emit):
            emit("iip", {"KOR": {"niip": {"2019": 50}}})
            for key in ("ca_gdp", "nominal_gdp_usd_bn"):
                emit(fields[key], {}, "Source unavailable")

        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            build_economy(output, (SimpleNamespace(SERIES=schema, collect=offline),),
                          {"KOR": ("KR", "South Korea")})
            country = json.loads((output / "south-korea.json").read_text())
            self.assertIn("2019", country["series"]["ca_gdp"]["values"])
            self.assertGreater(country["series"]["nominal_gdp_usd_bn"]["values"]["2019"], 1000)
            self.assertIn("2019", country["series"]["niip_gdp"]["values"])
            self.assertTrue(country["feeds"]["wdi_ca_gdp"]["cached"])
            self.assertEqual(country["feeds"]["wdi_ca_gdp"]["status"], "down")
            self.assertIsNone(country["feeds"]["wdi_ca_gdp"]["successAt"])
