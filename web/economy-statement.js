import {latestPeriod,periodSource} from './economic-period.js';
import {addFieldHelp} from './field-help.js';
import {accountOutline,reviewReason} from './economy-accounts.js';
// Stocks and ratios available only quarterly use the reported fourth quarter.
const yearEnd = new Set(['credit_gap', 'dsr_gap', 'fx_debt_share', 'nonresident_debt_share']);
const signals = {
  short_debt_reserves_wdi: [-1, 'A lower ratio means reserves cover more short-term debt.'],
  reserves_gdp: [1, 'A higher ratio means a larger reserve buffer relative to GDP.'],
  niip: [1, 'A higher net position means more external assets relative to liabilities in reported currency.'],
  reserves: [1, 'Higher reported reserve assets mean a larger gross reserve buffer.'],
  niip_gdp: [1, 'A higher ratio means a stronger net external asset position relative to GDP.'],
  government_debt: [-1, 'A lower ratio means a smaller gross public debt burden relative to GDP.'],
  fx_debt_share: [-1, 'A lower foreign-currency share reduces direct currency exposure, before hedging.'],
  gross_financing_need: [-1, 'A lower funding requirement reduces near-term financing pressure.'],
  projected_r_g: [-1, 'A lower interest–growth differential eases debt dynamics, other things equal.']
};
const componentBalances = new Set(['goods_services', 'goods', 'services', 'primary_income', 'secondary_income']);
const neutral = 'Direction only. Its economic meaning depends on country conditions.';
const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const small = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 2});
const format = v => (v !== 0 && Math.abs(v) < 0.01 ? small : fmt).format(v);

export function annualValue(series, year) {
  const values = series?.values;
  if (Number.isFinite(values?.[year])) return values[year];
  if (series && yearEnd.has(series.key) && Number.isFinite(values?.[year + '-Q4'])) return values[year + '-Q4'];
  return null;
}

function periodNumber(key, quarterly) {
  if (!quarterly) return /^\d{4}$/.test(key) ? Number(key) : null;
  const match = /^(\d{4})-Q([1-4])$/.exec(key);
  return match ? Number(match[1])*4 + Number(match[2])-1 : null;
}
function periodKey(index, quarterly) {
  return quarterly ? Math.floor(index/4)+'-Q'+(index%4+1) : String(index);
}
function tableValue(series, index, quarterly) {
  if (!quarterly) return annualValue(series,index);
  const value=series?.values?.[periodKey(index,true)];
  return Number.isFinite(value) ? value : null;
}

export function yearChange(key, current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const delta = current - previous;
  let [polarity, reason] = signals[key] || [0, neutral];
  if (Math.min(current,previous)<0 && ['current_account','ca_gdp','budget_balance'].includes(key)) {
    polarity=1;
    reason=key==='budget_balance' ? 'A narrower deficit reduces the fiscal financing gap; the growth impact depends on the cycle.'
      : 'A narrower current-account deficit reduces the external financing gap. The underlying cause still matters.';
  }
  if (Math.min(current,previous)<0 && componentBalances.has(key)) {
    polarity=1;
    reason='A narrower deficit in this component reduces its drag on the current-account balance.';
  }
  const assessment = polarity * Math.sign(delta);
  return {delta, symbol: delta > 0 ? '↑' : delta < 0 ? '↓' : '→',
    tone: assessment > 0 ? 'favorable' : assessment < 0 ? 'adverse' : 'neutral',
    reason: delta === 0 ? 'No change from the previous period.' : reason};
}

