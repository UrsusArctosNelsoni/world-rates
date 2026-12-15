import csv
import io
import json
import tempfile
import unittest
import zipfile
from datetime import date
from pathlib import Path
from unittest.mock import patch
import global_fx as fx


def bank_file(rows):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        raw = io.StringIO()
        writer = csv.writer(raw)
        writer.writerow("FREQ Frequency REF_AREA Area CURRENCY Currency COLLECTION Collection UNIT_MULT".split() +
                        ["2024-02", "2024-02-28", "2024-Q1", "2024-03-02"])
        writer.writerows(rows)
        archive.writestr("WS_XRU_csv_col.csv", raw.getvalue())
    return output.getvalue()


class GlobalFxTest(unittest.TestCase):
    def test_official_sources(self):
        source = bank_file([
            ["M", "", "MX", "", "MXN", "", "E", "", "0", "17.2", "", "", ""],
            ["D", "", "MX", "", "MXN", "", "A", "", "0", "", "17.1", "", "21"],
            ["D", "", "DE", "", "EUR", "", "A", "", "0", "", "1.78", "", ""],
            ["D", "", "XM", "", "EUR", "", "A", "", "0", "", ".91", "", ""]])
        series = fx.bis_series(source, {"MXN", "EUR"}, date(2024, 3, 1))
        self.assertEqual(series["MXN", "M"]["rows"], [["2024-02-29", 17.2]])
        self.assertEqual(series["MXN", "D"]["rows"], [["2024-02-28", 17.1]])
        self.assertEqual(series["EUR", "D"]["rows"], [["2024-02-28", .91]])

    def test_currency_quote_uses_the_latest_observation_then_daily_on_a_tie(self):
        daily = {"rows":[["2026-11-28",1.2]], "frequency":"daily"}
        monthly = {"rows":[["2026-11-30",1.3]], "frequency":"monthly"}
        self.assertEqual(max([daily,monthly],key=fx.series_priority),monthly)
        daily["rows"][-1][0]="2026-11-30"
        self.assertEqual(max([monthly,daily],key=fx.series_priority),daily)

    def test_regime(self):
        for iso, code, regime in [("CA", "CAD", "other"), ("DE", "EUR", "shared"),
                                  ("LI", "CHF", "shared"), ("BF", "XOF", "peg"),
                                  ("HK", "HKD", "usd-peg"), ("PS", "ILS", "multiple"),
                                  ("JP", "JPY", "other"), ("TC", "USD", "usd"),
                                  ("KP", "KPW", "restricted"), ("YY", None, "unmapped")]:
            country = fx.country_meta({"iso2": iso, "name": iso})
            self.assertEqual((country["code"], country["regime"]), (code, regime))
        self.assertTrue(fx.country_meta({"iso2": "ML", "name": "Mali"})["shared"])

    def test_failure_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist / "fx").mkdir()
            (dist / "economy").mkdir()
            (dist / "economy/index.json").write_text(json.dumps({"countries": {
                "panama": {"iso2": "PA", "name": "Panama"},
                "canada": {"iso2": "CA", "name": "Canada"},
                "us": {"iso2": "US", "name": "USA"}}}))
            cached = {"rows": [["2023-01-01", 1.3]], "source": "old feed", "frequency": "daily",
                      "latestDate": "2023-01-01", "url": "archived", "freshnessDays": 14}
            (dist / "fx/CAD.json").write_text(json.dumps(cached))
            (dist / "fx/broad-dollar.json").write_text("independent")
            with patch.object(fx, "fetch", side_effect=OSError("offline")):
                index = fx.build_global_fx(dist)["currencies"]
            self.assertEqual(index["CAD"]["observations"], 1)
            self.assertEqual(index["CAD"]["status"], "down")
            self.assertEqual(index["PAB"]["observations"], 0)
            self.assertEqual(index["USD"]["status"], "not-applicable")
            self.assertEqual((dist / "fx/broad-dollar.json").read_text(), "independent")

    def test_fallback_does_not_invert_or_use_future(self):
        data = b"date,base,quote,rate\n2025-01-22,USD,JPY,155.2\n2025-01-23,USD,JPY,156\n2025-01-22,JPY,JPY,1\n"
        with patch.object(fx, "fetch", return_value=data):
            point = fx.frankfurter_batch(["JPY"], date(2025, 1, 22))
        self.assertEqual(point["JPY"]["rows"], [("2025-01-22", 155.2)])
