const episodes = [
  {
    label: 'December 1994 · Exchange-rate band breaks',
    dates: ['1994-12-19', '1995-01-19', '1995-03-19'],
    description: 'The window starts the day before Mexico widened its exchange-rate band. Reserves had fallen while short-term dollar-indexed government debt had grown. Mexico floated the peso on December 22. This episode illustrates refinancing pressure under a defended band.',
    source: 'IMF · The Mexican Peso Crisis',
    url: 'https://www.elibrary.imf.org/view/journals/001/1996/006/article-A001-en.xml'
  },
  {
    label: 'August 2024 · Carry trades unwind',
    dates: ['2024-07-31', '2024-08-31', '2024-10-31'],
    description: 'The window starts just before the August sell-off. As volatility rose, investors cut positions funded in low-yield currencies, including the yen. The peso weakened during the unwind. Compare changes in both funding rates and volatility when reading today’s carry signal.',
    source: 'BIS · Carry off, carry on',
    url: 'https://www.bis.org/publications/qr-202409/carry-off-carry-on'
  },
  {
    label: 'Early 2023 · Peso appreciation',
    dates: ['2023-01-03', '2023-02-03', '2023-04-03'],
    description: 'The first three months from the year’s opening observation provide an appreciation example. In its review of 2023, the IMF identified Mexico’s interest-rate advantage, remittances and recovering tourism as sources of support for the peso.',
    source: 'IMF · Mexico 2023 Article IV staff report',
    url: 'https://www.imf.org/-/media/files/publications/cr/2023/english/1mexea2023003.pdf'
  }
];

const percent = new Intl.NumberFormat('en-US', {
  style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2
});

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(label, url) {
  const node = element('a', label);
  node.href = url;
  return node;
}

function quoteAt(rows, date) {
  const earliest = new Date(Date.parse(date) - 4 * 86400000).toISOString().slice(0, 10);
  return rows.findLast(([day, value]) => day >= earliest && day <= date && Number.isFinite(value) && value > 0);
}

const dayMs = 86400000;
function shift(day, n) {
  return new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
}

function nearDate(rows, target) {
  const oldest = shift(target, -4);
  return rows.findLast(row => row[0] <= target && row[0] >= oldest);
}

// Select cases by pre-window market moves only. Forward returns are display outcomes.
export function matchFxWindows(spotRows, market, today = new Date().toISOString().slice(0, 10)) {
  const dollar = market?.series?.dollar;
  if (market?.series?.spot?.status !== 'ok' || dollar?.status !== 'ok') return null;
  const dollarByDate = new Map(dollar.rows);
  const paired = [];
  for (const [date, spot] of spotRows) {
    const usd = dollarByDate.get(date);
    if (date <= today && Number.isFinite(spot) && spot > 0 && Number.isFinite(usd) && usd > 0) {
      paired.push([date, spot, usd]);
    }
  }
  function moves(row) {
    if (!row) return null;
    const prior = nearDate(paired, shift(row[0], -28));
    if (!prior) return null;
    return {date: row[0], from: prior[0], peso: prior[1] / row[1] - 1, dollar: row[2] / prior[2] - 1};
  }
  const latest = moves(paired.at(-1));
  if (!latest || latest.date < shift(today, -14)) return null;
  const monthEnds = new Map();
  for (const row of paired) monthEnds.set(row[0].slice(0, 7), row);
  const candidates = [];
  for (const [month, row] of monthEnds) {
    const [year, m] = month.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
    if (row[0] < shift(monthEnd,-4) || shift(row[0],90) >= latest.from) continue;
    const input = moves(row);
    if (!input) continue;
    const ends = [30, 90].map(n => quoteAt(spotRows, shift(row[0], n)));
    if (ends.some(end => !end)) continue;
    const distance = Math.hypot(input.peso - latest.peso, input.dollar - latest.dollar);
    candidates.push({...input, distance, end: shift(row[0],90), outcomes: ends.map(q=>({date:q[0], move:row[1]/q[1]-1}))});
  }
  if (candidates.length < 24) return null;
  candidates.sort((a,b)=>a.distance-b.distance || b.date.localeCompare(a.date));
  const selected = [];
  for (const item of candidates) {
    if (selected.every(other => item.from > other.end || item.end < other.from)) selected.push(item);
    if (selected.length === 3) break;
  }
  return selected.length === 3 ? {latest, selected, count:candidates.length} : null;
}