export function mountStatement(root, {names, slug, rows, feeds, openChart, node, compareHost, onPeer}) {
  const primary=Object.fromEntries(rows.map(s=>[s.key,s]));
  const expanded=new Set();
  const params = new URL(location.href).searchParams;
  const controls = node('div', undefined, 'statement-controls');
  const selector = node('select'), end = node('select'), section = node('select');
  function field(label, control) {
    const caption=node('span',label);
    const wrap = node('label');wrap.append(caption);
    control.setAttribute('aria-label',label);
    wrap.append(control);
    controls.append(wrap);return caption;
  }
  selector.dataset.countryPicker='';
  selector.add(new Option('Choose a country…', ''));
  for (const [id, name] of Object.entries(names).sort((a,b)=>a[1].localeCompare(b[1]))) {
    if (id !== slug) selector.add(new Option(name, id));
  }
  section.add(new Option('All indicators', ''));
  for (const group of new Set(rows.map(s=>s.group))) section.add(new Option(group, group));
  section.value = params.get('econSection') || '';
  const freq=node('select');
  freq.add(new Option('Annual','annual'));freq.add(new Option('Quarterly','quarterly'));
  const periods=Object.assign({},...rows.filter(s=>!['projected_r_g','gross_financing_need'].includes(s.key)).map(s=>s.values));
  const newest=latestPeriod(periods);
  const chosen=params.get('econTableFreq');
  let quarterly=chosen==='quarterly' || (chosen!=='annual' && !params.has('econYear') && newest?.includes('-Q'));
  freq.value=quarterly?'quarterly':'annual';
  const compareLabel=field('Compare with',selector).parentElement;compareHost.append(compareLabel);
  field('Table frequency',freq);
  const endLabel=field('Through year',end);field('Section',section);
  const coverage=node('p',undefined,'econ-muted');
  const comparisonBasis=node('span');

  const legend = node('p', undefined, 'statement-legend');
  legend.append(comparisonBasis, node('span','green · easing pressure','favorable'), ' / ',
    node('span','red · rising pressure','adverse'), ' / gray · context-dependent or unchanged. Arrows show direction.');
  const methodology = node('details');
  methodology.append(node('summary','How to read the signals'),node('p','Read each color as a change in a specific exposure. For example, a narrowing current-account deficit reduces the external financing gap, even if weaker domestic demand caused it. Changes between two surpluses, imports, or inflation readings need more context and use gray. Compare ratios to account for country size. Annual tables use Q4 for quarterly-only credit and debt indicators. Quarterly tables use reported quarters. Seasonal patterns can affect quarter-over-quarter comparisons. Review thresholds use annual data.'));
  const reviewKey=node('span','! Deep red · review threshold','review-key');
  legend.append(' ',reviewKey);
  const methodologyNote=node('p','Review screens apply the same reference levels across countries. A three-year current-account average below −4% of GDP or a net investment position below −35% of GDP uses European Commission scoreboard reference levels. Short-term external debt above 100% of reserves uses a World Bank original-maturity proxy. Hover, focus, or tap a marked cell for its figures.');
  const source=node('a','European Commission scoreboard');source.href='https://economy-finance.ec.europa.eu/economic-governance-framework/macroeconomic-imbalance-procedure/scoreboard_en';
  methodologyNote.append(' ',source);methodology.append(methodologyNote);
  const tooltip=node('div',undefined,'review-tooltip');tooltip.id='economic-review-reason';tooltip.setAttribute('role','tooltip');tooltip.hidden=true;
  let activeCell,leaveTimer;
  function onEscape(e){if(e.key==='Escape')closeTip();}
  function outside(e){if(!activeCell?.contains(e.target) && !tooltip.contains(e.target))closeTip();}
  function closeTip(){
    clearTimeout(leaveTimer);activeCell?.removeAttribute('aria-describedby');activeCell=null;tooltip.hidden=true;
    window.removeEventListener('scroll',positionTip,true);window.removeEventListener('resize',positionTip);
    document.removeEventListener('keydown',onEscape);document.removeEventListener('pointerdown',outside,true);
  }
  function positionTip(){
    if(!activeCell)return;
    const rect=activeCell.getBoundingClientRect(), box=tooltip.getBoundingClientRect();
    const clip=scroller.getBoundingClientRect();
    if(rect.bottom<=Math.max(0,clip.top) || rect.top>=Math.min(innerHeight,clip.bottom) ||
       rect.right<=Math.max(0,clip.left) || rect.left>=Math.min(innerWidth,clip.right)){closeTip();return;}
    tooltip.style.left=Math.max(8,Math.min(rect.left,innerWidth-box.width-8))+'px';
    tooltip.style.top=(rect.bottom+box.height+4<innerHeight?rect.bottom+3:Math.max(5,rect.top-box.height-3))+'px';
  }
  function showTip(cell){
    closeTip();activeCell=cell;tooltip.textContent=cell.dataset.reason;tooltip.hidden=false;
    cell.setAttribute('aria-describedby',tooltip.id);
    window.addEventListener('scroll',positionTip,true);window.addEventListener('resize',positionTip);
    document.addEventListener('keydown',onEscape);document.addEventListener('pointerdown',outside,true);positionTip();
  }
  const info = node('p', undefined, 'econ-muted');
  info.setAttribute('role','status');
  const scroller = node('div', undefined, 'statement-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('aria-label','Economic indicators table, scroll for more columns and rows');
  root.append(controls, coverage, legend, methodology, scroller,tooltip);compareHost.append(info);
  tooltip.onpointerenter=()=>clearTimeout(leaveTimer);
  tooltip.onpointerleave=closeTip;
  let peer = null, peerFeeds = {}, requested = 0;
  const selectedEnds={
    annual:periodNumber(params.get('econYear') || '',false),
    quarterly:periodNumber(params.get('econQuarter') || '',true)
  };
  let through, firstPeriod;

  function save(key, value) {
    const url = new URL(location.href);
    if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
  }
  function updatePeriods() {
    const available=new Set();
    const series=peer ? [...rows,...Object.values(peer)] : rows;
    for (const s of series) {
      for (const [key,value] of Object.entries(s.values || {})) {
        if (!Number.isFinite(value)) continue;
        let index=periodNumber(key,quarterly);
        if(index===null && !quarterly && yearEnd.has(s.key) && /^\d{4}-Q4$/.test(key)) index=Number(key.slice(0,4));
        if(index!==null)available.add(index);
      }
    }
    endLabel.textContent=quarterly?'Through quarter':'Through year';
    end.setAttribute('aria-label',endLabel.textContent);
    reviewKey.hidden=quarterly;
    comparisonBasis.textContent=quarterly?'Change from the prior quarter: ':'Change from the prior year: ';
    end.replaceChildren();end.disabled=!available.size;
    firstPeriod=available.size?Math.min(...available):null;
    const last=available.size?Math.max(...available):null;
    if (last!==null) {
      for(let i=last;i>=firstPeriod;i--){
        const key=periodKey(i,quarterly);end.add(new Option(key.replace('-',' '),key));
      }
      const target=selectedEnds[freq.value] ?? last;
      through=Math.max(firstPeriod,Math.min(last,target));end.value=periodKey(through,quarterly);
    } else through=null;
    const snapshots=[[names[slug],primary]];
    if(peer)snapshots.push([names[selector.value],peer]);
    coverage.textContent=snapshots.map(([name,data])=>{
      const periods=Object.keys(data.current_account?.values || {}).filter(k=>periodNumber(k,quarterly)!==null).sort();
      return name+' current account · '+(periods.at(-1)?.replace('-',' ') || 'no reported period');
    }).join('  |  ')+(quarterly?'. Gaps indicate unreported quarters or annual-only indicators.':'. Select Quarterly for releases within the year.');
  }
  function valueCell(row, s, index, country, health, dataset) {
    const cell=row.insertCell(), value=tableValue(s,index,quarterly);
    if (value===null) {cell.textContent='—';cell.title=quarterly?'No reported observation for this quarter':'No reported value';return;}
    const period=periodKey(index,quarterly).replace('-',' ');
    const change=yearChange(s.key,value,tableValue(s,index-1,quarterly));
    cell.append(node('span',format(value),change?.tone || 'neutral'));
    if (change) {
      const unit = s.unit.includes('%') || s.unit === 'pp' ? 'pp' : 'bn';
      const sign = change.delta > 0 ? '+' : change.delta < 0 ? '−' : '';
      const badge = node('small',change.symbol+' '+sign+format(Math.abs(change.delta))+' '+unit,change.tone);
      const explanation = country+' · '+period+' vs '+periodKey(index-1,quarterly).replace('-',' ')+' · '+change.tone+'. '+change.reason;
      badge.title = explanation; badge.setAttribute('aria-label',badge.textContent+'. '+explanation); cell.append(badge);
    } else cell.title = quarterly?'Prior calendar quarter unavailable':'Prior calendar year unavailable';
    const reason=!quarterly && reviewReason(s.key,dataset,index);
    if (reason) {
      cell.classList.add('review-cell');cell.tabIndex=0;
      cell.dataset.reason=country+' · '+period+' · '+s.label+'. '+reason;
      cell.removeAttribute('title');
      cell.querySelector('[title]')?.removeAttribute('title');
      cell.append(node('small','! Review','review-marker'));
      cell.onpointerenter=cell.onfocus=cell.onclick=()=>showTip(cell);
      cell.onpointerleave=()=>{leaveTimer=setTimeout(closeTip,150);};
      cell.onblur=closeTip;
      cell.onkeydown=e=>{if(e.key==='Escape')closeTip();};
    }
    if (health && health.status !== 'ok') {
      const text = health.status === 'archived' ? 'Earlier edition' : 'Feed down';
      cell.append(node('small',text,'econ-warning'));
    }
  }
  function header(row, text, scope) {
    const th = node('th',text);th.scope = scope;row.append(th);return th;
  }
  function draw() {
    closeTip();
    if(through===null){scroller.replaceChildren(node('p','No '+freq.value+' observations for the selected economies.'));return;}
    const periods=Array.from({length:5},(_,i)=>through-4+i).filter(i=>i>=firstPeriod);
    const table = node('table');table.setAttribute('aria-label',freq.value+' economic indicators for '+names[slug]+(peer?' and '+names[selector.value]:''));
    const thead = table.createTHead(), top = thead.insertRow();
    const indicator = header(top,'Indicator / unit','col');
    indicator.rowSpan = peer ? 2 : 1;
    const subs = peer ? thead.insertRow() : null;
    for (const index of periods) {
      const th = header(top, periodKey(index,quarterly).replace('-',' '), peer?'colgroup':'col');
      if (peer) {th.colSpan=2;header(subs,names[slug],'col');header(subs,names[selector.value],'col');}
    }
    for (const group of new Set(rows.map(s=>s.group))) {
      if (section.value && section.value!==group) continue;
      const body=table.createTBody();
      const heading=header(body.insertRow(),group,'rowgroup');heading.colSpan=1+periods.length*(peer?2:1);heading.className='statement-group';
      addFieldHelp(heading,group,group);
      for (const entry of accountOutline(group,primary,expanded)) {
        const {key,series:s,branch,depth}=entry;
        const row=body.insertRow(), label=header(row,'','row');
        row.dataset.account=key;
        const line=node('div',undefined,'account-line');
        line.style.setProperty('--depth',depth);
        const action=node('button',entry.label);
        action.type='button';line.append(action);label.append(line);
        if (branch) {
          action.dataset.disclose=key;
          action.setAttribute('aria-expanded',String(expanded.has(key)));
          action.onclick=()=>{
            if(expanded.has(key))expanded.delete(key);else expanded.add(key);
            draw();scroller.querySelector('[data-disclose="'+key+'"]')?.focus({preventScroll:true});
          };
          if(s){
            const chart=node('button','↗','account-chart');chart.type='button';
            chart.setAttribute('aria-label','Open chart for '+s.label);chart.title='Open indicator chart';
            chart.onclick=()=>openChart(s,freq.value);line.append(chart);
          }
        } else action.onclick=()=>openChart(s,freq.value);
        addFieldHelp(line,key,entry.label,s);
        if (!s) {row.insertCell().colSpan=periods.length*(peer?2:1);continue;}
        const unit=node('small',s.unit+(!quarterly && yearEnd.has(s.key)?' · year-end Q4':''));
        unit.style.setProperty('--depth',depth);unit.className='account-unit';label.append(unit);
        for (const index of periods) {
          valueCell(row,s,index,names[slug],feeds[periodSource(s,quarterly).feed],primary);
          if (peer) valueCell(row,peer[key],index,names[selector.value],peerFeeds[periodSource(peer[key],quarterly).feed],peer);
        }
      }
    }
    scroller.replaceChildren(table);
  }
  async function compare() {
    const id = selector.value, ticket=++requested;
    peer=null;peerFeeds={}; onPeer(null);info.replaceChildren();
    save('econPeer',id);updatePeriods();draw();
    if (!id) return;
    info.textContent='Loading '+names[id]+'…';
    try {
      const response=await fetch('/economy/'+encodeURIComponent(id)+'.json');
      if (!response.ok) throw new Error('Snapshot unavailable');
      const data=await response.json();
      if (!data.series || Array.isArray(data.series) || typeof data.series!=='object') throw new Error('Invalid snapshot');
      if (ticket!==requested) return;
      peer=Object.fromEntries(Object.entries(data.series).map(([key,s])=>[key,{...s,key}]));
      peerFeeds=data.feeds || {};onPeer(data);info.textContent='';updatePeriods();draw();
    } catch {
      if (ticket!==requested) return;
      const retry=node('button','Retry comparison');retry.type='button';retry.onclick=compare;
      info.replaceChildren('Comparison data unavailable for '+names[id]+'. ',retry);
    }
  }
  freq.onchange=()=>{
    quarterly=freq.value==='quarterly';save('econTableFreq',freq.value);updatePeriods();draw();
  };
  end.onchange=()=>{
    through=periodNumber(end.value,quarterly);selectedEnds[freq.value]=through;
    save('econTableFreq',freq.value);save(quarterly?'econQuarter':'econYear',end.value);draw();
  };
  section.onchange=()=>{save('econSection',section.value);draw();};
  selector.onchange=compare;
  const initial=params.get('econPeer');
  if (initial && initial!==slug && Object.hasOwn(names,initial)) selector.value=initial;
  compare();
}
