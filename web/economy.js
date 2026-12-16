import {periodSource} from './economic-period.js';
import {drawChart} from './macro-comparisons.js';
import {addFieldHelp} from './field-help.js';
import {globalEconomyView} from './rate-navigation.js';
import {mountDashboards} from './econ-dashboards.js';
import {mountStatement,yearChange} from './economy-statement.js';
// A country file is loaded on demand. Economic series can have distinct reporting lags.
const sections = ['Balance of payments', 'International investment position', 'Fragility indicators'];
const formatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const fineFormatter = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 3});
const dateFormat = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

function button(label, action, css) {
  const control = node('button', label, css);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function number(value) {
  return (value !== 0 && Math.abs(value) < .001 ? fineFormatter : formatter).format(value);
}

function quantity(value, unit) {
  const u = String(unit ?? '').trim();
  return number(value) + (u === '%' ? '%' : u ? ' ' + u : '');
}

function reading(point, text) {
  const value=node('b',text,point?.signal.tone || 'neutral');
  if(point){
    const signal=point.signal;
    if(signal.symbol)value.append(' '+signal.symbol);
    value.title=signal.description;
    value.setAttribute('aria-label',text+'. '+signal.description);
  }
  return value;
}

function humanDate(raw) {
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? dateFormat.format(parsed) : 'Unknown';
}

function observation(period, value) {
  const match = /^(\d{4})(?:-?Q([1-4]))?$/i.exec(period);
  if (!match || !Number.isFinite(value)) return null;
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  const freq = quarter ? 'quarterly' : 'annual';
  const end = Date.UTC(year, quarter ? quarter * 3 : 12, 0);
  return {label: quarter ? year + ' Q' + quarter : String(year), t: quarter ? year * 4 + quarter - 1 : year,
          end, freq, value};
}

function normalize(raw) {
  const series = Object.entries(raw.series || {}).filter(([,v]) => v && typeof v === 'object');
  return series.map(([key, metadata]) => {
    const points = {annual: [], quarterly: []};
    for (const [period, value] of Object.entries(metadata.values || {})) {
      const p = observation(period, value);
      if (p) points[p.freq].push(p);
    }
    for (const values of Object.values(points)) {
      values.sort((a,b) => a.t - b.t);
      for (const [i, point] of values.entries()) {
        const prior = values[i-1];
        const change = prior?.t === point.t-1 && yearChange(key,point.value,prior.value);
        point.signal = change
          ? {tone:change.tone, symbol:change.symbol, description:change.tone+' vs '+prior.label+'. '+change.reason}
          : {tone:'neutral', symbol:'', description:'Prior calendar '+(point.freq==='annual'?'year':'quarter')+' unavailable.'};
      }
    }
    return {key, ...metadata, label: metadata.label || key, group: metadata.group || 'Other indicators', points};
  });
}

function latest(series) {
  return [series.points.annual.at(-1), series.points.quarterly.at(-1)].filter(Boolean)
    .sort((a,b) => b.end - a.end)[0];
}

// The flag describes observation age only. It never substitutes for a provider release date.
function aged(point) {
  const limitDays = point.freq === 'annual' ? 730 : 548;
  return Date.now() - point.end > limitDays * 86400000;
}

function sourceLink(series) {
  const text = series.source || series.feed || 'Source unavailable';
  let url;
  try { url = new URL(series.sourceUrl || ''); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol)) return document.createTextNode(text);
  const a = node('a', text);
  a.href = url.href;
  a.rel = 'noopener noreferrer';
  a.target = '_blank';
  return a;
}

