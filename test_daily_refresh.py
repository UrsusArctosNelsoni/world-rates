import unittest
from io import BytesIO
from datetime import date
from unittest.mock import patch

import policy_daily
from policy_sources import extend_policy, _series
from sources import JP, JP_ARCHIVE, download, observations


class DailyRefreshTests(unittest.TestCase):
    def test_current_japanese_file_with_localized_footer(self):
        raw = 'Date,10Y\n2025/1/30,1.0\n※Note'.encode('cp932')
        with patch('sources.urlopen', return_value=BytesIO(raw)):
            self.assertIn('※Note', download(JP))

    def test_japan_current_month_overlays_archive(self):
        files = {JP_ARCHIVE:'Date,10Y\n2025/1/30,1\n2025/1/31,1.1',
                 JP:'Date,10Y\n2025/1/31,1.2\n2025/2/3,1.3'}
        with patch('sources.download', side_effect=files.__getitem__):
            rows = observations('Japan')
        self.assertEqual([(r['date'], r['yields'][10]) for r in rows],
                         [('2025-01-30', 1), ('2025-01-31', 1.2), ('2025-02-03', 1.3)])

    def test_colombia_checks_the_indicator_and_published_date(self):
        html = ('<a>Tasa de política monetaria</a><script>bad data</script>'
                '<div>Consulte aquí la serie de datos</div><span>12,25 %</span><span>08/12/2026</span>')
        self.assertEqual(policy_daily.colombia(html.encode(), date(2026,12,8)), [('2026-12-08',12.25,12.25)])
        with self.assertRaises(ValueError):
            policy_daily.colombia(html.encode(), date(2026,12,7))
        with self.assertRaises(ValueError):
            policy_daily.colombia(html.replace('política monetaria', 'otra serie').encode(), date(2026,12,8))

    def test_morocco_reads_only_published_key_rate_points(self):
        html = b"var tmp_json_data = eval('[{x:1796684400000,y:9}]'); var policy_rate_json_data = eval('[{x:1796684400000,y:2.250},{x:1800000000000,y:9}]');"
        rows = policy_daily.morocco(html, date(2026,12,8))
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0][1:],(2.25,2.25))
        with self.assertRaises(ValueError):
            policy_daily.morocco(html.replace(b'policy_rate_json_data', b'other'), date(2026,12,8))

    def test_preserve_history_and_do_not_infer_decision_across_gap(self):
        base = _series([('2025-01-01',3,3),('2025-01-02',4,4)],url='BIS')
        merged = extend_policy(base,[('2025-01-01',3,3),('2025-02-01',4,4)],'Colombia')
        self.assertEqual(merged['rows'][:2],base['rows'])
        self.assertEqual(merged['lastChange'],base['lastChange'])
        self.assertIs(extend_policy(base,[('2025-01-01',3,3)],'Colombia'),base)
        self.assertIsNone(extend_policy(base,[('2025-02-01',5,5)],'Colombia')['lastChange'])
