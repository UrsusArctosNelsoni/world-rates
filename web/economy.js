import {dashboardViews,mountDashboards} from './econ-dashboards.js';
import {mountStatement} from './economy-statement.js';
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
    for (const values of Object.values(points)) values.sort((a,b) => a.t - b.t);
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

function svgEl(name, attrs, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key,v] of Object.entries(attrs)) element.setAttribute(key, String(v));
  if (text !== undefined) element.textContent = text;
  return element;
}

function historyChart(points, series) {
  const figure = node('figure', undefined, 'econ-figure');
  const graphic = node('div', undefined, 'econ-plot');
  const valueLabel = node('figcaption');
  figure.append(graphic, valueLabel);
  const svg = svgEl('svg', {role:'img', 'aria-label': series.label+' history in '+(series.unit || 'source units')});
  graphic.append(svg);
  const tooltip = node('output', '', 'econ-tooltip');
  tooltip.hidden = true;
  graphic.append(tooltip);
  const latestPoint = points.at(-1);
  const base = points[0];
  let high = Math.max(...points.map(p=>p.value)), low = Math.min(...points.map(p=>p.value));
  if (low === high) { const pad = Math.max(Math.abs(low)*.05,.1); low -= pad; high += pad; }
  const pad = (high-low)*.08;
  low -= pad; high += pad;
  let x, y, width, left, right, active, activeIndex = points.length-1;
  const height = 245, top = 15, bottom = 207;
  function select(i, display=true) {
    activeIndex = i;
    const item=points[i];
    const caption = item.label+' · '+quantity(item.value, series.unit);
    valueLabel.textContent = display ? caption : 'Latest: '+latestPoint.label+' · '+quantity(latestPoint.value,series.unit);
    active.setAttribute('transform','translate('+x(item.t)+' '+y(item.value)+')');
    active.style.display = display ? '' : 'none';
    tooltip.hidden = !display;
    if(display) {
      tooltip.textContent=caption;
      tooltip.style.left=Math.max(2,Math.min(width-tooltip.offsetWidth-2,x(item.t)-tooltip.offsetWidth/2))+'px';
      tooltip.style.top=Math.max(0,y(item.value)-tooltip.offsetHeight-9)+'px';
    }
  }
  function draw(){
    width = Math.max(240,Math.round(graphic.clientWidth || 640));
    left = Math.min(width*.28,Math.max(46,Math.max(number(low).length,number(high).length)*7+13));
    right = width-12;
    x=t=>points.length===1?(left+right)/2:left+(t-base.t)*(right-left)/(latestPoint.t-base.t);
    y=v=>bottom-(v-low)*(bottom-top)/(high-low);
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    svg.replaceChildren();
    for(let i=0;i<=4;i++) {
      const v=low+(high-low)*i/4, py=y(v);
      svg.append(svgEl('line',{x1:left,x2:right,y1:py,y2:py,class:'econ-gridline'}),svgEl('text',{x:left-7,y:py+4,'text-anchor':'end'},number(v)));
    }
    if(low<0 && high>0) svg.append(svgEl('line',{x1:left,x2:right,y1:y(0),y2:y(0),class:'econ-zero'}));
    const count=Math.min(points.length,width<480?3:5);
    for(let i=0;i<count;i++) {
      const item=points[count===1?0:Math.round((points.length-1)*i/(count-1))];
      svg.append(svgEl('text',{x:x(item.t),y:bottom+22,'text-anchor':count===1?'middle':i===0?'start':i===count-1?'end':'middle'},item.label));
    }
    const path=points.map((p,i)=>(i>0&&p.t===points[i-1].t+1?'L':'M')+x(p.t)+' '+y(p.value)).join(' ');
    svg.append(svgEl('path',{d:path,class:'econ-line'}));
    points.forEach((p,i)=>{
      if(points.length<=65 || (points[i-1]?.t!==p.t-1 && points[i+1]?.t!==p.t+1)) svg.append(svgEl('circle',{cx:x(p.t),cy:y(p.value),r:2.6,class:'econ-point'}));
    });
    active=svgEl('g',{});
    active.append(svgEl('circle',{r:5,class:'econ-active-point'}));
    svg.append(active);select(activeIndex,!tooltip.hidden);
  }
  graphic.tabIndex=0;
  graphic.setAttribute('aria-label','Inspect '+series.label+' observations. Use left and right arrow keys.');
  graphic.addEventListener('pointermove',e=>{
    const px=e.clientX-graphic.getBoundingClientRect().left;
    const nearest=points.reduce((best,p,i)=>Math.abs(x(p.t)-px)<Math.abs(x(points[best].t)-px)?i:best,0);
    select(nearest);
  });
  graphic.onpointerleave=()=>select(activeIndex,false);
  graphic.onfocus=()=>select(activeIndex);
  graphic.onblur=()=>select(activeIndex,false);
  graphic.onkeydown=e=>{
    const keys={ArrowLeft:Math.max(0,activeIndex-1),ArrowRight:Math.min(points.length-1,activeIndex+1),Home:0,End:points.length-1};
    if(Object.hasOwn(keys,e.key)){e.preventDefault();select(keys[e.key]);}
    if(e.key==='Escape')select(activeIndex,false);
  };
  return {element:figure, mount(){
    draw();
    const observer=new ResizeObserver(()=>{if(graphic.isConnected)draw();else observer.disconnect();});
    observer.observe(graphic);
    return ()=>observer.disconnect();
  }};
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
      const feed=feeds[s.feed] || {};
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

export async function renderEconomy(ctx, slug) {
  const app=ctx.app;
  const root=node('section',undefined,'econ-workspace');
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
    status.append(' ',button('Retry',()=>renderEconomy(ctx,slug)));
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
  const views=node('div',undefined,'econ-sections');
  views.setAttribute('role','group');views.setAttribute('aria-label','Economic view');
  const statement=node('section',undefined,'econ-panel statement');
  const charts=node('div');
  const compareHost=node('div',undefined,'statement-controls dashboard-compare');
  const dashboards=node('section',undefined,'econ-dashboards');
  root.append(views,compareHost,statement,charts,dashboards);charts.append(filters);
  const manager=mountDashboards(dashboards,{country:payload,slug,node});
  const grid=node('div',undefined,'econ-board'),list=node('section',undefined,'econ-panel econ-list'),detail=node('section',undefined,'econ-panel econ-detail');
  list.setAttribute('aria-label','Economic indicators');detail.setAttribute('aria-label','Indicator history');
  grid.append(list,detail);charts.append(grid);
  const feedDown=Object.values(feeds).filter(f=>f?.status==='down');
  if(feedDown.length){
    const notice=node('p',feedDown.length+' source '+(feedDown.length===1?'feed is':'feeds are')+' unavailable. Previously retrieved observations are labeled below.','econ-feed-notice');
    root.insertBefore(notice,views);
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
    const title=node('h2',selected.label);detail.append(title);
    const toggles=node('div',undefined,'econ-frequency');toggles.setAttribute('role','group');toggles.setAttribute('aria-label','Observation frequency');
    for(const f of ['annual','quarterly']){
      const control=button(f==='annual'?'Annual':'Quarterly',()=>{frequency=f;persist();displayDetail();detail.querySelector('[aria-pressed="true"]')?.focus();});
      control.setAttribute('aria-pressed',String(f===frequency));toggles.append(control);
    }
    detail.append(toggles);
    const pts=selected.points[frequency], last=pts.at(-1), feed=feeds[selected.feed] || {};
    const meta=node('dl',undefined,'econ-meta');
    function entry(k,v){const div=node('div');div.append(node('dt',k),node('dd',v));meta.append(div);}
    entry('Latest observation',last?last.label:'Unavailable');
    entry('Value',last?quantity(last.value,selected.unit):'—');
    const src=node('div'),dd=node('dd');dd.append(sourceLink(selected));src.append(node('dt','Source'),dd);meta.append(src);
    entry('Last retrieved',humanDate(feed.successAt));detail.append(meta);
    if(feed.status==='down')detail.append(node('p',last&&feed.cached?'Cached observations · Source unavailable at the latest check.':'Source unavailable at the latest check.','econ-warning'));
    if(feed.status==='archived')detail.append(node('p',feed.detail,'econ-warning'));
    if(last&&aged(last))detail.append(node('p','Older observation · Latest '+frequency+' period ended '+dateFormat.format(last.end)+'.','econ-warning'));
    if(selected.note)detail.append(node('p',selected.note,'econ-method'));
    if(!last){detail.append(node('p','No '+frequency+' observations are available for this indicator.','econ-empty'));return;}
    const graph=historyChart(pts,selected);detail.append(graph.element);disposeChart=graph.mount();
    const historical=node('details',undefined,'econ-history');historical.open=true;historical.append(node('summary','Observation history ('+pts.length+')'));
    const scroll=node('div',undefined,'econ-scroll');const table=node('table');
    table.setAttribute('aria-label',selected.label+' '+frequency+' observations');
    const header=table.createTHead().insertRow();for(const h of ['Period','Value'+(selected.unit?' ('+selected.unit.trim()+')':'')]){const th=node('th',h);th.scope='col';header.append(th);}
    const body=table.createTBody();for(const point of [...pts].reverse()){const tr=body.insertRow();tr.insertCell().textContent=point.label;tr.insertCell().textContent=number(point.value);}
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
      stat.append(node('b',p?quantity(p.value,s.unit):'—'));
      const tags=[];
      if(p){tags.push(p.label);if(aged(p))tags.push('older');if(feeds[s.feed]?.status==='down')tags.push(feeds[s.feed].cached?'cached':'source unavailable');}
      else tags.push('Unavailable');
      if(p&&feeds[s.feed]?.status==='archived')tags.push('earlier edition');
      stat.append(node('small',tags.join(' · ')));b.append(stat);cards.append(b);
    }
    const preferred=initial&&requestedIndicator?.group===group?requestedIndicator:members.find(s=>latest(s))||members[0];
    selectSeries(preferred,initial?address.searchParams.get('econFreq'):null);
  }
  for(const g of groups)filters.append(button(g,()=>{group=g;displayGroup();persist();}));
  displayGroup(true);
  function setView(mode, save=true){
    statement.hidden=mode!=='table';charts.hidden=mode!=='charts';
    dashboards.hidden=mode==='table'||mode==='charts';
    compareHost.hidden=!['table','waterfall','financing'].includes(mode);
    manager.view(mode);
    for(const control of views.children)control.setAttribute('aria-pressed',String(control.dataset.view===mode));
    if(save){const u=new URL(location.href);u.searchParams.set('econView',mode);history.replaceState(history.state,'',u);}
  }
  for(const [mode,label] of [['table','Country table'],['charts','Indicator charts'],...dashboardViews]){
    const control=button(label,()=>setView(mode));control.dataset.view=mode;views.append(control);
  }
  mountStatement(statement,{names:ctx.names,slug,rows:all,feeds,node,compareHost,onPeer:manager.peer,openChart(s,tableFreq){
    group=s.group;setView('charts');displayGroup();selectSeries(s,s.points[tableFreq]?.length?tableFreq:s.points.annual.length?'annual':'quarterly');persist();
    detail.scrollIntoView({block:'start'});detail.tabIndex=-1;detail.focus({preventScroll:true});
  }});
  const mode=address.searchParams.get('econView') || (requestedIndicator?'charts':'table');
  setView([...views.children].some(b=>b.dataset.view===mode)?mode:'table',false);
}
