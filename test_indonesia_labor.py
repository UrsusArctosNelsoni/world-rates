import unittest
from io import BytesIO
import json
from unittest.mock import patch

import indonesia_labor as labor
from health_sources import sakernas_layers


def national_page(month):
    return f'''<h1>Dataset Ketenagakerjaan Indonesia — Sakernas {month}</h1>
        <strong>Periode data:</strong> {month} (Sakernas).
        <h2>Ringkasan indikator</h2><table>
        <tr><td>Angkatan kerja</td><td>155,37 juta</td><td>70,33% dari penduduk usia kerja</td></tr>
        <tr><td>Pengangguran terbuka</td><td>7,38 juta</td><td>TPT 4,75%</td></tr></table>
        <a href="https://www.bps.go.id/id/pressrelease/2026/11/05/169961">BPS</a>'''


class NationalSurveyTests(unittest.TestCase):
    def test_discovery_uses_newest_survey_month_and_verified_archive(self):
        prefix = labor.ARCHIVE + '/dataset/dataset-ketenagakerjaan-indonesia-sakernas-'
        paths = [prefix+'februari-2026/', prefix+'agustus-2026/', 'https://other.test/agustus-2026/']
        index = [{'subtype':'dataset', 'url':path} for path in paths]
        with patch('indonesia_labor.urlopen', side_effect=[
                BytesIO(json.dumps(index).encode()), BytesIO(national_page('Agustus 2026').encode())]) as get:
            self.assertEqual(labor.archive_release(), ('2026-08', [4.75,70.33], paths[1]))
            self.assertEqual([c.args[0] for c in get.call_args_list], [labor.SEARCH, paths[1]])

    def test_rejects_wrong_geography_period_denominator_and_source(self):
        page = national_page('Agustus 2026')
        for bad in [page.replace('Indonesia', 'Jakarta'), page.replace('Agustus', 'Mei',1),
                    page.replace('penduduk usia kerja', 'angkatan kerja'), page.replace('www.bps.go.id', 'other.test')]:
            with self.subTest(), self.assertRaises(ValueError):
                labor.archive_pair(bad, 'agustus 2026')

    @patch('indonesia_labor.archive_release')
    @patch('indonesia_labor.bps_quarterly')
    def test_primary_precedence_saved_history_and_stale_fallback(self, bps, archive):
        saved = {'values':{'IDN':{'2026-05':[4.65,70.57]}}}
        bps.side_effect = OSError()
        archive.return_value = ('2026-08',[4.75,70.33],'archive')
        result = labor.quarterly(saved,{})
        self.assertEqual(result['values']['IDN'], {'2026-05':[4.65,70.57], '2026-08':[4.75,70.33]})
        layer = sakernas_layers('employment', {'sakernas_quarterly':result})[-1]
        self.assertEqual(layer[1], 'archive')
        self.assertAlmostEqual(layer[2]['2026-08'], 66.989325)
        archive.return_value = ('2026-05',[4.65,70.57],'older')
        with self.assertRaises(ValueError):
            labor.quarterly(result,{})
        archive.return_value = ('2026-08',[4.75,70.33],'archive')
        bps.side_effect = None
        bps.return_value = {'2026-08':[4.76,70.34]}
        direct = labor.quarterly(result,{})
        self.assertEqual(direct['archiveUrls'], {})
        self.assertEqual(direct['values']['IDN']['2026-08'], [4.76,70.34])
