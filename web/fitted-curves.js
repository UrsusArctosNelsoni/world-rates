import {formatBondChange} from './bond-change.js';
import {setupCurve} from './detail.js';

let catalogue;
const history = new Map();
const periods = [1, 6, 12];
const colors = ['#ffa400', '#68baff', '#b3a1ff', '#51d6b0'];
const dayMs = 86400000;
function element(tag, text, css) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (css) el.className = css;
  return el;
}
function points(row) {
  return Object.entries(row?.yields || {}).map(([t,y])=>[Number(t),y]).sort((a,b)=>a[0]-b[0]);
}
export function historyDate(day, months, dates) {
  const d = new Date(day+'T00:00:00Z'), end = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth()-months);
  d.setUTCDate(Math.min(end,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));
  const target = d.toISOString().slice(0,10);
  return dates.findLast(date=>date<=target && d-Date.parse(date)<=35*dayMs);
}
async function historical(current, date) {
  if (!date) return undefined;
  const key = current.id+'/'+date;
  if (history.has(key)) return history.get(key);
  const url = 'https://atlantisdatasolutions.com/v1/curves/'+encodeURIComponent(current.id)+'?date='+date;
  const request = fetch(url,{signal:AbortSignal.timeout(12000)}).then(async response=>{
    if (!response.ok) throw new Error(String(response.status));
    const {curve,points} = await response.json();
    if (curve?.curve_id!==current.id || curve.currency!==current.currency || curve.as_of>date ||
        !(Date.parse(date)-Date.parse(curve.as_of)<=35*dayMs)) return undefined;
    const yields = Object.fromEntries(points.filter(p=>p.status==='available' && p.term>0 &&
      Number.isFinite(p.yield_percent)).map(p=>[p.term,p.yield_percent]));
    return Object.keys(yields).length>=2 ? {date:curve.as_of,yields} : undefined;
  }).catch(()=>{history.delete(key);return undefined;});
  history.set(key,request);
  return request;
}
function renderPanel(host, country, current, data) {
  const currency = current.currency==='local'?'local currency':current.currency;
  const title = country+' sovereign yield curve · '+currency;
  const chart = element('div');
  const detail = element('details',undefined,'us-disclosure');
  const summary = element('summary','Yields by maturity');
  const scroll = element('div',undefined,'us-detail-content');
  const method = element('small',undefined,'us-muted');
  const source = element('a',data.source);
  source.href = data.url;
  const age=(Date.now()-Date.parse(current.date))/dayMs;
  method.append('Fitted sovereign yields to maturity · '+current.date+(age>7?' · Older observation':'')+' · ', source);
  detail.append(summary,scroll);
  host.append(element('h2',title),chart,method,detail);
  const comparisons = periods.map(m=>historyDate(current.date,m,data.dates));
  function draw(older,loading) {
    const rows=[current,...older];
    const bands=rows.map((row,i)=>({name:i?periods[i-1]+'M ago':'Latest',date:row?.date,
      points:points(row),color:colors[i],thick:i===0,dashed:i!==0}));
    setupCurve(chart,title,bands,data.source+' · '+current.date,data.source);
    chart.querySelector('.dc-heading').hidden=true;
    const table=element('table',undefined,'dt-table fitted-maturities');
    const head=table.createTHead().insertRow();
    for(const label of ['Maturity','Yield · '+current.date,...periods.map((m,i)=>m+'M change'+(older[i]?' · '+older[i].date:''))]){
      head.append(element('th',label));
    }
    const body=table.createTBody();
    for(const [t,y] of bands[0].points){
      const tr=body.insertRow();
      tr.insertCell().textContent=t+'Y';
      tr.insertCell().textContent=y.toFixed(3)+'%';
      older.forEach(old=>{
        const v=old?.yields[t];
        const bp=Number.isFinite(v)?(y-v)*100:null;
        const {text, tone} = formatBondChange(bp);
        tr.insertCell().append(element('span', text, tone));
      });
    }
    scroll.replaceChildren(table,element('small',loading?'Loading historical observations…':
      'Changes use the dated observations shown above. A dash indicates an unpublished or unavailable comparison.','us-muted'));
  }
  draw(periods.map(()=>undefined),true);
  Promise.all(comparisons.map(d=>historical(current,d))).then(older=>{
    if(host.isConnected)draw(older,false);
  });
}
export async function mountFittedCurve(ctx, country, nationalCurve) {
  const root=ctx.app.querySelector('.us-profile, .detail-page');
  if(!root)return;
  try {
    catalogue ||= fetch(new URL('./sovereign-fits.json',import.meta.url)).then(r=>{
      if(!r.ok)throw new Error('Unavailable');return r.json();
    }).catch(e=>{catalogue=undefined;throw e;});
    const data=await catalogue,current=data.markets[country];
    if(!root.isConnected)return;
    if(!current){
      const quotes=root.querySelector('.tradingview-widget-container')?.closest('details');
      if(quotes && !nationalCurve)quotes.open=true;
      return;
    }
    const label=current.currency==='local'?'local currency':current.currency;
    const host=element('section',undefined,'us-box us-curve');
    const top=root.querySelector('.us-top');
    const native=top?.querySelector('.us-curve');
    if(nationalCurve) {
      const more=element('details',undefined,'us-box');
      more.append(element('summary','Additional sovereign curve · '+label),host);
      const anchor=top || root.querySelector('#section-1');
      if(anchor)anchor.after(more);else root.append(more);
      more.addEventListener('toggle',()=>{if(more.open && !host.childElementCount)renderPanel(host,country,current,data);});
      return;
    }
    if(top) {
      if(native){
        const history=element('details',undefined,'us-disclosure');
        history.append(element('summary','National benchmark history'),native);
        root.querySelector('#us-details')?.append(history);
      }
      top.append(host);
      root.querySelector('.us-header')?.after(top);
    } else {
      const anchor=root.querySelector('.us-header, #section-1');
      if(anchor)anchor.after(host);else root.append(host);
    }
    renderPanel(host,country,current,data);
  }catch{ /* Existing national data remain accessible when the catalogue is unavailable. */ }
}
