import {setupCurve, renderDetail} from './detail.js';
import {countryCode, renderGlobal} from './global.js';
import {renderSecondary} from './secondary.js';

const root='/world-rates.html';
const url=path=>path==='/'?root:root+'?view='+encodeURIComponent(path);
const palette=['#ff9d00','#65b6fb','#a398ef','#57d5af'];
const sections=[
  ['Overview','/'],['Economic Environment','/economic-environment/'],['Markets','/markets/'],['Compare','/country-comparison/'],
  ['Inversions','/inverted-yield-curves/'],['Spreads','/spread-historical-data/'],
  ['Policy rates','/central-bank-rates/'],['Ratings','/world-credit-ratings/'],
  ['Sovereign CDS','/sovereign-cds/'],['News','/latest-news/']
];
function link(label,path){
  const a=document.createElement('a');a.textContent=label;a.href=url(path);return a;
}
function countryOption(name){
  const code=countryCode(name);
  if(!code)return name;
  return Array.from(code,c=>String.fromCodePoint(127397+c.charCodeAt(0))).join('')+' '+name;
}
function flagLabels(container){
  for(const el of container.querySelectorAll('td a, .sec-directory a, select option')){
    const name=el.textContent.trim(),code=countryCode(name);
    if(!code)continue;
    if(el.tagName==='OPTION'){el.textContent=countryOption(name);continue;}
    if(el.querySelector('.flag')||el.previousElementSibling?.classList.contains('flag'))continue;
    const icon=document.createElement('span');
    icon.className='flag flag-'+code;icon.setAttribute('aria-hidden','true');
    el.prepend(icon);
  }
}
function dashboard(ctx){
  ctx.app.innerHTML='<h1>World Rates</h1><div class="snapshot"></div><div class="board"><section class="panel"><div class="panel-title"><h2>Sovereign yield curves</h2><select aria-label="Chart market"></select></div><div id="benchmark-chart"></div><p class="chart-source"></p></section><section class="panel"><div class="panel-title"><h2>Daily benchmarks</h2></div><table><thead><tr><th>Market</th><th>10Y yield</th><th>10Y − 2Y</th></tr></thead><tbody></tbody></table></section></div>';
  const markets=Object.entries(ctx.names).filter(([,n])=>ctx.yields[n]?.rows?.length);
  const daily=markets.filter(([,n])=>ctx.yields[n].frequency==='daily');
  const snap=ctx.app.querySelector('.snapshot');
  for(const [label,count,path] of [['Yield markets',markets.length,'/markets/'],['Daily markets',daily.length,'/bond-historical-data/'],['Monthly markets',markets.filter(([,n])=>ctx.yields[n].frequency==='monthly').length,'/markets/'],['Policy rate markets',Object.values(ctx.rates).filter(r=>r.rows?.length).length,'/central-bank-rates/']]){
    const a=link(label,path),b=document.createElement('b');b.textContent=count;a.append(b);snap.append(a);
  }
  const select=ctx.app.querySelector('.panel select');
  for(const [key,name] of daily.sort((a,b)=>a[1].localeCompare(b[1]))){
    select.add(new Option(name,key));const tr=ctx.app.querySelector('tbody').insertRow(),q=ctx.yields[name].rows.at(-1);
    tr.insertCell().append(link(name,'/country/'+key+'/'));const ten=q.yields[10],two=q.yields[2];
    tr.insertCell().textContent=Number.isFinite(ten)?ten.toFixed(2)+'%':'—';
    const diff=tr.insertCell();diff.textContent=Number.isFinite(ten)&&Number.isFinite(two)?Math.round((ten-two)*100)+' bp':'—';
    tr.title=q.date;
  }
  if(daily.some(([k])=>k==='united-states'))select.value='united-states';
  function draw(){
    const host=ctx.app.querySelector('#benchmark-chart'),entry=ctx.yields[ctx.names[select.value]];
    if(!entry){host.textContent='Daily yield curves unavailable.';return;}
    const rows=entry.rows,last=rows.at(-1),bands=[0,30,180,365].map((days,i)=>{
      const cutoff=new Date(Date.parse(last.date)-days*86400000).toISOString().slice(0,10);
      const row=rows.findLast(r=>r.date<=cutoff);
      return {name:i?days+'D ago':'Latest',date:row?.date,color:palette[i],thick:!i,dashed:!!i,points:Object.entries(row?.yields||{}).filter(([,v])=>Number.isFinite(v)).map(([t,v])=>[Number(t),v]).sort((a,b)=>a[0]-b[0])};
    });
    setupCurve(host,ctx.names[select.value],bands,last.date);
    const source=ctx.app.querySelector('.chart-source');
    source.replaceChildren(document.createTextNode(entry.source+' · '+last.date+(entry.available===false?' · cached':'')+(Date.now()-Date.parse(last.date)>7*86400000?' · stale':'')+' · '),link('Country detail →','/country/'+select.value+'/'));
  }
  select.onchange=draw;draw();
}
export function openWorkspace(ctx){
  const path=new URLSearchParams(location.search).get('view')||'/';
  ctx.routeURL=url;ctx.curveColors=palette;
  const nav=document.querySelector('.rate-tabs');
  const parts=path.split('/').filter(Boolean);
  const economic=parts[0]==='economic-environment';
  const country=parts[1] || 'united-states';
  for(const [label,target] of sections){
    const isEconomic=target==='/economic-environment/';
    const retainCountry=isEconomic && (economic || parts[0]==='country');
    const a=link(label,retainCountry ? target+country+'/' : target);
    if(target===path || (isEconomic && economic))a.setAttribute('aria-current','page');
    nav.append(a);
  }
  document.querySelector('#feeds').href=url('/connections/');
  const picker=document.querySelector('#market');picker.add(new Option('Select country…',''));
  for(const [key,n] of Object.entries(ctx.names).sort((a,b)=>a[1].localeCompare(b[1]))){
    const iso2=ctx.economy?.countries?.[key]?.iso2;
    const label=iso2 ? Array.from(iso2,c=>String.fromCodePoint(127397+c.charCodeAt(0))).join('')+' '+n : countryOption(n);
    picker.add(new Option(label,key));
  }
  if(economic){
    picker.value=country;
    picker.onchange=()=>{
      if(!picker.value)return;
      const u=new URL(location.href);
      u.searchParams.set('view','/economic-environment/'+picker.value+'/');
      location.href=u.href;
    };
    document.title=(ctx.names[country] || 'Country')+' · Economic Environment | Equity Terminal';
    import('./economy.js').then(({renderEconomy})=>renderEconomy(ctx,country))
      .catch(()=>{ctx.app.textContent='Economic Environment could not load. Reload to try again.';});
    return;
  }
  if(path.startsWith('/country/'))picker.value=path.split('/')[2];
  picker.onchange=()=>{if(picker.value)location.href=url('/country/'+picker.value+'/');};
  if(path==='/'){dashboard(ctx);flagLabels(ctx.app);return;}
  const route=path==='/markets/'?'':path.split('/').filter(Boolean)[0];
  function keepWorkspace(node){
    if(!node.querySelectorAll)return;
    flagLabels(node);
    const selector='a[href^="/"],select[data-navigate] option[value^="/"]';
    for(const el of [...(node.matches?.(selector)?[node]:[]),...node.querySelectorAll(selector)]){
      const attr=el.tagName.toLowerCase()==='option'?'value':'href',value=el.getAttribute(attr);
      if(!value.startsWith(root)&&!value.startsWith('//'))el.setAttribute(attr,url(value==='/'?'/markets/':value));
    }
  }
  if(!(renderSecondary(ctx,path)||renderDetail(ctx,path)||renderGlobal(ctx,route)))ctx.app.replaceChildren(link('Return to World Rates','/'));
  keepWorkspace(ctx.app);
  new MutationObserver(changes=>{for(const change of changes)for(const node of change.addedNodes)keepWorkspace(node);}).observe(ctx.app,{childList:true,subtree:true});
  document.title=(ctx.app.querySelector('h1')?.textContent||'World Rates')+' | Equity Terminal';
}