function indicatorDates(root, groups, series, feeds) {
  const details=node('details',undefined,'econ-feeds');
  details.append(node('summary','Latest observations by indicator'));
  const wrap=node('div',undefined,'econ-scroll');
  const table=node('table',undefined,'indicator-dates');
  table.setAttribute('aria-label','Latest country observations by indicator');
  const header=table.createTHead().insertRow();
  for(const title of ['Indicator','Latest annual','Latest quarterly','Source check']){
    const th=node('th',title);th.scope='col';header.append(th);
  }
  for(const group of groups){
    const body=table.createTBody();
    const heading=node('th',group);heading.scope='rowgroup';heading.colSpan=4;body.insertRow().append(heading);
    for(const s of series.filter(s=>s.group===group)){
      const row=body.insertRow();
      const th=node('th',s.label);th.scope='row';row.append(th);
      for(const freq of ['annual','quarterly']){
        const point=s.points[freq].at(-1);
        const cell=row.insertCell();
        cell.textContent=point?point.label:'—';
        if(point && aged(point)){cell.append(node('small',' · older observation','econ-warning'));}
      }
      const feed=feeds[periodSource(s,latest(s)?.freq==='quarterly').feed] || {};
      const labels={ok:'Checked',down:'Refresh failed',archived:'Earlier edition'};
      row.insertCell().textContent=(labels[feed.status] || 'Unknown')+' · '+humanDate(feed.checkedAt);
    }
  }
  wrap.append(table);details.append(wrap);root.append(details);
}

function feedInfo(root, feeds) {
  const details=node('details',undefined,'econ-feeds');
  details.append(node('summary','Source availability'));
  const entries=Object.entries(feeds).filter(([,feed])=>feed&&typeof feed==='object');
  if(!entries.length)details.append(node('p','No source checks were recorded.'));
  for(const [name,feed] of entries){
    const item=node('div',undefined,'econ-feed-row');
    const statusLabel={ok:'Available',archived:'Stale · earlier edition',down:'Unavailable'};
    item.append(node('strong',feed.label || name), node('span',statusLabel[feed.status] || 'Status unknown',feed.status==='ok'?'':'econ-warning'));
    const dates=['Checked '+humanDate(feed.checkedAt),'Last success '+humanDate(feed.successAt)];
    item.append(node('span',dates.join(' · '),'econ-muted'));
    if(feed.detail)item.append(node('span',feed.detail,'econ-muted'));
    details.append(item);
  }
  root.append(details);
}

function emptyState(host, text) {
  host.replaceChildren(node('p',text,'econ-empty'));
}

