import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import mexico_fx as fx


class MexicoMarketDataTests(unittest.TestCase):
    @patch("mexico_fx.download")
    def test_cetes_identity_gaps_and_cutoff(self, get):
        data = {"serie":"SF43936", "unidades":"Porcentajes", "valores":[
            ["2026-12-03", -989898.0], ["2026-12-10", 6.2], ["2026-12-17", 6.1]]}
        get.return_value = json.dumps(data)
        self.assertEqual(fx.fetch_rows("mx_bill",date(2026,12,14)), [("2026-12-10",6.2)])
        data["serie"] = "OTHER"
        get.return_value = json.dumps(data)
        with self.assertRaises(ValueError):
            fx.fetch_rows("mx_bill", date(2026,12,14))

    @patch("mexico_fx.download")
    def test_fred_table_fallback_requires_published_end_including_extra_rows(self, get):
        table = """<table aria-label="metadata - series">
        <tr><th>Series ID</th><td>DEXMXUS</td></tr><tr><th>Frequency</th><td>Daily</td></tr>
        <tr><th>Date Range</th><td>1994-12-20 to 2026-12-04</td></tr></table>
        <table id="data-table-observations"><tr><th>DATE</th><th>VALUE</th></tr>
        <tr><th>1994-12-20</th><td>3.99</td></tr></table>"""
        get.side_effect = ["not csv",table+'<div id="extra-rows">#2026-12-04|19.74</div>']
        self.assertEqual(len(fx.fetch_rows("spot",date(2026,12,14))),2)
        get.side_effect = ["not csv",table]
        with self.assertRaises(ValueError):
            fx.fetch_rows("spot",date(2026,12,14))

    @patch("mexico_fx.fetch_rows", return_value=[("2025-01-01", 4.1)])
    def test_fresh_check_stale_observation(self, fetch):
        entry = fx.refresh_series("us_bill",{}, "2026-12-14T10:00:00+00:00")
        self.assertEqual(entry["status"],"stale")
        self.assertGreater(entry["ageDays"],14)

    @patch("mexico_fx.fetch_rows")
    def test_failed_feed_preserves_cache_other_feeds_refresh(self, fetch):
        def records(key, today):
            if key == "dollar":
                raise OSError("offline")
            return [(today.isoformat(),1.25)]
        fetch.side_effect = records
        cached = {"rows":[["2026-12-01",101.0]], "fetchedAt":"2026-12-02"}
        with tempfile.TemporaryDirectory() as loc:
            target = Path(loc) / "fx.json"
            target.write_text(json.dumps({"series":{"dollar":cached}}))
            fx.build_mexico_fx(target)
            out = json.loads(target.read_text())["series"]
            self.assertEqual(out["dollar"]["status"],"down")
            self.assertEqual(out["dollar"]["rows"],cached["rows"])
            self.assertEqual(out["dollar"]["fetchedAt"],cached["fetchedAt"])
            self.assertEqual(out["spot"]["status"],"ok")

    def test_nonpositive_fx_and_conflicting_values_are_invalid(self):
        for rows in [[("2026-12-01", 0)],[("2026-12-01",1),("2026-12-01",2)]]:
            with self.assertRaises(ValueError):
                fx.observations(rows,date(2026,12,14),positive=True)
