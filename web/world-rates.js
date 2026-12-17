import {addFieldHelp} from './field-help.js';
import {renderRateNavigation} from './rate-navigation.js';
import {setupCurve, renderDetail, curveSnapshot} from './detail.js';
import {countryCode, renderGlobal} from './global.js';
import {renderSecondary} from './secondary.js';

const viewPrefix='/?view=';
const url=path=>viewPrefix+encodeURIComponent(path);
const palette=['#ff9d00','#65b6fb','#a398ef','#57d5af'];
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
  ctx.app.innerHTML='<h1>World Rates</h1><div class="snapshot"></div><div class="board"><section class="panel"><div class="panel-title"><h2>Sovereign yield curves</h2><select data-country-picker aria-label="Chart market"></select></div><div id="benchmark-chart"></div><p class="chart-source"></p></section><section class="panel daily-benchmarks"><div class="panel-title"><h2>Daily benchmarks</h2></div><table><thead><tr><th>Market</th><th>10Y yield</th><th>10Y − 2Y</th></tr></thead><tbody></tbody></table></section></div>';
  const columns=ctx.app.querySelectorAll('.board table th');
  addFieldHelp(columns[1],'yield10','10-year yield');
  addFieldHelp(columns[2],'slope10_2','10-year minus 2-year yield spread');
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
      const row=curveSnapshot(rows,cutoff,entry.frequency);
      return {name:i?days+'D ago':'Latest',date:row?.date,dates:row?.dates,color:palette[i],thick:!i,dashed:!!i,points:Object.entries(row?.yields||{}).filter(([,v])=>Number.isFinite(v)).map(([t,v])=>[Number(t),v]).sort((a,b)=>a[0]-b[0])};
    });
    setupCurve(host,ctx.names[select.value],bands,last.date);
    const source=ctx.app.querySelector('.chart-source');
    source.replaceChildren(document.createTextNode(entry.source+' · '+last.date+(entry.available===false?' · cached':'')+(Date.now()-Date.parse(last.date)>(entry.freshnessDays||7)*86400000?' · stale':'')+' · '),link('Country detail →','/country/'+select.value+'/'));
  }
  select.onchange=draw;draw();
}
export function openWorkspace(ctx,path){
  ctx.routeURL=url;ctx.curveColors=palette;
  const navigation=renderRateNavigation(ctx,path,url,countryOption);
  const {economic,country,mode,global}=navigation;
  ctx.navigation=navigation;
  if(navigation.news){
    const slug=path.split('/').filter(Boolean)[1];
    if(!Object.hasOwn(ctx.names,slug)){
      ctx.app.textContent='Country unavailable.';return;
    }
    const name=ctx.names[slug],heading=document.createElement('h1'),panel=document.createElement('section');
    heading.textContent=name+' · News';panel.className='panel news-panel';
    document.title=heading.textContent+' | Equity Terminal';
    panel.textContent='Loading headlines…';ctx.app.replaceChildren(heading,panel);
    Promise.all([import('./news-headlines.js'),fetch('/news/'+encodeURIComponent(slug)+'.json').then(r=>{
      if(!r.ok)throw Error(r.status);return r.json();
    })]).then(([{mountHeadlines},snapshot])=>mountHeadlines(panel,snapshot))
      .catch(()=>{panel.textContent='Country headlines could not be loaded. Reload to try again.';});
    return;
  }
  if(navigation.monitor){
    const slug=path.split('/').filter(Boolean)[1];
    document.title=(ctx.names[slug] || 'Country')+' · Economy health monitor | Equity Terminal';
    import('./economy-health.js').then(({mountMonitorPage})=>mountMonitorPage(ctx.app,ctx,slug))
      .catch(()=>{ctx.app.textContent='Economy health monitor could not load. Reload to try again.';});
    return;
  }
  if(economic){
    document.title=(global?'Economic Environment':(ctx.names[country] || 'Country')+' · Economic Environment')+' | Equity Terminal';
    import('./economy.js').then(({renderEconomy})=>renderEconomy(ctx,country,mode))
      .catch(()=>{ctx.app.textContent='Economic Environment could not load. Reload to try again.';});
    return;
  }
  if(path==='/'){dashboard(ctx);flagLabels(ctx.app);return;}
  const route=path==='/markets/'?'':path.split('/').filter(Boolean)[0];
  function keepWorkspace(node){
    if(!node.querySelectorAll)return;
    flagLabels(node);
    const selector='a[href^="/"],select[data-navigate] option[value^="/"]';
    for(const el of [...(node.matches?.(selector)?[node]:[]),...node.querySelectorAll(selector)]){
      const attr=el.tagName.toLowerCase()==='option'?'value':'href',value=el.getAttribute(attr);
      if(!value.startsWith(viewPrefix)&&!value.startsWith('//'))el.setAttribute(attr,url(value==='/'?'/markets/':value));
    }
  }
  if(!(renderSecondary(ctx,path)||renderDetail(ctx,path)||renderGlobal(ctx,route)))ctx.app.replaceChildren(link('Return to World Rates','/'));
  keepWorkspace(ctx.app);
  new MutationObserver(changes=>{for(const change of changes)for(const node of change.addedNodes)keepWorkspace(node);}).observe(ctx.app,{childList:true,subtree:true});
  document.title=(ctx.app.querySelector('h1')?.textContent||'World Rates')+' | Equity Terminal';
}