export async function renderEconomy(ctx, slug, mode) {
  const app=ctx.app;
  const root=node('section',undefined,'econ-workspace');
  if(globalEconomyView(mode)){
    const host=node('section',undefined,'econ-dashboards');
    root.append(host);app.replaceChildren(root);
    if(mode==='health'){
      const {mountHealthComparison}=await import('./economy-health.js');
      mountHealthComparison(host,ctx);
    }else mountDashboards(host,{node,routeURL:ctx.routeURL}).view(mode);
    return;
  }
  const country=ctx.names[slug] || slug;
  root.append(node('h1', country+' · Economic Environment'));
  const status=node('p','Loading economic indicators…','econ-muted');status.setAttribute('role','status');
  root.append(status);app.replaceChildren(root);
  let payload, countryUnavailable=false;
  try {
    const response=await fetch('/economy/'+encodeURIComponent(slug)+'.json');
    if(!response.ok)throw new Error('HTTP '+response.status);
    payload=await response.json();
    if(!payload || typeof payload.series!=='object' || Array.isArray(payload.series) || !payload.series)throw new Error('Invalid snapshot');
  } catch {
    if(!root.isConnected)return;
    status.textContent='Economic data is unavailable for '+country+'.';
    status.append(' ',button('Retry',()=>renderEconomy(ctx,slug,mode)));
    countryUnavailable=true;
    payload={name:country,series:{},feeds:{}};
  }
  if(!root.isConnected)return;
  const all=normalize(payload);
  const feeds=payload.feeds || {};
  const groups=[...new Set([...sections,...all.map(s=>s.group)])];
  const address=new URL(location.href);
  const requestedIndicator=all.find(s=>s.key===address.searchParams.get('econIndicator'));
  let group=groups.includes(address.searchParams.get('econGroup'))?address.searchParams.get('econGroup'):requestedIndicator?.group || groups.find(g=>all.some(s=>s.group===g&&latest(s))) || groups[0];
  let selected,frequency='annual',disposeChart;
  if(!countryUnavailable)status.remove();
  const filters=node('div',undefined,'econ-sections');
  filters.setAttribute('role','group');filters.setAttribute('aria-label','Economic sections');
  const statement=node('section',undefined,'econ-panel statement');
  const charts=node('div');
  const compareHost=node('div',undefined,'statement-controls dashboard-compare');
  const dashboards=node('section',undefined,'econ-dashboards');
  root.append(compareHost,statement,charts,dashboards);charts.append(filters);
  const manager=mountDashboards(dashboards,{country:payload,slug,node,routeURL:ctx.routeURL});
  const grid=node('div',undefined,'econ-board'),list=node('section',undefined,'econ-panel econ-list'),detail=node('section',undefined,'econ-panel econ-detail');
  detail.id='indicator-history';detail.tabIndex=-1;
  list.setAttribute('aria-label','Economic indicators');detail.setAttribute('aria-label','Indicator history');
  const key=node('p',undefined,'statement-legend');
  key.append('Change from the prior quarter or year: ',node('span','green · easing pressure','favorable'),
    ' / ',node('span','red · rising pressure','adverse'),' / gray · context-dependent, unchanged or no comparison. Arrows show which way the value moved.');
  grid.append(list,detail);charts.append(key,grid);
  const feedDown=Object.values(feeds).filter(f=>f?.status==='down');
  if(feedDown.length){
    const notice=node('p',feedDown.length+' source '+(feedDown.length===1?'feed is':'feeds are')+' unavailable. Previously retrieved observations are labeled below.','econ-feed-notice');
    root.insertBefore(notice,compareHost);
  }
  indicatorDates(root,groups,all,feeds);
  feedInfo(root,feeds);
  function persist(){
    const u=new URL(location.href);
    u.searchParams.set('econGroup',group);
    if(selected){u.searchParams.set('econIndicator',selected.key);u.searchParams.set('econFreq',frequency);}
    else{u.searchParams.delete('econIndicator');u.searchParams.delete('econFreq');}
    history.replaceState(history.state,'',u);
  }
  function displayDetail(){
    disposeChart?.();disposeChart=null;
    detail.replaceChildren();
    if(!selected){emptyState(detail,'No indicator history is available for this section.');return;}
    const head=node('div',undefined,'econ-chart-head'),title=node('h2',selected.label);
    addFieldHelp(title,selected.key,selected.label,selected);
    const toggles=node('div',undefined,'econ-frequency');toggles.setAttribute('role','group');toggles.setAttribute('aria-label','Observation frequency');
    for(const f of ['annual','quarterly']){
      const control=button(f==='annual'?'Annual':'Quarterly',()=>{frequency=f;persist();displayDetail();detail.querySelector('[aria-pressed="true"]')?.focus();});
      control.setAttribute('aria-pressed',String(f===frequency));toggles.append(control);
    }
    head.append(title,toggles);detail.append(head);
    const pts=selected.points[frequency], last=pts.at(-1), metaSource=periodSource(selected,frequency==='quarterly'), feed=feeds[metaSource.feed] || {};
    const meta=node('dl',undefined,'econ-meta');
    function entry(k,v){const div=node('div');div.append(node('dt',k),node('dd',v));meta.append(div);}
    const src=node('div'),dd=node('dd');dd.append(sourceLink(metaSource));src.append(node('dt','Source'),dd);meta.append(src);
    entry('Last retrieved',humanDate(feed.successAt));detail.append(meta);
    if(feed.status==='down')detail.append(node('p',last&&feed.cached?'Cached observations · Source unavailable at the latest check.':'Source unavailable at the latest check.','econ-warning'));
    if(feed.status==='archived')detail.append(node('p',feed.detail,'econ-warning'));
    if(last&&aged(last))detail.append(node('p','Older observation · Latest '+frequency+' period ended '+dateFormat.format(last.end)+'.','econ-warning'));
    if(metaSource.note)detail.append(node('p',metaSource.note,'econ-method'));
    if(!last){detail.append(node('p','No '+frequency+' observations are available for this indicator.','econ-empty'));return;}
    const graph=node('div',undefined,'mc-chart');
    const values=Object.fromEntries(pts.map(p=>[p.label.replace(' Q','-Q'),[p.value]]));
    const signals=Object.fromEntries(pts.map(p=>[p.label.replace(' Q','-Q'),p.signal]));
    detail.append(graph);
    disposeChart=drawChart(graph,{values,signals,unit:selected.unit},[selected.label],selected.label,{},v=>quantity(v,selected.unit));
    const historical=node('details',undefined,'econ-history');historical.open=true;historical.append(node('summary','Observation history ('+pts.length+')'));
    const scroll=node('div',undefined,'econ-scroll');const table=node('table');
    table.setAttribute('aria-label',selected.label+' '+frequency+' observations');
    const header=table.createTHead().insertRow();for(const h of ['Period','Value'+(selected.unit?' ('+selected.unit.trim()+')':'')]){const th=node('th',h);th.scope='col';header.append(th);}
    const body=table.createTBody();for(const point of [...pts].reverse()){const tr=body.insertRow();tr.insertCell().textContent=point.label;tr.insertCell().append(reading(point,number(point.value)));}
    scroll.append(table);historical.append(scroll);detail.append(historical);
  }
  function selectSeries(s,f){
    selected=s;
    frequency=f==='annual'||f==='quarterly'?f:latest(s)?.freq||'annual';
    list.querySelectorAll('button[data-series]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.series===s.key)));
    displayDetail();
  }
  function displayGroup(initial=false){
    for(const b of filters.children)b.setAttribute('aria-pressed',String(b.textContent===group));
    const members=all.filter(s=>s.group===group);
    list.replaceChildren(node('h2',group));
    if(!members.length){list.append(node('p','No series catalogued for this country and section.','econ-empty'));selected=null;displayDetail();return;}
    const cards=node('div',undefined,'econ-indicators');list.append(cards);
    for(const s of members){
      const p=latest(s);
      const b=button('',()=>{selectSeries(s);persist();},'econ-indicator');
      b.dataset.series=s.key;b.append(node('span',s.label,'econ-series-name'));
      const stat=node('span',undefined,'econ-stat');
      stat.append(reading(p,p?quantity(p.value,s.unit):'—'));
      const tags=[];
      const health=feeds[periodSource(s,p?.freq==='quarterly').feed];
      if(p){tags.push(p.label);if(aged(p))tags.push('older');if(health?.status==='down')tags.push(health.cached?'cached':'source unavailable');}
      else tags.push('Unavailable');
      if(p&&health?.status==='archived')tags.push('earlier edition');
      stat.append(node('small',tags.join(' · ')));b.append(stat);cards.append(b);
    }
    const preferred=initial&&requestedIndicator?.group===group?requestedIndicator:members.find(s=>latest(s))||members[0];
    selectSeries(preferred,initial?address.searchParams.get('econFreq'):null);
    const active=cards.querySelector('[aria-pressed="true"]');
    if(active && active.getBoundingClientRect().bottom>cards.getBoundingClientRect().bottom){
      cards.scrollTop+=active.getBoundingClientRect().top-cards.getBoundingClientRect().top;
    }
  }
  for(const g of groups)filters.append(button(g,()=>{group=g;displayGroup();persist();}));
  displayGroup(true);
  statement.hidden=mode!=='table';charts.hidden=mode!=='charts';
  dashboards.hidden=mode==='table'||mode==='charts';
  compareHost.hidden=mode==='charts';
  manager.view(mode);
  mountStatement(statement,{names:ctx.names,slug,rows:all,feeds,node,compareHost,onPeer:manager.peer,openChart(s,tableFreq){
    const target=new URL(location.href);
    target.searchParams.set('econView','charts');
    target.searchParams.set('econGroup',s.group);
    target.searchParams.set('econIndicator',s.key);
    target.searchParams.set('econFreq',s.points[tableFreq]?.length?tableFreq:s.points.annual.length?'annual':'quarterly');
    location.href=target.href;
  }});
  if(mode==='charts' && requestedIndicator && address.hash==='#'+detail.id){
    detail.focus({preventScroll:true});
    detail.scrollIntoView({block:'start'});
  }
}
