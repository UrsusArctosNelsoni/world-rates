export const agencies = ['S&P', "Moody's", 'Fitch', 'DBRS'];
const scales = {
  'S&P': 'AAA AA+ AA AA- A+ A A- BBB+ BBB BBB- BB+ BB BB- B+ B B- CCC+ CCC CCC- CC C SD D'.split(' '),
  "Moody's": 'Aaa Aa1 Aa2 Aa3 A1 A2 A3 Baa1 Baa2 Baa3 Ba1 Ba2 Ba3 B1 B2 B3 Caa1 Caa2 Caa3 Ca C'.split(' '),
  DBRS: ['AAA', ...['AA','A','BBB','BB','B','CCC','CC','C'].flatMap(g => [g+' (high)',g,g+' (low)']), 'SD','D']
};
scales.Fitch = scales['S&P'].map(g => g === 'SD' ? 'RD' : g);
export const ratingScale = agency => scales[agency] || [];
const floor = {'S&P':'BBB-', Fitch:'BBB-', "Moody's":'Baa3', DBRS:'BBB (low)'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

export function latestRatings(rows = []) {
  const result = new Map();
  for (const row of rows) {
    const prior = result.get(row.agency);
    if (!prior || row.date >= prior.date) result.set(row.agency, row);
  }
  return result;
}

export function gradeBand(agency, grade) {
  const scale = ratingScale(agency), rank = scale.indexOf(grade);
  if (rank < 0) return {tone:'', label:grade === 'NR' ? 'Not rated' : 'Grade unavailable'};
  return rank <= scale.indexOf(floor[agency])
    ? {tone:'pos', label:'Investment grade'}
    : {tone:'neg', label:'Below investment grade'};
}

function actionTone(action) {
  if (/\b(?:review|watch|potential|possible|may|could|risk of|considering)\b/i.test(action)) return '';
  const up = /\b(?:upgrad(?:e|es|ed)|rais(?:e|es|ed))\b/i.test(action);
  const down = /\b(?:downgrad(?:e|es|ed)|lower(?:s|ed)?)\b/i.test(action);
  return up === down ? '' : up ? 'pos' : 'neg';
}

export function ratingCell(row) {
  if (!row) return '—';
  const {tone,label} = gradeBand(row.agency,row.grade);
  return '<span class="'+tone+'"><b>'+escape(row.grade)+'</b> · '+label+'</span>';
}
export function actionCell(action) {
  if (!action) return 'Not reported';
  return '<span class="'+actionTone(action)+'">'+escape(action)+'</span>';
}
function outlookCell(value) {
  if (!value) return 'Not reported';
  return value === 'none' ? 'No outlook' : escape(value[0].toUpperCase()+value.slice(1));
}
export const ratingHeaders = ['Rating agency','Rating','Outlook','Last update','Action'];
export function ratingRows(entries) {
  const latest = latestRatings(entries);
  return agencies.map(agency => {
    const r = latest.get(agency);
    if (!r) return [escape(agency),'No data','—','—','—'];
    let stamp = escape(r.date || 'Undated');
    if (r.source?.includes('normalized annual observations')) stamp += ' (snapshot)';
    if (/^https:\/\//i.test(r.url)) stamp = '<a href="'+escape(r.url)+'" title="'+escape(r.source)+'">'+stamp+'</a>';
    return [escape(agency),ratingCell(r),outlookCell(r.outlook),stamp,actionCell(r.action)];
  });
}
