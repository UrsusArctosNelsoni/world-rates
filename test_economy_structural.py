import unittest
from datetime import date
from unittest.mock import Mock, patch

import economy_structural as structural


class StructuralTests(unittest.TestCase):
    def test_probes_only_released_calendar_months(self):
        self.assertEqual(next(structural.editions(date(2027, 3, 1))), (2026, "october"))
        self.assertEqual(next(structural.editions(date(2027, 4, 1))), (2027, "april"))

    def test_discovers_only_official_appendix_pdfs(self):
        links = structural.AppendixLinks(structural.OCTOBER_2026)
        links.feed('<a href="/release/appendix.pdf">Methodological and <b>Statistical Appendix</b></a>'
                   '<a href="/release/chapter.pdf">Online annexes</a>'
                   '<a href="https://example.com/msa.pdf">Statistical Appendix</a>')
        self.assertEqual(links.pdfs, ['https://www.imf.org/release/appendix.pdf'])

    def test_changed_pdf_requires_review(self):
        with self.assertRaisesRegex(ValueError, "three structural tables"):
            structural.extract("Fiscal Monitor without tables", 2026, "october", {})

    @patch("economy_structural.fetch", side_effect=OSError("source offline"))
    def test_archive_and_missing(self, fetch):
        emit = Mock()
        structural.collect({"USA": "United States", "ARG": "Argentina", "VEN": "Venezuela"}, emit)
        _, rows, error = emit.call_args.args
        self.assertIn("archived April 2026", error)
        self.assertLessEqual(fetch.call_count, 2)
        self.assertEqual(rows["USA"]["projected_r_g"], {"2026": -0.2})
        self.assertNotIn("gross_financing_need", rows["USA"])
        self.assertEqual(rows["ARG"]["gross_financing_need"], {"2026": 19.9})
        self.assertNotIn("VEN", rows)
