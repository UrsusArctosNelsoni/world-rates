import unittest
from refresh_audit import change, record
from macro_pressure import _benchmark_history
from indonesia_labor import national_table, api_table
from quarterly_fiscal import japan_budget
from unittest.mock import patch
from io import BytesIO


class RefreshAuditTests(unittest.TestCase):
    def test_new_revision_backfill_and_loss(self):
        original = record({'2025-Q1':1,'2025-Q2':2})
        self.assertIsNone(change(original,record({'2025-Q2':2,'2025-Q1':1})))
        for expected, updated in [('Revised observations',{'2025-Q1':0,'2025-Q2':2}),
                                  ('Backfill',{'2024-Q4':1,'2025-Q1':1,'2025-Q2':2}),
                                  ('New period',{'2025-Q1':1,'2025-Q2':2,'2025-Q3':2}),
                                  ('Reduced history',{'2025-Q1':1}), ('Coverage lost',{})]:
            self.assertEqual(change(original, record(updated)),expected)
        self.assertEqual(change(None,original),'New coverage')

    def test_japan_nonfinancial_row_and_exact_quarter(self):
        from openpyxl import Workbook
        book=Workbook()
        sheet=book.active
        sheet.title='GGO'
        for row in [('Time series SDDS Plus : General Government Operations',),('(Billion Yen)',),
                    ('','2025Q3','2025Q4','2026Q1'),('Net operating balance',7,7,7),
                    ('Net lending/borrowing',1,None,2),('Net acquisition of financial assets',7,7,7)]:
            sheet.append(row)
        binary=BytesIO()
        book.save(binary)
        with patch('quarterly_fiscal.read_feed',return_value=binary.getvalue()), patch('quarterly_fiscal.nominal_gdp',
                return_value={('JPN','2025-Q3'):20e9,('JPN','2025-Q4'):20e9}):
            self.assertEqual(japan_budget({'JPN'},'2025'),{'JPN':{'2025-Q3':5}})

    def test_current_curve_without_quarter_history_uses_one_ecb_series(self):
        current = '2026-Q3'
        history = {'threshold':1.5, 'rows':[], 'sources':[['Daily curve','daily']], 'quotes':{}}
        benchmark = dict(source='ECB',url='monthly',available=False,values={'2026-06-30':2.807,'2026-09-30':3.287})
        _benchmark_history(history, benchmark, [current], current)
        self.assertEqual(history['rows'], [[current,0.48,32,0]])
        self.assertEqual(history['quotes'][current]['referenceLevel'],2.807)
        self.assertEqual(history['quotes'][current]['level'],3.287)
        self.assertEqual(history['sources'],[['ECB · cached','monthly']])
        primary = {'rows':[[current,1,67,0]],'sources':[['Daily curve','daily']], 'quotes':{}}
        _benchmark_history(primary, benchmark, [current], current)
        self.assertEqual(primary['sources'],[['Daily curve','daily']])

    def test_bps_matched_observed_months(self):
        table='<table><tr><th>Quarterly Population aged 15 years and over according to type of activity 2026</th></tr>'
        table+='<tr><th>February</th><th>May</th><th>August</th><th>November</th></tr>'
        for label, cells in [('a. Tingkat Partisipasi Angkatan Kerja (%)',[70.56,70.57,'-','-']),
                             ('d. Tingkat Pengangguran Terbuka (%)',[4.68,4.65,4.75,'-'])]:
            table+='<tr>'+''.join('<td>'+str(x)+'</td>' for x in [label,*cells])+'</tr>'
        self.assertEqual(national_table(table+'</table>'),{'2026-02':[4.68,70.56],'2026-05':[4.65,70.57]})
        source=dict(status='OK',var=[dict(val=2561)],turvar=[dict(val=0)],tahun=[dict(val=126,label='2026')],
                    turtahun=[dict(label='Februari',val=2)],vervar=[dict(val=1,label='Tingkat Pengangguran Terbuka'),
                    dict(val=2,label='Tingkat Partisipasi Angkatan Kerja')],datacontent={'1256101262':4.68,'2256101262':70.56})
        self.assertEqual(api_table(source),{'2026-02':[4.68,70.56]})