function matchedCases(body, spotRows, market) {
  body.append(element('h3','Past month-ends with similar FX moves'));
  const result = matchFxWindows(spotRows, market);
  if (!result) {
    body.append(element('p','Comparison unavailable. Requires current peso and broad-dollar observations on a common date, 24 usable historical month-ends and three separate comparison windows.'));
    return;
  }
  const {latest,selected,count} = result;
  body.append(element('p','Latest common window · '+latest.from+' to '+latest.date+' · Peso '+percent.format(latest.peso)+' · Broad dollar '+percent.format(latest.dollar)+'.'));
  const table = element('table');
  table.className = 'dt-table';
  const header = table.createTHead().insertRow();
  for (const label of ['Historical window', 'Peso move', 'Broad dollar move', 'Peso 30 days later', 'Peso 90 days later']) {
    const cell = element('th',label); cell.scope='col';header.append(cell);
  }
  const tbody = table.createTBody();
  for (const episode of selected) {
    const row=tbody.insertRow(), label=element('th',episode.from+' to '+episode.date);
    label.scope='row';row.append(label);
    for (const value of [episode.peso, episode.dollar])row.insertCell().textContent=percent.format(value);
    for (const outcome of episode.outcomes){
      const cell=row.insertCell();cell.textContent=percent.format(outcome.move);
      cell.append(element('small',outcome.date));
    }
  }
  body.append(table);
  const explanation=element('p','Among '+count+' eligible month-ends, we rank distances between the 28-day moves in the peso’s USD value and the broad dollar index. Each percentage-point difference carries equal weight in Euclidean distance. We show the three closest non-overlapping windows. All 90-day outcomes end before the current comparison window. These cases compare market prices only. Funding, reserves and policy conditions can differ. ');
  explanation.append(link('Federal Reserve broad dollar index','https://fred.stlouisfed.org/series/DTWEXBGS'));
  body.append(explanation);
}

export function renderFxHistory(spotRows = [], market) {
  const details = element('details');
  details.className = 'us-disclosure';
  details.append(element('summary', 'Historical comparisons · peso gains and losses'));
  const body = element('div');
  body.className = 'us-detail-content';
  details.append(body);
  matchedCases(body, spotRows || [], market);
  body.append(element('h3','Historical case studies'));
  body.append(element('p', 'These three retrospective case studies illustrate different mechanisms. Their selection and outcomes cannot establish the probability of a similar move today.'));
  const table = element('table');
  table.className = 'dt-table';
  const header = table.createTHead().insertRow();
  for (const title of ['Episode', 'Starting rate (MXN per USD)', 'Peso return · 1 month', 'Peso return · 3 months']) {
    const th = element('th', title);
    th.scope = 'col';
    header.append(th);
  }
  const tbody = table.createTBody();
  body.append(table);
  for (const episode of episodes) {
    const [start, ...ends] = episode.dates.map(date => quoteAt(spotRows || [], date));
    const row = tbody.insertRow();
    const label = element('th', episode.label);
    label.scope = 'row';
    row.append(label);
    const base = row.insertCell();
    base.textContent = start ? start[1].toFixed(4) : 'Unavailable';
    base.append(element('small', start?.[0] || 'Target ' + episode.dates[0]));
    for (const end of ends) {
      const cell = row.insertCell();
      if (start && end) {
        const move = start[1] / end[1] - 1;
        cell.textContent = percent.format(move);
        if (move !== 0) cell.className = move > 0 ? 'favorable' : 'adverse';
        cell.append(element('small', end[0] + ' · ' + end[1].toFixed(4)));
      } else cell.textContent = 'Unavailable';
    }
    const note = element('p');
    note.append(element('strong', episode.label + '. '), episode.description + ' ', link(episode.source, episode.url));
    body.append(note);
  }
  const method = element('p', 'Returns show the change in the dollar value of one peso, excluding interest. A positive sign means appreciation. Endpoints use the last published quote on or before each calendar date, within four days. ');
  method.append(link('Federal Reserve daily exchange rates via FRED', 'https://fred.stlouisfed.org/series/DEXMXUS'));
  body.append(method);
  return details;
}
