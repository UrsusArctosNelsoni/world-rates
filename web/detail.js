import {countryFilter} from './country-picker.js';
import {flag} from './country-flags.js';
import {chartTooltip} from './chart-tooltip.js';
import {ratingHeaders, ratingRows} from './sovereign-ratings.js';
import {mountPeerEditor} from './peer-editor.js';
import {bondChangeCell, formatBondChange} from './bond-change.js';
import {peerFit} from './peer-ranking.js';
const DAY = 86400000;
export const yieldCurveColors = ['#ff9d00', '#65b6fb', '#a398ef', '#57d5af'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const utc = day => Date.parse(day + 'T00:00:00Z');
const iso = n => new Date(n).toISOString().slice(0, 10);
const humanDate = day => day ? new Intl.DateTimeFormat('en-GB', {year:'numeric', month:'long', day:'numeric', timeZone:'UTC'}).format(utc(day)) : 'Unavailable';
const show = (v, digits = 3, unit = '%') => Number.isFinite(v) ? v.toFixed(digits) + unit : '—';
const bp = v => Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(1) + ' bp' : '—';
const link = (url, label) => '<a href="' + esc(url) + '">' + esc(label) + '</a>';
const countryURL = slug => '/country/' + slug + '/';
const monthsOf = years => Number((years * 12).toFixed(5));
function termSlug(t) {
  if (t < 1) {const months = monthsOf(t); return months + (months === 1 ? '-month' : '-months');}
  return t + (t === 1 ? '-year' : '-years');
}
function parseTerm(s) {
  const m = /^(\d+(?:\.\d+)?)-(months?|years?)$/.exec(s || '');
  return m ? Number(m[1]) / (m[2].startsWith('month') ? 12 : 1) : NaN;
}
const termName = t => termSlug(t).replace('-', ' ');
const termShort = t => t < 1 ? monthsOf(t)+'M' : t+'Y';
const yieldURL = (k,t) => '/bond-historical-data/'+k+'/'+termSlug(t)+'/';
const spreadURL = (k,t,b,u) => '/spread/'+k+'-'+termSlug(t)+'-vs-'+b+'-'+termSlug(u)+'/';
const compareURL = (k,b) => '/country-comparison/'+k+'-vs-'+b+'/';
const value = (r,t) => {
  if (!r) return undefined;
  const key=Object.keys(r.yields).find(key=>Math.abs(Number(key)-t)<0.001);
  const n=r.yields[key];return typeof n==='number' && Number.isFinite(n) ? n : undefined;
};
const tenors = rows => [...new Set(rows.flatMap(r=>Object.keys(r.yields).map(Number)).filter(n=>Number.isFinite(n)&&n>0))].sort((a,b)=>a-b);
const rowOnOrBefore = (rows, target) => {
  let lo=0,hi=rows.length;
  while(lo<hi){const m=(lo+hi)>>1;if(rows[m].date<=target)lo=m+1;else hi=m;}
  return rows[lo-1];
};
function calendarMonthsBefore(day,months){
  const end=new Date(utc(day)),target=end.getUTCDate();end.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()-months);
  const max=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate();end.setUTCDate(Math.min(target,max));return iso(end);
}
const atLag = (rows, day, months) => day ? rowOnOrBefore(rows,calendarMonthsBefore(day,months)) : undefined;
const valid = Number.isFinite;
const spreadValue=(a,b)=>valid(a)&&valid(b)?(a-b)*100:undefined;
const zeroPrice=(yieldPct,years)=>valid(yieldPct)&&yieldPct>-100?100/Math.pow(1+yieldPct/100,years):undefined;
function seriesFor(rows,t) {return rows.flatMap(r=>{const n=value(r,t);return valid(n)?[[r.date,n]]:[];});}
function monthlySeries(points){
  const months=new Map();
  for(const [day,v] of points){const key=day.slice(0,7);if(!months.has(key))months.set(key,[]);months.get(key).push([day,v]);}
  const result=[];
  for(const [month,values] of months){
    const [year,m]=month.split('-').map(Number),end=iso(Date.UTC(year,m,0));
    if(end>=iso(Date.now())||values.length<10||utc(values[0][0])-utc(month+'-01')>6*DAY||utc(end)-utc(values.at(-1)[0])>6*DAY)continue;
    result.push([end,values.reduce((sum,p)=>sum+p[1],0)/values.length]);
  }
  return result;
}
function matchedSpreads(ctx,k,t,b,u){
  const aFrequency=ctx.yields[ctx.names[k]]?.frequency,bFrequency=ctx.yields[ctx.names[b]]?.frequency;
  const a=ctx.rows(k),bRows=ctx.rows(b);
  if(!a.length || !bRows.length)return {series:[],peerYield:undefined};
  let left=seriesFor(a,t),right=seriesFor(bRows,u);
  if(aFrequency==='monthly'&&bFrequency!=='monthly')right=monthlySeries(right);
  if(bFrequency==='monthly'&&aFrequency!=='monthly')left=monthlySeries(left);
  const lookup=new Map(right),series=[];
  let peerYield;
  for(const [date,homeYield] of left){
    if(!lookup.has(date))continue;
    peerYield=lookup.get(date);
    series.push([date,spreadValue(homeYield,peerYield)]);
  }
  return {series,peerYield};
}
export function pairs(ctx,k,t,b,u){
  return matchedSpreads(ctx,k,t,b,u).series;
}
function pairNote(ctx,k,b){
  const monthly=[k,b].some(n=>ctx.yields[ctx.names[n]]?.frequency==='monthly');
  return monthly?'Matched calendar months. Daily series use the mean of available observations in completed months with at least ten observations and coverage near both ends of the month.':'Matched daily observations. The latest common date can precede either market’s latest quote.';
}
function table(headers,records,group='') {
  return '<div class="dt-scroll"><table class="dt-table"><thead>'+group+'<tr>'+headers.map(h=>'<th scope="col"><button type="button">'+esc(h)+'</button></th>').join('')+'</tr></thead><tbody>'+records.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
const toc = sections=>'<div class="detail-stage detail-toc"><h2>Table of contents</h2>'+sections.map((s,i)=>link('#section-'+i,s[0])).join('')+'</div>';
const sectionsHTML=sections=>toc(sections)+sections.map(([title,body],i)=>'<section class="detail-stage" id="section-'+i+'"><h2>'+esc(title)+'</h2>'+body+'</section>').join('');
const help=text=>'<button type="button" class="dt-help" aria-label="'+esc(text)+'">?<span role="tooltip">'+esc(text)+'</span></button>';
function source(entry){if(!entry)return '';const day=entry.rows?.at(-1)?.date,days=entry.freshnessDays||(entry.frequency==='monthly'?62:7);return '<p class="detail-source">'+(entry.url?link(entry.url,entry.source||'Source'):esc(entry.source||''))+' · Latest observation '+esc(day||'unavailable')+(entry.available===false?' · Feed unavailable at last refresh':'')+(day&&Date.now()-utc(day)>days*DAY?' · Stale':'')+(entry.frequency?' · '+esc(entry.frequency):'')+(entry.notice?' · '+esc(entry.notice):'')+(entry.methodology?' · '+esc(entry.methodology):'')+'</p>';}
function titleCard(overline,title,day,extra=''){return '<div class="detail-intro"><small>'+esc(overline)+'</small><strong>'+title+'</strong>'+extra+(day?'<time>Last observation: '+esc(humanDate(day))+'</time>':'')+'</div>';}
function sortTables(root){
  for(const th of root.querySelectorAll('.dt-table:not(.fitted-maturities) thead tr:last-child th')) {
    th.querySelector('button').onclick=()=>{
      const t=th.closest('table'),i=th.cellIndex,dir=th.getAttribute('aria-sort')==='ascending'?-1:1;
      t.querySelectorAll('th').forEach(x=>x.removeAttribute('aria-sort'));th.setAttribute('aria-sort',dir===1?'ascending':'descending');
      const contents=cell=>cell.firstChild?.textContent?.trim()||cell.textContent.trim();
      const num=s=>{if(/^\d{4}-\d{2}-\d{2}$/.test(s))return utc(s);if(/^\d+(?:\.\d+)? (?:months?|years?)$/.test(s))return parseTerm(s.replace(' ','-'));return /^[+-]?\d/.test(s)?parseFloat(s):NaN;};
      const records=[...t.tBodies[0].rows].sort((a,b)=>{const x=contents(a.cells[i]),y=contents(b.cells[i]);if(x==='—'||y==='—')return Number(x==='—')-Number(y==='—');const nx=num(x),ny=num(y);return dir*(valid(nx)&&valid(ny)?nx-ny:x.localeCompare(y));});
      t.tBodies[0].append(...records);
    };
  }
}
const svgEl=(tag,attrs,text)=>{const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);if(text!==undefined)el.textContent=text;return el;};
function chartMenu(container,getRows){
  const menu=document.createElement('div');menu.className='dc-menu';menu.innerHTML='<button type="button" aria-expanded="false" aria-label="Chart context menu">☰</button><div class="dc-menu-panel" hidden></div>';container.prepend(menu);
  const toggle=menu.firstChild,panel=menu.lastChild;
  const close=()=>{panel.hidden=true;toggle.setAttribute('aria-expanded','false');};
  toggle.onclick=()=>{panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));};
  menu.onkeydown=e=>{if(e.key==='Escape'){close();toggle.focus();}};menu.onfocusout=e=>{if(!menu.contains(e.relatedTarget))close();};
  const save=(blob,file)=>{const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);};
  const graphic=()=>new XMLSerializer().serializeToString(container.querySelector('.dc-plot svg'));
  const actions={'View in full screen':()=>container.requestFullscreen?.(),'Print chart':()=>window.print(),'Download SVG image':()=>save(new Blob([graphic()],{type:'image/svg+xml'}),'bond-chart.svg'),'Download PNG image':()=>{const url=URL.createObjectURL(new Blob([graphic()],{type:'image/svg+xml'})),img=new Image();img.onload=()=>{const canvas=document.createElement('canvas');canvas.width=900;canvas.height=350;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,900,350);ctx.drawImage(img,0,0,900,350);URL.revokeObjectURL(url);canvas.toBlob(blob=>blob&&save(blob,'bond-chart.png'));};img.onerror=()=>URL.revokeObjectURL(url);img.src=url;},'Download data (CSV)':()=>save(new Blob([getRows().map(r=>r.map(c=>'"'+String(c).replaceAll('"','""')+'"').join(',')).join('\n')],{type:'text/csv'}),'bond-chart.csv')};
  for(const [label,fn] of Object.entries(actions)){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>{close();fn();};panel.append(b);}
}
// Use published levels only. Combine adjacent observations when individual bars would overlap.
function drawIndexBars(points, x, y, add, width,barColors){
  const groupSize = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(width / 7))));
  for(let i=0;i<points.length;i+=groupSize){
    const group=points.slice(i,i+groupSize);
    const [endDate,end]=group.at(-1);
    const start=points[Math.max(0,i-1)][1];
    const levels=[start,...group.map(point=>point[1])];
    const high=y(Math.max(...levels)), low=y(Math.min(...levels));
    const center=(x(group[0][0])+x(endDate))/2;
    const slot=Math.max(1, width*group.length/points.length);
    const next=points[i+groupSize], previous=points[i-1];
    const space=Math.min(slot,next?x(next[0])-center:slot,previous?center-x(previous[0]):slot);
    const barWidth=Math.max(1,Math.min(14,space*.72));
    const color=end>start?'#38d6a2':end<start?'#ff7884':'#a4b1c0';
    for(const [at] of group)barColors.set(at,color);
    add('path',{d:'M'+center+' '+high+' V'+low,stroke:color,fill:'none'});
    add('rect',{class:'dc-index-bar',x:center-barWidth/2,y:Math.min(y(start),y(end)),
      width:barWidth,height:Math.max(1.5,Math.abs(y(end)-y(start))),fill:color});
  }
}
function drawChart(plot,series,mode,unit,style='line'){
  plot.replaceChildren();const values=series.flatMap(s=>s.points.map(p=>p[1])),xs=[...new Set(series.flatMap(s=>s.points.map(p=>p[0])))].sort((a,b)=>a-b);
  if(!xs.length){plot.textContent='No observations in the selected range.';return;}
  const compact=plot.closest('.us-curve, .fx-market');
  const W=compact?Math.max(280,plot.clientWidth):860,H=compact?Math.min(260,Math.max(185,W*.34)):320,L=mode==='time'?18:40,R=mode==='time'?55:15,T=16,B=42;
  const extent=values.reduce(([l,h],v)=>[Math.min(l,v),Math.max(h,v)],[Infinity,-Infinity]);
  const raw=(extent[1]-extent[0]||Math.max(Math.abs(extent[0])*.04,0.1))/5;
  const base=Math.pow(10,Math.floor(Math.log10(raw)));
  const step=([1,2,2.5,5,10].find(n=>n*base>=raw)||10)*base;
  const tickDigits = unit === '' ? Math.min(8, Math.max(1, -Math.floor(Math.log10(step)) + (step === 2.5*base ? 1 : 0))) : (step<.1?2:1);
  let ymin=Math.floor(extent[0]/step)*step,ymax=Math.ceil(extent[1]/step)*step;if(ymin===ymax){ymin-=step;ymax+=step;}
  const xmin=mode==='curve'?0:xs[0],xmax=xs.at(-1);
  const x=v=>L+(v-xmin)/Math.max(1e-7,xmax-xmin)*(W-L-R),y=v=>T+(ymax-v)/(ymax-ymin)*(H-T-B);
  const svg=svgEl('svg',{viewBox:'0 0 '+W+' '+H,width:W,height:H,style:'width:100%;height:auto;display:block',role:'img','aria-label':mode==='curve'?'Yield curve by residual maturity':style==='bars'?'Historical movement bars by date':'Historical series by date'});
  const add=(tag,attrs,text)=>{const n=svgEl(tag,attrs,text);svg.append(n);return n;};
  for(let i=0;i<=Math.round((ymax-ymin)/step);i++){const v=ymin+i*step;add('line',{x1:L,x2:W-R,y1:y(v),y2:y(v),stroke:'#dedfe0','stroke-width':1});add('text',{x:mode==='curve'?L-5:W-R+4,y:y(v)+4,'text-anchor':mode==='curve'?'end':'start',fill:'#444','font-size':11},v.toFixed(tickDigits)+unit);}
  const xFormatter=n=>mode==='time'?iso(n):termShort(n);
  const period=xmax-xmin;
  const ticks=mode==='time'?xs.filter((_,i)=>i===0||i===xs.length-1||i%Math.max(1,Math.ceil(xs.length/5))===0):xs.filter((v,i)=>i===0||i===xs.length-1||v>=1&&(xs.length<12||v%2===0));
  let prev=-Infinity;for(const n of ticks){if(x(n)-prev<(mode==='time'?70:28))continue;prev=x(n);add('text',{x:x(n),y:H-B+18,'text-anchor':'middle','font-size':11,fill:'#444'},mode==='time'&&period>DAY*400?iso(n).slice(0,7):xFormatter(n));}
  if(mode==='curve')add('text',{x:W/2,y:H-4,'text-anchor':'middle','font-size':12,fill:'#666'},'Residual Maturity');
  const strokes=new Map(),barColors=new Map();
  for(const s of series){
    if(style==='bars'){drawIndexBars(s.points,x,y,add,W-L-R,barColors);continue;}
    const line=s.points.map(([a,b],i)=>(i?'L':'M')+x(a).toFixed(2)+' '+y(b).toFixed(2)).join(' ');
    const stroke=add('path',{d:line,stroke:s.color,'stroke-width':s.thick?4:2,fill:'none','stroke-dasharray':s.dashed?'6 5':'none','stroke-linejoin':'round','stroke-linecap':'round'});
    strokes.set(s,stroke);
    if(s.points.length===1)add('circle',{cx:x(s.points[0][0]),cy:y(s.points[0][1]),r:4,fill:s.color});
  }
  const cross=add('line',{x1:L,x2:L,y1:T,y2:H-B,stroke:'#8597a3','stroke-dasharray':'3 3',visibility:'hidden'}),dotgroup=add('g',{});
  plot.append(svg);const tip=chartTooltip(plot);
  plot.tabIndex=0;plot.setAttribute('aria-label','Chart observations. Use left and right arrow keys to inspect values.');
  let active=0;
  function inspect(index, pointerX,event){
    active=Math.max(0,Math.min(index,xs.length-1));
    const at=xs[active], guideX=pointerX ?? x(at);
    cross.setAttribute('x1',guideX);cross.setAttribute('x2',guideX);
    cross.setAttribute('visibility','visible');dotgroup.replaceChildren();
    const rows=[];
    for(const s of series){
      const p=s.lookup.get(at);if(p===undefined)continue;
      const color=barColors.get(at)||(strokes.has(s)?getComputedStyle(strokes.get(s)).stroke:s.color);
      rows.push([s.name,unit===''?Number(p.toPrecision(8)).toString():show(p,unit==='%'?3:1,unit),color,s.dates?.[at]||s.date]);
      dotgroup.append(svgEl('circle',{cx:x(at),cy:y(p),r:4,fill:color,stroke:'white'}));
    }
    const anchor=new DOMPoint(guideX,T+24).matrixTransform(svg.getScreenCTM());
    tip.show(xFormatter(at),rows,event||{clientX:anchor.x,clientY:anchor.y});
  }
  const hide=()=>{tip.hide();cross.setAttribute('visibility','hidden');dotgroup.replaceChildren();};
  const pointer=e=>{
    const matrix=svg.getScreenCTM();
    if(!matrix)return hide();
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    if(!(point.x>=L && point.x<=W-R && point.y>=T && point.y<=H-B))return hide();
    const pos=xmin+(point.x-L)/(W-L-R)*(xmax-xmin);
    let lo=0,hi=xs.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(xs[mid]<pos)lo=mid+1;else hi=mid;}
    inspect(lo>0 && pos-xs[lo-1]<xs[lo]-pos?lo-1:lo,point.x,e);
  };
  svg.onpointermove=pointer;svg.onpointerdown=pointer;svg.onpointerleave=hide;plot.onblur=hide;plot.onfocus=()=>inspect(active);
  plot.onkeydown=e=>{if(e.key==='Escape')hide();if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();inspect(active+(e.key==='ArrowLeft'?-1:1));}};
}
export function setupCurve(host,title,series,subtitle='Government Bonds',attribution){
  host.className='detail-chart';host.innerHTML='<div class="dc-heading">'+esc(title)+'</div><div class="dc-subtitle">'+esc(subtitle)+'</div><div class="dc-plot"></div><div class="dc-legend"></div>';
  const validSeries=series.filter(s=>s.points.length);
  const enabled=new Set(validSeries.map(s=>s.name));const plot=host.querySelector('.dc-plot'),legend=host.querySelector('.dc-legend');
  function draw(){drawChart(plot,validSeries.filter(s=>enabled.has(s.name)),'curve','%');}
  for(const s of series){s.lookup=new Map(s.points);const b=document.createElement('button');b.type='button';b.disabled=!s.points.length;b.setAttribute('aria-pressed',String(enabled.has(s.name)));b.innerHTML='<i class="dc-swatch" style="color:'+s.color+';border-top-style:'+(s.dashed?'dashed':'solid')+'"></i>'+esc(s.name);b.title=s.date?humanDate(s.date):s.points.length?s.name:'No observation available for this overlay';
    b.onclick=()=>{if(enabled.has(s.name))enabled.delete(s.name);else enabled.add(s.name);b.setAttribute('aria-pressed',String(enabled.has(s.name)));draw();};legend.append(b);}
  chartMenu(host,()=>[['Curve','Maturity (years)','Yield (%)','Observation date',...(attribution?['Source']:[])],...validSeries.flatMap(s=>s.points.map(p=>[s.name,...p,s.dates?.[p[0]]||s.date||'',...(attribution?[attribution]:[])]))]);draw();
}
export function setupHistory(host,title,points,unit,seriesLabel=unit==='%'?'Yield':'Spread',onRangeChange,fxFrequency){
  host.className='detail-chart';if(!points.length){host.innerHTML='<p class="dt-missing">Historical observations are unavailable for this series.</p>';return;}
  host.innerHTML='<div class="dc-heading">'+esc(title)+'</div><div class="dc-controls"><div class="dc-ranges"></div><div class="dc-dates"><label>From <input type="date"></label><label>To <input type="date"></label></div></div><div class="dc-plot"></div><div class="dc-mini"><svg viewBox="0 0 800 48" preserveAspectRatio="none" aria-hidden="true"></svg><input type="range" aria-label="Navigator start"><input type="range" aria-label="Navigator end"></div><p class="dc-chart-note"></p>';
  let style='line';
  let currentRange, currentBaseline;
  if(fxFrequency){
    host.classList.add('dc-index-history');
    const controls=host.querySelector('.dc-controls');
    const styles=document.createElement('div');
    styles.className='dc-styles';
    styles.setAttribute('role','group');styles.setAttribute('aria-label','Chart style');
    for(const [value,label] of [['line','Line'],['bars','Bars']]){
      const button=document.createElement('button');
      button.type='button';button.textContent=label;
      button.setAttribute('aria-pressed',String(value===style));
      button.onclick=()=>{
        style=value;
        for(const item of styles.children)item.setAttribute('aria-pressed',String(item===button));
        draw(currentRange,currentBaseline);
      };
      styles.append(button);
    }
    controls.prepend(styles);
    host.querySelector('.dc-mini').after(controls);
  }
  const [from,to]=host.querySelectorAll('input[type=date]'),[left,right]=host.querySelectorAll('input[type=range]'),plot=host.querySelector('.dc-plot'),mini=host.querySelector('.dc-mini svg'),note=host.querySelector('.dc-chart-note');
  const first=points[0][0],last=points.at(-1)[0],lastIndex=points.length-1;
  for(const input of [from,to]){input.min=first;input.max=last;}for(const input of [left,right]){input.min=0;input.max=lastIndex;input.step=1;input.disabled=lastIndex===0;}
  const miniValues=points.map(p=>p[1]),bounds=miniValues.reduce(([l,h],v)=>[Math.min(l,v),Math.max(h,v)],[Infinity,-Infinity]),coords=points.map(([d,v])=>((utc(d)-utc(first))/Math.max(1,utc(last)-utc(first))*800).toFixed(1)+','+(42-36*(v-bounds[0])/Math.max(0.0001,bounds[1]-bounds[0])).toFixed(1)).join(' ');
  mini.append(svgEl('polygon',{points:'0,48 '+coords+' 800,48',fill:'#dce8f0'}),svgEl('polyline',{points:coords,fill:'none',stroke:'#7295ad'}));
  const selection=svgEl('rect',{y:0,height:48,fill:'#7992af','fill-opacity':'.18',stroke:'#899fb4'});mini.append(selection);
  let subset=[];
  function draw(current, baseline){
    currentRange=current;currentBaseline=baseline;
    for(const b of host.querySelectorAll('.dc-ranges button'))b.setAttribute('aria-pressed',String(b.textContent===current));
    if(!from.value||!to.value||from.value>to.value){
      subset=[];note.textContent='Choose a start date on or before the end date.';plot.replaceChildren();
      onRangeChange?.({period:current});return;
    }
    subset=points.filter(([d])=>d>=from.value&&d<=to.value);let start=points.findIndex(([d])=>d>=from.value),end=points.findLastIndex(([d])=>d<=to.value);start=Math.max(0,start);end=Math.max(start,end);left.value=start;right.value=end;selection.setAttribute('x',800*start/Math.max(1,lastIndex));selection.setAttribute('width',800*(end-start)/Math.max(1,lastIndex));
    const mapped=subset.map(([d,v])=>[utc(d),v]);drawChart(plot,[{name:seriesLabel,color:'#2b80bf',points:mapped,lookup:new Map(mapped)}],'time',unit,style);
    note.textContent=subset.length?humanDate(subset[0][0])+' – '+humanDate(subset.at(-1)[0])+' · '+subset.length+(subset.length===1?' observation':' observations'):'No observations in this range.';
    if(style==='bars' && subset.length)note.textContent+=' · Bars show changes between published observations. Dense periods group observations.';
    onRangeChange?.({period:current, start:current && current!=='All'?baseline:subset[0], end:subset.at(-1)});
  }
  const presets=[['1m',1],['3m',3],['6m',6],['YTD','YTD'],['1y',12],['All','All']];
  if(fxFrequency){
    presets.unshift(['1d','day'],['1w','week']);
    presets.splice(presets.length-1,0,['5y',60],['10y',120]);
  }
  function preset(label,length){let beginning=first;
    if(length==='YTD')beginning=last.slice(0,4)+'-01-01';
    else if(length==='day')beginning=points.at(-2)?.[0] || first;
    else if(length==='week')beginning=iso(utc(last)-7*DAY);
    else if(typeof length==='number')beginning=calendarMonthsBefore(last,length);
    from.value=beginning<first?first:beginning;to.value=last;
    const baseline=onRangeChange && length!=='All'
      ? points.findLast(([date])=>length==='YTD'?date<beginning:date<=beginning) : undefined;
    const maxLag = {daily:7,monthly:35,annual:370}[fxFrequency];
    const withinPeriod = !maxLag || (baseline && (utc(beginning)-utc(baseline[0]))<=maxLag*DAY);
    draw(label,withinPeriod?baseline:undefined);}
  for(const [label,length] of presets){const b=document.createElement('button');b.type='button';b.textContent=label;
    const tooShort=fxFrequency==='annual' && (['day','week'].includes(length) || typeof length==='number' && length<12)
      || fxFrequency==='monthly' && ['day','week'].includes(length);
    const previousDayMissing=length==='day' && (lastIndex===0 || utc(last)-utc(points[lastIndex-1][0])>7*DAY);
    b.disabled=tooShort || previousDayMissing;
    if(tooShort)b.title='This series reports '+fxFrequency+' observations.';
    else if(previousDayMissing)b.title='No recent prior daily observation.';
    b.onclick=()=>preset(label,length);host.querySelector('.dc-ranges').append(b);}
  from.onchange=to.onchange=()=>draw(null);left.oninput=()=>{left.value=Math.min(+left.value,+right.value);from.value=points[+left.value][0];draw(null);};right.oninput=()=>{right.value=Math.max(+right.value,+left.value);to.value=points[+right.value][0];draw(null);};
  chartMenu(host,()=>[['Date',unit?'Value ('+unit+')':seriesLabel],...subset]);preset('1y',12);
}
function curvePoints(r) {return r?Object.entries(r.yields).map(([t,v])=>[Number(t),v]).filter(([t,v])=>valid(t)&&valid(v)).sort((a,b)=>a[0]-b[0]):[];}
function termSelector(ctx,k,term){
  const options=tenors(ctx.rows(k)).map(t=>'<option value="'+yieldURL(k,t)+'" '+(Math.abs(t-term)<.001?'selected':'')+'>'+esc(termName(t))+'</option>').join('');
  return '<label class="dt-selection">Residual maturity <select data-navigate>'+options+'</select></label>';
}
function marketSelector(ctx,k,relative){return '<label class="dt-selection">Compare with <select data-country-picker data-navigate><option value="">Select country</option>'+Object.keys(ctx.names).filter(b=>b!==k).sort((a,b)=>ctx.names[a].localeCompare(ctx.names[b])).map(b=>'<option value="'+compareURL(k,b)+'" '+(b===relative?'selected':'')+'>'+esc(ctx.names[b])+'</option>').join('')+'</select></label>';}
function bankRate(ctx,k){const row=ctx.rates?.[ctx.names[k]]?.rows?.at(-1);return row?show(row[1],2)+(row[1]!==row[2]?' – '+show(row[2],2):'')+' <small>('+esc(row[0])+')</small>':'—';}
function rating(ctx,k){return ctx.credit?.ratings?.[ctx.names[k]]?.filter(r=>["S&P","S&P Global Ratings"].includes(r.agency)).at(-1)?.grade;}
function cdsQuote(ctx,k){return ctx.credit?.cds?.[ctx.names[k]]?.at(-1)?.bps;}
function couponPrice(yieldPct,maturity,coupon){
  if(!valid(yieldPct)||yieldPct<=-100||!(maturity>0))return undefined;
  const rate=yieldPct/100,fullYears=Math.floor(maturity),stub=maturity-fullYears;
  const discount=years=>Math.pow(1+rate,-years);
  let price=100*discount(maturity);
  if(stub>0)price+=coupon*stub*discount(stub);
  for(let year=1;year<=fullYears;year++)price+=coupon*discount(stub+year);
  return price;
}
function priceTable(k,terms,row){
  return '<p>Illustrative prices assume a face value of 100 and annual compounding. Coupons are paid annually. For a fractional maturity, the first coupon is prorated to the initial stub period. The benchmark yield is held constant.</p>'+table(['Residual maturity','Yield','Zero coupon','1% coupon','2% coupon','3% coupon','5% coupon'],terms.map(t=>[link(yieldURL(k,t),termName(t)),show(value(row,t)),...[0,1,2,3,5].map(c=>show(couponPrice(value(row,t),t,c),2,''))]));
}
function intervalRows(points,unit,peerFrequency){
  if(!points.length)return [];
  const last=points.at(-1),groups=[['1 Week',7],['1 Month',30],['6 Months',182],['1 Year',365]];
  return groups.filter(([,days]) => peerFrequency!=='monthly' || days!==7).map(([name,days])=>{
    const months={30:1,182:6,365:12}[days];
    const cutoff=peerFrequency && months ? calendarMonthsBefore(last[0],months) : iso(utc(last[0])-days*DAY);
    const start=peerFrequency ? matchedPrior(points,cutoff,peerFrequency==='monthly') : points.findLast(p=>p[0]<=cutoff);
    const list=points.filter(p=>p[0]>=(peerFrequency && start ? start[0] : cutoff));
    const min=list.reduce((p,c)=>c[1]<p[1]?c:p),max=list.reduce((p,c)=>c[1]>p[1]?c:p);
    return {name,delta:start?(last[1]-start[1])*(unit==='%'?100:1):undefined,min,max};
  });
}
function rangeTable(points,unit,peerFrequency){
  const groups=intervalRows(points,unit,peerFrequency),globalMin=Math.min(...groups.map(g=>g.min[1])),globalMax=Math.max(...groups.map(g=>g.max[1])),scale=Math.max(.000001,globalMax-globalMin);
  return table(['Period','Change','Min','Range','Max'],groups.map(g=>[esc(g.name),bondChangeCell(g.delta),show(g.min[1],unit==='%'?3:1,unit)+'<small>'+g.min[0]+'</small>','<span class="dt-meter"><i class="'+formatBondChange(g.delta).tone+'" style="left:'+((g.min[1]-globalMin)/scale*100)+'%;width:'+((g.max[1]-g.min[1])/scale*100)+'%;background:currentColor"></i></span>',show(g.max[1],unit==='%'?3:1,unit)+'<small>'+g.max[0]+'</small>']));
}
function yearlyTable(points,unit){
  const years=Map.groupBy?Map.groupBy(points,p=>p[0].slice(0,4)):points.reduce((m,p)=>{const yr=p[0].slice(0,4);if(!m.has(yr))m.set(yr,[]);m.get(yr).push(p);return m;},new Map());
  const data=[...years.entries()].map(([yr,items],i,all)=>{const prior=all[i-1]?.[1].at(-1),end=items.at(-1),min=items.reduce((p,c)=>c[1]<p[1]?c:p),max=items.reduce((p,c)=>c[1]>p[1]?c:p);
    return [yr,show(end[1],unit==='%'?3:1,unit)+'<small>'+end[0]+'</small>',bondChangeCell(prior?(end[1]-prior[1])*(unit==='%'?100:1):undefined),show(min[1],unit==='%'?3:1,unit)+'<small>'+min[0]+'</small>',show(max[1],unit==='%'?3:1,unit)+'<small>'+max[0]+'</small>'];}).reverse();
  return table(['Year',unit==='%'?'Yield':'Spread','Change','Min','Max'],data);
}
export function curveSnapshot(rows, day, frequency, lag = 0, historyDays = 7) {
  if (!day) return undefined;
  let cutoff = calendarMonthsBefore(day, lag);
  const monthly = frequency === 'monthly';
  if (monthly && lag) {
    const date = new Date(utc(cutoff));
    cutoff = iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  }
  if (lag && !monthly && historyDays > 7) {
    const prior = rowOnOrBefore(rows,cutoff);
    if (prior && utc(cutoff)-utc(prior.date)<=historyDays*DAY) {
      return {date:prior.date, yields:prior.yields, dates:Object.fromEntries(Object.keys(prior.yields).map(t=>[t,prior.date]))};
    }
    return undefined;
  }
  const start = monthly ? cutoff.slice(0, 7) + '-01' : iso(utc(cutoff) - 7 * DAY);
  const yields = {}, dates = {};
  let date;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.date > cutoff) continue;
    if (row.date < start) break;
    for (const [maturity, rate] of Object.entries(row.yields)) {
      const term = Number(maturity);
      if (!Number.isFinite(term) || Object.hasOwn(yields, term) || !Number.isFinite(rate)) continue;
      yields[term] = rate;
      dates[term] = row.date;
      date ||= row.date;
    }
  }
  return date ? {date, yields, dates} : undefined;
}
function latestCountryTable(ctx,k,day,supplement){
  const series=supplement?.rows||ctx.rows(k),frequency=supplement?.frequency||ctx.yields[ctx.names[k]]?.frequency;
  const r=curveSnapshot(series,day,frequency),lastSeen=new Map();
  for(const row of series){if(row.date>day)break;for(const [term,rate] of curvePoints(row))lastSeen.set(term,row.date);}
  const labels=ctx.yields[ctx.names[k]]?.tenorLabels||{};
  const terms=[...lastSeen.keys()].sort((a,b)=>a-b),priors=new Map();
  return table(['Residual maturity','Last','Chg 1M','Chg 6M','Chg 12M','Last','Chg 1M','Chg 6M','Chg 12M','Capital growth of 1 unit','Last update'],terms.map(t=>{
    const quoteDay=lastSeen.get(t),curr=value(r,t),z=zeroPrice(curr,t);
    if(valid(curr)&&!priors.has(quoteDay))priors.set(quoteDay,[1,6,12].map(lag=>curveSnapshot(series,quoteDay,frequency,lag,ctx.yields[ctx.names[k]]?.historicalLookbackDays)));
    const h=(priors.get(quoteDay)||[null,null,null]).map(o=>value(o,t));
    return [supplement?esc(termName(t)):link(yieldURL(k,t),labels[t]||termName(t)),show(curr),...h.map(v=>bondChangeCell(spreadValue(curr,v))),show(z,2,''),...h.map(v=>{const p=zeroPrice(v,t);return bondChangeCell(valid(p)&&valid(z)?(z/p-1)*100:undefined,'price');}),show(valid(z)?100/z:undefined,3,''),esc(quoteDay)+(valid(curr)?'':' · historical')];
  }),'<tr><th></th><th colspan="4">Annualized yield</th><th colspan="4">Constant maturity zero coupon price</th><th colspan="2"></th></tr>');
}
function maturityTables(ctx,k,day) {
  const primary = latestCountryTable(ctx,k,day);
  const monthly = ctx.yields[ctx.names[k]]?.monthlyCurve;
  if (!monthly) return primary;
  const period = rowOnOrBefore(monthly.rows,day)?.date;
  const note = monthly.available === false ? ' · monthly refresh failed' : '';
  const heading = '<h3>Monthly secondary-market yields</h3><p>Banco de España Statistical Bulletin 22.6 and 22.7 · ' + esc(period || 'No published period') + note + '</p>';
  return primary + heading + (period ? latestCountryTable(ctx,k,period,monthly) : '');
}
function publishedMaturities(ctx,slug,curve){
  const nativeTerms=tenors(ctx.rows(slug));
  const cells=curve.terms.map(t=>{
    const year=t.months/12,local=nativeTerms.find(n=>Math.abs(n-year)<.001);
    const path=local===undefined || ctx.yields[ctx.names[slug]]?.source==='World Government Bonds'?'https://www.worldgovernmentbonds.com'+yieldURL(slug,year):yieldURL(slug,local);
    return [link(path,termName(year)),show(t.value),
    ...t.changes.map(v=>bondChangeCell(v)),show(t.price,2,''),
    ...t.priceChanges.map(v=>bondChangeCell(v,'price')),show(t.growth,3,''),esc(t.date)];
  });
  return table(['Residual maturity','Last','Chg 1M','Chg 6M','Chg 12M','Last','Chg 1M','Chg 6M','Chg 12M','Capital growth of 1 unit','Last update'],cells,
    '<tr><th></th><th colspan="4">Annualized yield</th><th colspan="4">Constant maturity zero coupon price</th><th colspan="2"></th></tr>')+
    '<p class="detail-source">'+link('https://www.worldgovernmentbonds.com/country/'+slug+'/','World Government Bonds')+' · '+esc(curve.date)+(curve.cached?' · cached':'')+'</p>';
}
function yearEndCurve(ctx,k){
  const series=ctx.rows(k),tranches=tenors(series),lastByYear=new Map();for(const row of series)lastByYear.set(row.date.slice(0,4),row);
  return '<p>Latest available observation for each calendar year. Each maturity opens its historical series.</p>'+table(['Period',...tranches.map(termShort)], [...lastByYear.entries()].reverse().slice(0,30).map(([y,r])=>[y+'<small>'+r.date+'</small>',...tranches.map(t=>valid(value(r,t))?link(yieldURL(k,t),show(value(r,t))):'—')]));
}
function compareTable(ctx,k,b){
  const aRows=ctx.rows(k),bRows=ctx.rows(b),a=aRows.at(-1),other=bRows.at(-1);
  const terms=[...new Set([...tenors(aRows),...tenors(bRows)])].sort((x,y)=>x-y);
  return '<p class="detail-source">'+esc(pairNote(ctx,k,b))+'</p>'+table(['Residual maturity',ctx.names[k],ctx.names[b],'Current spread'],terms.map(t=>{const p=pairs(ctx,k,t,b,t).at(-1);return [esc(termName(t)),valid(value(a,t))?link(yieldURL(k,t),show(value(a,t))):'—',valid(value(other,t))?link(yieldURL(b,t),show(value(other,t))):'—',p?(k===b?link(spreadURL(k,t,b,t),bp(p[1])):'<a href="'+esc(spreadURL(k,t,b,t))+'">'+bondChangeCell(p[1])+'</a>')+'<small>'+p[0]+'</small>':'—'];}));
}
function bindDetailControls(ctx){
  for(const select of ctx.app.querySelectorAll('[data-navigate]'))select.onchange=()=>{if(select.value)location.href=select.value;};
  sortTables(ctx.app);
}
function page(ctx,title,hero,sections,tail){
  document.title=title+' | World Government Bonds';
  ctx.app.innerHTML='<div class="detail-page"><h1>'+esc(title)+'</h1>'+hero+sectionsHTML(sections)+(tail||'')+'</div>';
  bindDetailControls(ctx);if(location.hash)requestAnimationFrame(()=>{const el=document.getElementById(location.hash.slice(1));if(el)el.scrollIntoView();});
}
function matchedPrior(series,target,monthly){
  return monthly ? series.findLast(([date]) => date.slice(0,7) === target.slice(0,7))
    : series.findLast(([date]) => date <= target && utc(target)-utc(date) <= 7*DAY);
}
export function spreadChange(series, months, monthly){
  const [day,current]=series.at(-1);
  const prior=matchedPrior(series,calendarMonthsBefore(day,months),monthly);
  return prior ? current-prior[1] : undefined;
}
function signedPeerValue(value, url){
  if(!valid(value))return '<span aria-label="No matched observation">—</span>';
  const {text: label, tone} = formatBondChange(value);
  const direction = tone === 'neg' ? 'higher' : tone === 'pos' ? 'lower' : 'flat';
  return url ? '<a class="peer-value peer-'+direction+'" href="'+esc(url)+'" aria-label="'+esc('Spread history, '+label)+'">'+label+' <span aria-hidden="true">●</span></a>'
    : '<span class="peer-value peer-'+direction+'">'+label+'</span>';
}
function mountPeerPanel(ctx,k){
  const panel = ctx.app.querySelector('.peer-panel');
  const name=ctx.names[k], home=ctx.peerMarkets?.[k] || {}, grade=rating(ctx,k);
  const last=ctx.rows(k).findLast(r=>valid(value(r,10)));
  const selector=marketSelector(ctx,k);
  const intro=last?'<p><strong>'+esc(name)+' 10Y · '+show(value(last,10))+'</strong> on '+esc(last.date)+'.</p>':'<p>No 10-year government yield is available for '+esc(name)+'.</p>';
  const peers=[],allMarkets=[];
  for(const [other,label] of Object.entries(ctx.names)){
    if(!last || other===k || !ctx.rows(other).length)continue;
    const fit=peerFit(home,ctx.peerMarkets?.[other] || {},grade,rating(ctx,other));
    const {series,peerYield}=matchedSpreads(ctx,k,10,other,10), latest=series.at(-1);
    if(!latest)continue;
    const monthly=[k,other].some(id=>ctx.yields[ctx.names[id]]?.frequency==='monthly');
    const market = {other,label,fit,series,latest,monthly,peerYield};
    allMarkets.push(market);
    if(!fit.score || utc(iso(Date.now()))-utc(latest[0])>(monthly?62:7)*DAY)continue;
    peers.push(market);
  }
  peers.sort((a,b)=>b.fit.score-a.fit.score || a.label.localeCompare(b.label));
  const matched = new Map(allMarkets.map(market => [market.other, market]));
  const method='<details class="peer-method"><summary>How peers and spreads are calculated</summary><p>Among markets with recent matched 10Y observations, GDP size contributes up to 4 points (one point less each time the size ratio doubles). The latest common annual GDP comes from the past three completed years. S&amp;P grade proximity contributes up to 3 points (half a point less per notch). World Bank income group adds 3 points for a match or 1 for adjacent groups. A shared World Bank region and a shared currency each add 2. Missing inputs earn no points. Ties are alphabetical.</p><p>Daily yields use a common trading date. Comparisons involving a monthly yield use the same calendar month, averaging daily yields in completed months with at least ten readings and coverage near both ends. Daily matches must be within seven days and monthly matches within 62 days. Changes use each row’s matched period as the starting point for the lookback. Daily lookbacks allow up to seven days before the target date. A dash means the required history is missing.</p></details>';
  const guide='<p>Spread = '+esc(name)+' 10Y yield minus the peer’s 10Y yield. Red means higher or widening. Green means lower or narrowing. Select a spread for its history.</p>';
  const all=allMarkets.sort((a,b)=>a.label.localeCompare(b.label)).map(({other,label,latest,monthly,peerYield})=>[
    link(countryURL(other),label),show(peerYield),signedPeerValue(latest[1],spreadURL(k,10,other,10)),
    esc(latest[0])+' · '+(monthly?'monthly':'daily'),link(compareURL(k,other),'Compare')
  ]);
  const directory=all.length?'<details class="peer-method"><summary>All markets with matched spreads ('+all.length+')</summary>'+table(['Market','10-year yield','Latest matched spread','Observation','Comparison'],all)+'</details>':'';
  panel.dataset.countryName = name;
  panel.innerHTML = '<div class="peer-toolbar">'+intro+'<button type="button" data-edit-peers>Modify peers</button></div><div data-peer-table></div><small data-peer-notice role="status"></small>'+method+directory+selector;
  function missingReason(key){
    if(!last)return 'No 10Y benchmark for '+name;
    if(!ctx.rows(key).some(row=>valid(value(row,10))))return 'No 10Y benchmark for '+ctx.names[key];
    return 'No overlapping 10Y observations';
  }
  const markets = Object.entries(ctx.names).filter(([key])=>key!==k)
    .map(([key,label])=>({key,label,iso2:ctx.economy?.countries?.[key]?.iso2,
      reason:matched.has(key)?'':missingReason(key)}))
    .sort((a,b)=>Number(Boolean(a.reason))-Number(Boolean(b.reason)) || a.label.localeCompare(b.label));
  mountPeerEditor(panel, {country:k, markets, recommended:peers.slice(0,10).map(p=>p.other),
    render(host,keys,custom) {
      const rows=keys.map(other=>{
        const market=matched.get(other), label=ctx.names[other];
        const details=market?.fit.reasons.slice(0,2).join(' · ') || '';
        const latest=market?.latest, monthly=market?.monthly;
        let yieldCell=show(market?.peerYield);
        if(!market){
          const quote=ctx.rows(other).findLast(row=>valid(value(row,10)));
          if(quote)yieldCell=show(value(quote,10))+'<small>Latest · '+esc(quote.date)+'</small>';
        }
        return [link(countryURL(other),label)+(details?'<small>'+esc(details)+'</small>':''),yieldCell,
          signedPeerValue(latest?.[1],spreadURL(k,10,other,10)),
          ...[1,6,12].map(m=>signedPeerValue(market?spreadChange(market.series,m,monthly):undefined)),
          latest?esc(monthly?latest[0].slice(0,7):latest[0])+'<small>'+(monthly?'monthly':'daily')+'</small>':esc(missingReason(other)),
          link(compareURL(k,other),'Compare')];
      });
      host.innerHTML=(rows.length?guide+table(['Peer market','10-year yield','Current spread','Change 1M','Change 6M','Change 12M','Matched period','Comparison'],rows):'')+
        (custom && !rows.length?'<p>No peers selected.</p>':!custom && rows.length<10?'<p>'+rows.length+' of 10 recommended peers have recent matched spreads and comparable country data.</p>':'');
      sortTables(host);
    }
  });
}
function countryPage(ctx,k){
  const n=ctx.names[k],rows=ctx.rows(k),r=ctx.countrySnapshot?rows.findLast(row=>curvePoints(row).length):rows.at(-1);
  const termList=tenors(rows),s10=value(r,10),s2=value(r,2),title=n+' Government Bonds - Yields Curve';
  const rate=bankRate(ctx,k),cds=cdsQuote(ctx,k),grade=rating(ctx,k),info=source(ctx.yields[n])||'<p class="detail-source">A reusable government yield series has not been connected for this market.</p>';
  const hero=titleCard('COUNTRY • SUMMARY',flag(n)+esc(n.toUpperCase()),r?.date)+'<div class="detail-indicators"><h3>Main Indicators</h3><div class="indicator-grid"><div><b>10-Year Gov.Bond Yield:</b> '+show(s10)+'<br><b>Spread vs 2-Year Bond:</b> '+bp(spreadValue(s10,s2))+'</div><div><b>S&amp;P Rating:</b> '+esc(grade||'—')+'</div><div><b>Central Bank Rate:</b> '+rate+'</div><div><b>5Y Credit Default Swap:</b> '+(valid(cds)?show(cds,2,' bp'):'—')+'</div></div></div>';
  const sections=[[n+' - Summary',(valid(s10)?'<p>The '+esc(n)+' 10-year government benchmark yield was <strong>'+show(s10)+'</strong> on '+esc(humanDate(r?.date))+'.</p>':'<p>No 10-year government bond observation is available.</p>')+info],
    [n+' Yield Curve','<p>The yield curve displays government bond yields across residual maturities. Hover over a maturity to compare observations. Use the legend to show or hide a curve.</p><div id="country-curves"></div><label class="dt-calendar">Observation <input id="curve-date" type="date" '+(r?'min="'+rows[0].date+'" max="'+r.date+'" value="'+r.date+'"':'disabled')+'></label><div id="curve-table"></div>'],
    [n+' Yield History',yearEndCurve(ctx,k)],
    [n+' Yield Analysis','<p>Internal spread on key maturities, in basis points. '+help('One basis point is 0.01 percentage point. Negative values indicate a lower yield for the longer maturity.')+'</p>'+table(['Long vs short term','Last spread','Observation'],[[10,2],[5,2],[2,1]].map(([a,b])=>{const p=pairs(ctx,k,a,k,b).at(-1);return [link(spreadURL(k,a,k,b),termShort(a)+' vs '+termShort(b)),p?bp(p[1]):'—',p?p[0]:'—'];}))],
    [n+' Credit Ratings',table(ratingHeaders,ratingRows(ctx.credit.ratings?.[n]))+link('/credit-rating/'+k+'/',n+' Credit Ratings History')],
    [n+' Interest Rates',table(['Interest rates','Value'],[['Central Bank Rate',rate]])+link('/central-bank-rates/','World central bank rates')],
    [n+' Credit Default Swaps',table(['Contract','CDS'],[[link('/cds-historical-data/'+k+'/5-years/','5-year sovereign CDS'),show(cds,2,' bp')]])],
    ['10-year sovereign spread peers','<div class="peer-panel"></div>'],
    [n+' Government Bonds Prices',priceTable(k,termList,r)]];
  const points=curvePoints(ctx.countrySnapshot?curveSnapshot(rows,r?.date,ctx.yields[n]?.frequency):r);
  if(ctx.countrySnapshot){
    const market=ctx.bondMarkets?.markets?.[k],published=market?.curve;
    if(published?.history.length){
      const historical=table(['Period',...published.historyTerms,'10Y − 2Y'],published.history.map(([period,...values])=>
        [esc(period),...values.slice(0,-1).map(v=>show(v)),bp(values.at(-1))]));
      sections[2][1]=historical+'<p class="detail-source">'+link('https://www.worldgovernmentbonds.com/country/'+k+'/','World Government Bonds')+' · '+esc(published.date)+'</p>'+
        (ctx.yields[n]?.source==='World Government Bonds'?'':'<h3>National source history</h3>'+sections[2][1]);
    }
    if(published?.ratings.length){
      sections[4][1]+='<h3>World Government Bonds ratings</h3>'+table(ratingHeaders,ratingRows(published.ratings));
    }
    const benchmark=points.length===1?points[0][0]:null;
    ctx.countrySnapshot(ctx,{slug:k,sections,info,publishedTable:published?publishedMaturities(ctx,k,published):'',latest:r,points,yield10:s10,yield2:s2,
      benchmarkLabel:benchmark===null?'':termSlug(benchmark).replace(/s$/,''),historicalCurve:benchmark!==null && rows.some(row=>curvePoints(row).length>1)});
    const publishedHost=ctx.app.querySelector('#published-curve');
    if(publishedHost){
      const bands=['Latest','1M ago','6M ago','12M ago'].map((name,i)=>({name,color:yieldCurveColors[i],thick:!i,dashed:!!i,
        dates:i?{}:Object.fromEntries(published.terms.map(t=>[t.months/12,t.date])),
        points:(published.bands[name]||[]).map(([m,v])=>[m/12,v])}));
      setupCurve(publishedHost,n+' government bond yields',bands,'World Government Bonds · '+published.date,'World Government Bonds');
      sortTables(ctx.app.querySelector('#us-maturities'));
    }
    const history=ctx.app.querySelector('#profile-benchmark');
    if(history)setupHistory(history,termName(benchmark)+' government yield',seriesFor(rows,benchmark),'%');
  }else page(ctx,title,hero,sections,info);
  mountPeerPanel(ctx,k);
  bindDetailControls(ctx);
  if(points.length<2){
    const pageMarker=ctx.app.firstElementChild;
    import('./fitted-curves.js').then(({mountFittedCurve})=>{
      if(pageMarker===ctx.app.firstElementChild)mountFittedCurve(ctx,n);
    });
  }
  const date=ctx.app.querySelector('#curve-date'),host=ctx.app.querySelector('#country-curves'),tableNode=ctx.app.querySelector('#curve-table');
  if(!date){
    if(tableNode && r){tableNode.innerHTML=maturityTables(ctx,k,r.date);sortTables(tableNode);}
    return;
  }
  const draw=()=>{const current=r&&rowOnOrBefore(rows,date.value||r.date),day=current?.date||'';const bands=[['Latest',0],['1M ago',1],['6M ago',6],['12M ago',12]].map(([name,d],i)=>{const old=curveSnapshot(rows,day,ctx.yields[n]?.frequency,d,ctx.yields[n]?.historicalLookbackDays);return {name,date:old?.date,dates:old?.dates,color:yieldCurveColors[i],thick:!i,dashed:!!i,points:curvePoints(old)};});setupCurve(host,n.toUpperCase()+' YIELD CURVE',bands,esc(n)+' Government Bonds · '+esc(humanDate(day)));tableNode.innerHTML=day?(bands[0].points.length===1?'<p class="detail-source">Only one maturity is available for this observation. Each marker represents a single published yield.</p>':'')+maturityTables(ctx,k,day)+'<p class="detail-source">Zero-coupon prices and capital growth use annual compounding. Capital growth is the modeled maturity value of one unit invested today.</p>':'No observed curve.';sortTables(tableNode);};date.onchange=draw;draw();
}
function historyPage(ctx,k,t){
  const n=ctx.names[k],rows=ctx.rows(k),series=seriesFor(rows,t),last=series.at(-1),title=n+' '+termName(t).replace(/\b\w/g,c=>c.toUpperCase())+' Bond',all=tenors(rows);
  const old=last?atLag(rows,last[0],1):undefined,change=spreadValue(last?.[1],value(old,t));
  const intro=titleCard('GOVERNMENT BOND • YIELD',flag(n)+esc(n.toUpperCase())+' - '+esc(termName(t)),last?.[0],'<div class="detail-number">'+show(last?.[1])+'</div><p>'+bondChangeCell(change)+' &nbsp; 1 month</p>');
  const sections=[[title+' - Interactive Chart','<div id="history-chart"></div>'],
    [title+' - Latest Yield Change',rangeTable(series,'%')],
    [title+' - Yearly Range',yearlyTable(series,'%')],
    [title+' - Spread',table(['Residual maturity','Domestic spread','History'],all.filter(u=>u!==t).map(u=>{const p=pairs(ctx,k,t,k,u).at(-1);return [esc(termName(u)),bp(p?.[1]),link(spreadURL(k,t,k,u),'Spread history')];}))],
    [title+' - Prices',priceTable(k,[t],rows.at(-1))],
    [n+' Government Bonds',termSelector(ctx,k,t)+link(countryURL(k),n+' Government Bonds')+' · '+link('/bond-forecast/'+k+'/'+termSlug(t)+'/','Yield forecast')]];
  page(ctx,title+' - Historical Data',intro,sections,source(ctx.yields[n]));setupHistory(ctx.app.querySelector('#history-chart'),title,series,'%');
}
function comparisonPage(ctx,k,b){
  const a=ctx.names[k],n=ctx.names[b],x=ctx.rows(k),y=ctx.rows(b),left=x.at(-1),right=y.at(-1);
  const intro=titleCard('COUNTRY • COMPARISON',flag(a)+esc(a.toUpperCase())+' &nbsp; vs &nbsp; '+flag(n)+esc(n.toUpperCase()))+marketSelector(ctx,k,b);
  page(ctx,a+' vs '+n+' Country Comparison',intro,[['Government Bonds Comparison','<div id="comparison-chart"></div>'+compareTable(ctx,k,b)],['Credit Rating comparison',table(['Agency',a,n],[['S&amp;P',esc(rating(ctx,k)||'—'),esc(rating(ctx,b)||'—')]])],['Interest Rate comparison',table(['Interest rates',a,n],[['Central Bank Rate',bankRate(ctx,k),bankRate(ctx,b)]])],['CDS comparison',table(['Credit default swap',a,n],[['5-year',show(cdsQuote(ctx,k),2,' bp'),show(cdsQuote(ctx,b),2,' bp')]])]],source(ctx.yields[a])+source(ctx.yields[n]));
  setupCurve(ctx.app.querySelector('#comparison-chart'),a+' and '+n+' Yield Curves',[{name:a+' ('+humanDate(left?.date)+')',date:left?.date,color:'#162bcd',points:curvePoints(left)},{name:n+' ('+humanDate(right?.date)+')',date:right?.date,color:'#397933',points:curvePoints(right)}]);
}
function spreadPage(ctx,k,t,b,u){
  const a=ctx.names[k],n=ctx.names[b],s=pairs(ctx,k,t,b,u),last=s.at(-1),title=a+' '+termName(t)+' / '+n+' '+termName(u)+' Spread';
  const peerFrequency=k!==b && t===10 && u===10 ? ([a,n].some(name=>ctx.yields[name]?.frequency==='monthly')?'monthly':'daily') : undefined;
  page(ctx,title,titleCard('GOVERNMENT BONDS • SPREAD',flag(a)+esc(a)+' / '+flag(n)+esc(n),last?.[0],'<div class="detail-number">'+bp(last?.[1])+'</div>'),[[title+' - Interactive Chart','<div id="spread-chart"></div>'],[title+' - Latest variations',rangeTable(s,' bp',peerFrequency)],[title+' - Yearly Range',yearlyTable(s,' bp')],[a+' vs '+n+': Government Bond Spread Comparison',compareTable(ctx,k,b)+link(compareURL(k,b),'Country Full Comparison: '+a+' / '+n)]],source(ctx.yields[a])+(k===b?'':source(ctx.yields[n])));
  setupHistory(ctx.app.querySelector('#spread-chart'),title,s,' bp');
}
function detailDirectory(ctx,type) {
  const markets=Object.entries(ctx.names).sort((a,b)=>a[1].localeCompare(b[1])),options=markets.map(([k,name])=>'<option value="'+esc(k)+'">'+esc(name)+'</option>').join('');
  const header=type==='country-comparison'?'Country Comparison':'Government Bond Historical Data';
  const rows=markets.map(([k,name])=>{const obs=ctx.rows(k),terms=tenors(obs);return [link(countryURL(k),name),terms.length?terms.map(t=>link(yieldURL(k,t),termShort(t))).join(' · '):'No yield history available'];});
  let form='';
  if(type==='country-comparison')form='<form id="pair-picker" class="dt-selection"><label>Country <select data-country-picker name="first">'+options+'</select></label><label>Compare with <select data-country-picker name="second">'+options+'</select></label><button type="submit">Compare</button></form>';
  document.title=header+' | World Government Bonds';
  ctx.app.innerHTML='<div class="detail-page"><h1>'+header+'</h1>'+form+'<label>Find a market <input id="market-query" type="search"></label>'+table(['Country','Maturities'],rows)+'</div>';
  if(form){const picker=ctx.app.querySelector('#pair-picker');picker.elements.second.selectedIndex=Math.min(1,markets.length-1);picker.onsubmit=e=>{e.preventDefault();const path=compareURL(picker.elements.first.value,picker.elements.second.value);location.href=ctx.routeURL?ctx.routeURL(path):path;};}
  countryFilter(ctx.app.querySelector('#market-query'),()=>markets.map(([,name])=>name),matches=>{
    for(const row of ctx.app.querySelectorAll('tbody tr'))row.hidden=!matches(row.cells[0].textContent);
  });
  sortTables(ctx.app);
}
export function renderDetail(context,path=location.pathname){
  const ctx={...context,rows:k=>context.yields[context.names[k]]?.rows||[]},[section,slug,term]=path.split('/').filter(Boolean);
  if(!slug&&['bond-historical-data','country-comparison'].includes(section))detailDirectory(ctx,section);
  else if(section==='country'&&ctx.names[slug])countryPage(ctx,slug);
  else if(section==='bond-historical-data'&&ctx.names[slug]&&valid(parseTerm(term)))historyPage(ctx,slug,parseTerm(term));
  else if(section==='country-comparison'){const [a,b]=(slug||'').split('-vs-');if(!ctx.names[a]||!ctx.names[b])return false;comparisonPage(ctx,a,b);}
  else if(section==='spread'){const parse=s=>/^(.+)-(\d+(?:\.\d+)?-(?:months?|years?))$/.exec(s||'');const [a,b]=(slug||'').split('-vs-').map(parse);if(!a||!b||!ctx.names[a[1]]||!ctx.names[b[1]])return false;spreadPage(ctx,a[1],parseTerm(a[2]),b[1],parseTerm(b[2]));}
  else return false;
  return true;
}
