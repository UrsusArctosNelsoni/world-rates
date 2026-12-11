import unittest
from datetime import date
from uk_gilts import parse_gilt_csv


class GiltTests(unittest.TestCase):
    def test_maturities_missing_negative_future_and_order(self):
        sample = ('DATE,IUDMNPY,IUDLNPY,IUDSNPY\n'
                  '01 Jun 2021,1.5,,0\n'
                  '28 May 2021,0.5,1.25,-0.1\n'
                  '02 Jun 2021,1.25,2.1,1.0\n'
                  '31 May 2021,..,..,..\n')
        rows = parse_gilt_csv(sample, date(2021, 6, 1))
        self.assertEqual(rows, [
            {'date': '2021-05-28', 'yields': {5: -0.1, 10: 0.5, 20: 1.25}},
            {'date': '2021-06-01', 'yields': {5: 0, 10: 1.5}},
        ])

    def test_no_silent_feed_shape_change(self):
        with self.assertRaises(ValueError):
            parse_gilt_csv('DATE,SONIA\n01 Jun 2021,1.2')
