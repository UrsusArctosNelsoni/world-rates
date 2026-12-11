import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from economy_build import build_economy, join_niip


class EconomicSnapshotTests(unittest.TestCase):
    def test_niip_ratio_matches_year_end_to_positive_annual_gdp(self):
        series = {"niip": {"values": {"2022-Q4": -4, "2023-Q3": 9, "2024": 3}},
                  "nominal_gdp_usd_bn": {"values": {"2022": 20, "2023": 20, "2024": 0}}}
        self.assertEqual(join_niip({"series": series}), {"2022": -20.0})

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
