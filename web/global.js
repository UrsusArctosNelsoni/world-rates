import {nextDecision,watchDecisionClock} from './decision-clock.js';
import {countryCode, flag, prependCountryFlag} from './country-flags.js';
export {countryCode, prependCountryFlag};
import {mountPeerEditor} from './peer-editor.js';
import {chartTooltip} from './chart-tooltip.js';
import {bondChangeCell} from './bond-change.js';
import {mountHeadlines} from './news-headlines.js';
import {pairs} from './detail.js';

const routes = {
  '': 'World Government Bonds',
  'inverted-yield-curves': 'Inverted Yield Curves',
  'spread-historical-data': 'World Government Bonds – Current Spreads',
  'world-credit-ratings': 'World Credit Ratings',
  'central-bank-rates': 'Central Bank Rates',
  'sovereign-cds': 'Sovereign CDS',
  'latest-news': 'Latest News'
};
const agencies = ['S&P', "Moody's", 'Fitch', 'DBRS'];
const defaultBenchmarks = ['Germany','United States','China','Australia'];
const numeric = n => typeof n === 'number' && Number.isFinite(n);
const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const link = (url,text) => '<a href="'+escape(url)+'">'+escape(text)+'</a>';
const pct = (value,n=3) => numeric(value) ? value.toFixed(n)+'%' : '—';
const bp = n => numeric(n) ? n.toFixed(1)+' bp' : '—';
const cell = (text,sort=text,cls='')=>({text,sort,cls});
const empty = ()=>cell('—',null,'blank');
const asDate = date => date ? new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}) : '—';
const dateBack = (date,days)=>new Date(Date.parse(date+'T00:00:00Z')-days*864e5).toISOString().slice(0,10);
const delta = (a,b)=>numeric(a)&&numeric(b)?Math.round((a-b)*10000)/100:null;
const maxDate = dates=>dates.filter(Boolean).sort().at(-1);
const aliases = {'Macedonia':'North Macedonia','United States of America':'United States','Czechia':'Czech Republic','Republic of Korea':'South Korea','Korea':'South Korea','Russian Federation':'Russia','Türkiye':'Turkey','Dem. Rep. Congo':'Democratic Republic of the Congo','United Republic of Tanzania':'Tanzania'};
function countryCell(name,href){
  return cell(flag(name)+(href?'<a class="row-link" href="'+escape(href)+'">'+escape(name)+'</a>':escape(name)),name);
}
function table(headers,rows,{groups,order=0,desc=false}={}){
  const col=typeof order==='number'?order:0;
  const comparer=(a,b)=>{
    const x=a[col].sort,y=b[col].sort;if(x==null||y==null)return Number(x==null)-Number(y==null);
    return (desc?-1:1)*(typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y)));
  };
  const head=groups?'<tr class="group">'+groups.map(([label,n])=>'<th colspan="'+n+'">'+escape(label)+'</th>').join('')+'</tr>':'';
  return '<div class="bond-tablewrap"><table class="bond-table"><thead>'+head+'<tr>'+headers.map((v,i)=>'<th scope="col" '+(i===order?'aria-sort="'+(desc?'descending':'ascending')+'"':'')+'><button type="button" data-sort="'+i+'">'+escape(v)+'</button></th>').join('')+'</tr></thead><tbody>'+[...rows].sort(comparer).map(row=>'<tr>'+row.map(({text,sort,cls})=>'<td class="'+escape(cls)+'" data-value="'+escape(sort??'')+'" data-type="'+typeof sort+'">'+text+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function wireSorting(root){
  root.querySelectorAll('[data-sort]').forEach(button=>{
    button.onclick=()=>{
      const th=button.closest('th'),tab=button.closest('table'),col=Number(button.dataset.sort),asc=th.getAttribute('aria-sort')!=='ascending';
      tab.querySelectorAll('[aria-sort]').forEach(h=>h.removeAttribute('aria-sort'));th.setAttribute('aria-sort',asc?'ascending':'descending');
      const body=tab.tBodies[0],cmp=new Intl.Collator(undefined,{numeric:true});
      const sorted=Array.from(body.rows).sort((a,b)=>{
        const x=a.cells[col].dataset,y=b.cells[col].dataset;
        if(!x.value||!y.value)return Number(!x.value)-Number(!y.value);
        return (asc?1:-1)*(x.type==='number'&&y.type==='number'?Number(x.value)-Number(y.value):cmp.compare(x.value,y.value));
      });
      body.append(...sorted);
    };
  });
}
function readMarkets(ctx){
  const {yields,rates,names,credit={}}=ctx;
  const keysByName=Object.fromEntries(Object.entries(names).map(([k,v])=>[v,k]));
  const universe=[...new Set([...Object.values(names),...Object.keys(yields),...Object.keys(rates),...Object.keys(credit.ratings||{}),...Object.keys(credit.cds||{})])];
  const dataContext={names,yields,rows:key=>yields[names[key]]?.rows||[]};
  return universe.map(name=>{
    const source=yields[name]||{},rows=source.rows||[],policy=rates[name]||{},policyRows=policy.rows||[];
    const key=keysByName[name]||slug(name);
    const ratings=credit.ratings?.[name]||[],quotes=credit.cds?.[name]||[];
    const tenYears=rows.filter(r=>numeric(r.yields?.[10]));
    return {key,name,source,rows,dataContext,pairCache:new Map(),policy,policyRows,policyLast:policyRows.at(-1),latest:rows.at(-1),ratings,quotes,tenYears,ten:tenYears.at(-1),countryUrl:'/country/'+key+'/',ratingUrl:'/credit-rating/'+key+'/',cdsUrl:'/cds-historical-data/'+key+'/5-years/'};
  });
}
function aligned(left,right,tenor=10,other=10){
  if(!left||!right)return null;
  const cacheKey=[right.key,tenor,other].join('/');
  if(left.pairCache.has(cacheKey))return left.pairCache.get(cacheKey);
  const latest=pairs(left.dataContext,left.key,tenor,right.key,other).at(-1);
  const monthly=[left,right].some(m=>m.source.frequency==='monthly');
  const pair=latest?{date:latest[0],value:latest[1],monthly}:null;
  left.pairCache.set(cacheKey,pair);return pair;
}
const tenorPath=(n)=>n===1?'1-year':n+'-years';
const spreadHref=(a,t,b,u)=>'/spread/'+a.key+'-'+tenorPath(t)+'-vs-'+b.key+'-'+tenorPath(u)+'/';
function spreadCell(a,t,b,u,highlight=false){
  const pair=aligned(a,b,t,u);if(!pair)return empty();
  const quote = a.key===b.key ? bp(pair.value) : bondChangeCell(pair.value);
  return cell('<a title="'+escape((pair.monthly?'Monthly averages · ':'Daily observations · ')+asDate(pair.date))+'" href="'+spreadHref(a,t,b,u)+'">'+quote+'</a>',pair.value,highlight&&pair.value<0?'inverse-cell':'');
}
function quoteNote(m){
  const day=m.ten?.date,monthly=m.source.frequency==='monthly',stale=day&&Date.now()-Date.parse(day)>(monthly?62:7)*864e5;
  return [monthly?'monthly average':'daily observation',m.source.available===false?'refresh unavailable':'',stale?'stale':''].filter(Boolean).join(' · ');
}
function quoteCell(m){
  const v=m.ten?.yields[10];return numeric(v)?cell('<a title="'+escape(asDate(m.ten.date)+' · '+quoteNote(m))+'" href="/bond-historical-data/'+m.key+'/10-years/">'+pct(v)+'</a>'+(m.source.frequency==='monthly'?'<sup title="Monthly average"> M</sup>':'')+(quoteNote(m).includes('stale')||m.source.available===false?' <small class="warn">cached</small>':''),v):empty();
}
function target(row){
  if(!row)return '—';return row[1]===row[2]?pct(row[1],2):pct(row[1],2)+' – '+pct(row[2],2);
}
function latestRating(m,agency){return m.ratings.filter(r=>r.agency===agency).at(-1);}
function ratingCell(m,agency){
  const r=latestRating(m,agency);if(!r)return empty();
  const dir=(r.outlook||'').toLowerCase();const dot=dir==='positive'||dir==='negative'?' <span class="'+(dir==='positive'?'pos':'neg')+'" title="'+escape(dir+' outlook')+'">●</span>':'';
  return cell('<a href="'+escape(m.ratingUrl)+'" title="'+escape(asDate(r.date)+' · '+r.source)+'">'+escape(r.grade)+'</a>'+dot,r.grade);
}
function policyChange(m){
  if(Object.hasOwn(m.policy,'lastChange'))return m.policy.lastChange;
  for(let i=m.policyRows.length-1;i>0;i--){
    const r=m.policyRows[i],p=m.policyRows[i-1];
    if(r[1]!==p[1]||r[2]!==p[2])return {date:r[0],lowerBp:delta(r[1],p[1]),upperBp:delta(r[2],p[2])};
  }return null;
}
function footnote(text){return '<p class="source-foot">'+escape(text)+' · '+link('/connections/','Data connections')+'</p>';}
function info(text){return '<div class="reference-note">'+text+'</div>';}
function resources(title,body){return '<div class="page-copy"><h2>'+escape(title)+'</h2><p>'+escape(body)+'</p></div>';}
function band(v){return !numeric(v)?'#fff':v<=150?'#c9f37e':v<=300?'#f2eb80':'#ef919a';}
function ratingBand(grade){
  if(!grade||grade==='NR')return '#fff';const token=grade.toUpperCase().replace(/\s*\((?:high|low)\)/gi,'').replace(/\s/g,'');
  if(/^AAA/.test(token))return '#13a390';
  if(/^AA|^A[123+–-]?$/.test(token))return '#c4efc1';
  if(/^BBB|^BAA/.test(token))return '#fff0a0';
  if(/^B/.test(token))return '#f6ab5e';
  return '#ea7777';
}
function mapView(ctx,markets,title,measure,legend,date){
  const byName=new Map(markets.map(m=>[m.name.toLowerCase(),m]));
  const values=new Map(markets.map(m=>[m,measure(m)]));
  const shapes=ctx.geography.map(([name,d])=>{
    const alias=aliases[name]||name,m=byName.get(name.toLowerCase())||byName.get(alias.toLowerCase());
    const data=values.get(m), label=name+' · '+(data?.label||'No observation');
    const shape='<path d="'+escape(d)+'" fill="'+escape(data?.color||'#fff')+'"/>';
    return m?'<a href="'+escape(data?.url||m.countryUrl)+'" data-map-label="'+escape(label)+'" tabindex="0" aria-label="'+escape(label)+'">'+shape+'</a>':'<g data-map-label="'+escape(label)+'">'+shape+'</g>';
  }).join('');
  return '<div class="world-chart"><h3 data-map-title>'+escape(title)+'</h3><div class="chart-date">'+escape(date?asDate(date):'')+'</div><div class="map-zoom"><button type="button" data-zoom="1.35" aria-label="Zoom in">+</button><button type="button" data-zoom="0.74" aria-label="Zoom out">−</button></div><div class="chart-actions"><button type="button" aria-label="Chart context menu" aria-expanded="false">≡</button><ul hidden>'+['View in full screen','Print chart','Download PNG image','Download JPEG image','Download SVG vector image'].map((action,i)=>'<li><button data-export="'+i+'">'+action+'</button></li>').join('')+'</ul></div><svg class="geo-viewport" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 302" role="group" aria-label="'+escape(title)+'"><g class="map-layer">'+shapes+'</g></svg><p class="geo-credit">© Natural Earth</p></div><div class="map-key"><div class="legend-bands"><strong>'+escape(legend.title)+'</strong><div>'+legend.bands.map(([v,c])=>'<span style="background:'+c+'">'+escape(v)+'</span>').join('')+'</div></div><div class="asof">Latest observation:<br>'+escape(asDate(date))+'</div></div>';
}
function bindMap(root){
  const chart=root.querySelector('.world-chart');if(!chart)return;
  const svg=chart.querySelector('svg'),layer=chart.querySelector('.map-layer'),tip=chartTooltip(chart),menu=chart.querySelector('.chart-actions ul'),menuButton=chart.querySelector('.chart-actions>button');
  let zoom=1,tx=0,ty=0,drag=null,moved=false;
  function transform(){layer.setAttribute('transform','translate('+tx+' '+ty+') translate(360 151) scale('+zoom+') translate(-360 -151)');}
  for(const b of chart.querySelectorAll('[data-zoom]'))b.onclick=()=>{zoom=Math.max(1,Math.min(6,zoom*Number(b.dataset.zoom)));if(zoom===1){tx=0;ty=0;}transform();};
  const show=(e,x,y)=>{
    const item=e.target.closest('[data-map-label]');if(!item){tip.hide();return;}
    const [name,...reading]=item.dataset.mapLabel.split(' · ');
    tip.show(name,[[chart.querySelector('[data-map-title]').textContent,reading.join(' · '),item.querySelector('path').getAttribute('fill')]],{clientX:x,clientY:y},item);
  };
  svg.addEventListener('pointermove',e=>{if(drag){const scale=720/svg.getBoundingClientRect().width;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;tx=drag.tx+dx*scale;ty=drag.ty+dy*scale;transform();tip.hide();}else show(e,e.clientX,e.clientY);});
  svg.addEventListener('pointerdown',e=>{moved=false;if(zoom>1)drag={x:e.clientX,y:e.clientY,tx,ty};});
  document.addEventListener('pointerup',()=>{drag=null;},{once:false,signal:root.globalSignals?.signal});
  svg.addEventListener('click',e=>{if(moved){e.preventDefault();moved=false;}});
  svg.addEventListener('focusin',e=>{const r=e.target.getBoundingClientRect();show(e,r.left+r.width/2,r.top);});
  for(const ev of ['pointerleave','focusout'])svg.addEventListener(ev,tip.hide);
  function setMenu(open){menu.hidden=!open;menuButton.setAttribute('aria-expanded',String(open));}
  menuButton.onclick=()=>setMenu(menu.hidden);
  document.addEventListener('click',e=>{if(!chart.querySelector('.chart-actions').contains(e.target))setMenu(false);},{signal:root.globalSignals?.signal});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){setMenu(false);tip.hide();}},{signal:root.globalSignals?.signal});
  function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),15000);}
  for(const b of menu.querySelectorAll('button'))b.onclick=async()=>{
    setMenu(false);const n=Number(b.dataset.export);
    if(n===0){if(document.fullscreenElement)await document.exitFullscreen();else await chart.requestFullscreen();return;}
    if(n===1){chart.classList.add('print-chart');window.print();chart.classList.remove('print-chart');return;}
    const copy=svg.cloneNode(true);copy.setAttribute('width','1100');copy.setAttribute('height','462');copy.querySelectorAll('path').forEach(p=>{p.setAttribute('stroke','#bbb');p.setAttribute('stroke-width','.45');});
    const blob=new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml;charset=utf-8'});if(n===4){download(blob,'world-bonds-map.svg');return;}
    const image=new Image(),url=URL.createObjectURL(blob);image.onload=()=>{const canvas=document.createElement('canvas');canvas.width=1100;canvas.height=462;const g=canvas.getContext('2d');g.fillStyle='white';g.fillRect(0,0,1100,462);g.drawImage(image,0,0);URL.revokeObjectURL(url);canvas.toBlob(out=>{if(out)download(out,'world-bonds-map.'+(n===2?'png':'jpeg'));},n===2?'image/png':'image/jpeg');};image.onerror=()=>URL.revokeObjectURL(url);image.src=url;
  };
}
function overview(ctx,markets){
  const list=markets.filter(m=>m.name!=='Euro area'),us=markets.find(m=>m.name==='United States'),bund=markets.find(m=>m.name==='Germany');
  const snapshot=ctx.bondMarkets;
  const quotes=snapshot?.markets || {};
  const referenceCell=(text,value,url,title)=>value==null?empty():cell('<a href="'+escape(url)+'" title="'+escape(title)+'">'+escape(text)+'</a>',value);
  const legend={title:'Spread vs Germany',bands:[['up to 150','#dcfadd'],['up to 300','#fff9bd'],['more','#ffdddd']]};
  const map=mapView(ctx,markets,'10 Years Government Bond Yield',m=>{
    const quote=quotes[m.key];
    const spread=quote?quote.spreads[0]:aligned(m,bund)?.value;
    const yield10=quote?quote.ten:m.ten?.yields[10];
    return {label:numeric(yield10)?pct(yield10)+(numeric(spread)?' · '+bp(spread)+' vs Germany':''):'No 10-year yield',color:band(spread),url:m.countryUrl};
  },legend,maxDate([snapshot?.asOf?.slice(0,10),...list.map(m=>m.ten?.date)]));
  const records=list.map(m=>{
    const quote=quotes[m.key];
    if(quote){
      const title='World Government Bonds · '+snapshot.asOf+(snapshot.cached?' · cached':'');
      const marketCell=(text,value)=>referenceCell(text,value,m.countryUrl,title);
      const y=referenceCell(pct(quote.ten),quote.ten,m.countryUrl,title+(quote.estimated?' · estimated 10-year yield':''));
      if(quote.estimated)y.text+=' <sup title="Estimated from other maturities">*</sup>';
      return [countryCell(m.name,m.countryUrl),marketCell(quote.grade,quote.grade),y,
        marketCell(pct(quote.policy,2),quote.policy),...quote.spreads.map(v=>marketCell(bp(v),v))];
    }
    const p=m.policy.discontinued?null:m.policyLast;
    const keyRate=p?(p[1]+p[2])/2:null;
    const sameDay=p&&m.ten&&m.source.frequency!=='monthly'?m.policyRows.findLast(r=>r[0]<=m.ten.date):null;
    const d=sameDay?delta(m.ten.yields[10],(sameDay[1]+sameDay[2])/2):null;
    return [countryCell(m.name,m.countryUrl),ratingCell(m,'S&P'),quoteCell(m),p?cell('<span title="Policy target; ranges shown at midpoint for spread calculations">'+escape(target(p))+'</span>',keyRate):empty(),spreadCell(m,10,bund,10),spreadCell(m,10,us,10),d!=null?cell(bp(d),d):empty()];
  });
  return map+'<section class="after-chart">'+(snapshot?.asOf?'<p class="source-foot">'+link('https://www.worldgovernmentbonds.com/','World Government Bonds')+' · '+Object.keys(quotes).length+' markets · '+escape(snapshot.asOf.replace('T',' ').replace('Z',' UTC'))+(snapshot.cached?' · cached':'')+' · * estimated 10-year yield · '+link(new URL('/bond-market-coverage.csv',location.origin).href,'Country coverage (CSV)')+'</p>':'')+info('The map groups markets by their <b>10-year yield spread</b> in basis points. Select a country for its curve. <b>M</b> marks a monthly average. A dash indicates an unavailable observation.<br>Click a column heading to sort.')+table(['Country','S&P','Yield','Rate','Bund','T-Note','Bank Rate'],records,{groups:[['',1],['Rating',1],['10Y Bond',1],['Bank',1],['Spread vs',3]],order:2})+footnote('World Government Bonds spreads use the values published in its ranking. Additional markets use aligned provider observations.')+'</section>'+resources('Government bond yields','Government bond yields describe borrowing costs at different maturities. Select a country to inspect its curve, or open a yield or spread for observed history.');
}
function spreads(){
  return info('Each <b>10-year yield spread</b> is the row country’s yield minus the column country’s yield, in basis points.')+
    '<section class="spread-matrix" aria-label="10-year sovereign spread matrix"><div class="peer-toolbar"><button type="button" data-edit-peers>Choose comparison countries</button></div>'+
    '<div data-peer-table></div><small data-peer-notice role="status"></small></section>'+
    footnote('Daily spreads use common dates. A monthly benchmark is compared with another monthly average. Hover a spread for its period. A dash means there is no matched observation.')+
    resources('Factors influencing the spread','Credit quality, economic conditions, monetary policy and liquidity can all contribute to differences between two government bond yields.');
}

function mountSpreadMatrix(panel, markets){
  const rows = markets.filter(m => m.name !== 'Euro area');
  const byName = new Map(rows.map(m => [m.name, m]));
  const choices = [...new Set([...defaultBenchmarks, ...rows.filter(m => m.ten).map(m => m.name)])]
    .sort((a,b) => a.localeCompare(b))
    .map(name => ({key:name, label:name, reason:byName.get(name)?.ten ? '' : 'No 10-year yield available'}));

  mountPeerEditor(panel, {
    mode:'columns', markets:choices, recommended:defaultBenchmarks,
    render(host, names){
      const benchmarks = names.map(name => byName.get(name));
      const records = rows.map(m => [
        countryCell(m.name,m.countryUrl), quoteCell(m),
        ...benchmarks.map(benchmark => spreadCell(m,10,benchmark,10))
      ]);
      host.innerHTML = table(['Country','10Y Yield',...names], records, {
        groups:[['',2],['Spread vs',names.length]], order:1
      });
      const headings = host.querySelectorAll('[data-sort]');
      names.forEach((name,i) => prependCountryFlag(headings[i+2],name));
      wireSorting(host);
    }
  });
}
function inversions(markets){
  const list=markets.filter(m=>m.ten);const pairs=[[10,2],[5,2],[2,1]];
  const buckets=[[],[],[]];
  for(const m of list){const i=pairs.findIndex(([a,b])=>{const p=aligned(m,m,a,b);return p&&p.value<0;});if(i>=0)buckets[i].push(countryCell(m.name,m.countryUrl).text);}
  const categories=['Totally inverted','Partially inverted','Mildly inverted'];
  const summaryRows=buckets.map((countries,i)=>{
    const [long,short]=pairs[i];
    const members=countries.length
      ? '<ul>'+countries.map(country=>'<li>'+country+'</li>').join('')+'</ul>'
      : '<span class="inversion-empty">No matches</span>';
    return '<tr><th scope="row">'+categories[i]+'<small>'+long+'Y below '+short+'Y</small></th><td>'+members+'</td></tr>';
  }).join('');
  const top='<div class="bond-tablewrap inversion-summary"><table aria-label="Countries by yield curve inversion category">'+
    '<thead><tr><th scope="col">Inversion category</th><th scope="col">Countries</th></tr></thead><tbody>'+summaryRows+'</tbody></table></div>';
  return info('A yield curve is <b>inverted</b> when a longer maturity yields less than a shorter maturity. Each country appears in its strongest observed inversion category.')+top+resources('In-Depth Analysis of Domestic Spreads','The table compares the 10-year and 2-year, 5-year and 2-year, and 2-year and 1-year yields. A negative value is highlighted; a dash indicates insufficient observations.')+table(['Country','10Y vs 2Y Spread','5Y vs 2Y Spread','2Y vs 1Y Spread'],list.map(m=>[countryCell(m.name,m.countryUrl),...pairs.map(([a,b])=>spreadCell(m,a,m,b,true))]),{groups:[['',1],['Long vs Short Term',1],['Mid vs Short Term',1],['Short Term',1]],order:1});
}
function nextDecisionCell(policy,now){
  const calendar=policy.decisionCalendar;
  if(policy.discontinued)return cell('Historical series',null,'blank');
  const decision=nextDecision(policy,now);
  if(!decision)return cell('Date unavailable',null,'blank');
  const {day,days,timeLabel}=decision;
  const countdown=days===0?'Today':days===1?'1 day to go':days+' days to go';
  const title='Official decision calendar · schedule checked '+asDate(calendar.asOf);
  return cell('<a href="'+escape(decision.url)+'" title="'+escape(title)+'">'+escape(asDate(day))+'</a>'+ (timeLabel?' · '+escape(timeLabel):'')+' · '+countdown,day);
}
function policyPage(markets,now=new Date()){
  const records=markets.filter(m=>m.policyLast).map(m=>{
    const r=m.policyLast,ch=policyChange(m),signed=n=>n>0?'+'+n:String(n);
    const change=ch?(ch.lowerBp===ch.upperBp?signed(ch.lowerBp):signed(ch.lowerBp)+' / '+signed(ch.upperBp))+' bp':'—';
    return [countryCell(m.name,m.countryUrl),cell(m.policy.discontinued?'Historical · '+target(r):target(r)+(m.policy.stale?' <small class="warn">stale</small>':'')+(m.policy.available===false?' <small class="warn">cached</small>':''),(r[1]+r[2])/2),cell(escape(change),ch?.upperBp??null,ch?.upperBp>0?'pos':ch?.upperBp<0?'neg':''),cell(ch?escape(asDate(ch.date)):'—',ch?.date??null),nextDecisionCell(m.policy,now)];
  });
  return info('The <b>Central Bank Rate</b> is the monetary policy target set by the central bank. Last change is the date the rate moved in the published series. Next decision is the scheduled announcement date.')+table(['Country','Central Bank Rate','Variation','Last change','Next decision'],records)+footnote('Days to go uses the central bank’s calendar date when its time zone is available, and your local date otherwise. Timed decisions roll forward at the scheduled announcement. Select a decision date to open the central bank’s schedule. A bank can hold, raise or cut its rate at the meeting.')+resources('Implementation','Central banks set a policy target or target range. Different countries may use different instruments, and European monetary union members share a monetary authority.');
}
function ratingsPage(ctx,markets,agency){
  const legend={title:agency+' Ratings',bands:[['AAA','#159b87'],['AA–A','#d3f5cd'],['BBB','#fff4a7'],['BB–B','#ffb54d'],['CCC to D','#ef7777']]};
  const toolbar='<div class="agency-list"><span>Agencies:</span>'+agencies.map(a=>'<button aria-pressed="'+(agency===a)+'" data-agency="'+escape(a)+'">'+escape(a)+'</button>').join('')+'</div>';
  const chart=mapView(ctx,markets,agency+' – World Credit Ratings',m=>{const r=latestRating(m,agency);return {label:r?(r.grade==='NR'?'NR (withdrawn or unrated)':r.grade)+(r.outlook?' · '+r.outlook:'')+' · '+asDate(r.date):'Rating unavailable',color:ratingBand(r?.grade),url:m.ratingUrl};},legend,maxDate(markets.map(m=>latestRating(m,agency)?.date)));
  const has=markets.some(m=>m.ratings.length);
  const snapshot=ctx.credit.publicRatingSnapshot;
  const provenance=snapshot ? 'Dated observations compiled by '+link('https://en.wikipedia.org/wiki/Special:PermanentLink/'+encodeURIComponent(snapshot.revision),'Wikipedia contributors')+' and adapted under '+link('https://creativecommons.org/licenses/by-sa/4.0/','CC BY-SA 4.0')+'. Row dates can be older than the last download. '+escape(ctx.credit.ratingsCoverage)+' ' : '';
  return toolbar+chart+'<section class="after-chart">'+info((has?'':'<b>Ratings feed unavailable.</b> ' )+provenance+'A dash means no dated observation was supplied. <span class="pos">●</span> indicates a positive outlook and <span class="neg">●</span> a negative outlook.')+table(['Country',...agencies],markets.map(m=>[countryCell(m.name,m.ratingUrl),...agencies.map(a=>ratingCell(m,a))]))+footnote('Select a country for its agency rating history.')+'</section>'+resources('Credit ratings','Credit ratings are assessments of an issuer’s ability to meet its financial obligations. The agency and publication date are needed to interpret each rating.');
}
function cdsPage(ctx,markets){
  const legend={title:'5 Years Credit Default Swaps',bands:[['up to 100','#dcfadd'],['up to 300','#fff9bd'],['more','#ffdddd']]};
  const chart=mapView(ctx,markets,'Sovereign 5Y CDS',m=>{const q=m.quotes.at(-1);return {label:q?bp(q.bps):'Quote unavailable',color:!q?'#fff':q.bps<=100?'#cafa89':q.bps<=300?'#f4ea77':'#ef919a',url:m.cdsUrl};},legend,maxDate(markets.map(m=>m.quotes.at(-1)?.date)));
  const records=markets.map(m=>{
    const q=m.quotes.at(-1);
    function variation(days){
      if(!q)return empty();const d=dateBack(q.date,days),prev=m.quotes.findLast(r=>r.date<=d&&r.currency===q.currency&&r.clause===q.clause);if(!prev||!prev.bps)return empty();
      const v=(q.bps/prev.bps-1)*100;return cell(bondChangeCell(v,'cdsPercent'),v);
    }
    const probability=q?Math.min(100,q.bps/60):null;
    return [countryCell(m.name,m.countryUrl),ratingCell(m,'S&P'),q?cell(link(m.cdsUrl,q.bps.toFixed(2)),q.bps):empty(),variation(30),variation(182),numeric(probability)?cell(pct(probability,2),probability):empty(),q?cell(escape(asDate(q.date)),q.date):empty()];
  });
  return chart+'<section class="after-chart">'+(!markets.some(m=>m.quotes.length)?info('<b>Five-year CDS feed unavailable.</b> Quote history requires a display-licensed source. '+link('/connections/','Data connections')):'')+table(['Country','S&P','5Y CDS','Var 1m','Var 6m','PD (*)','Date'],records,{groups:[['',1],['Rating',1],['5 Years Credit Default Swaps',5]],order:2})+footnote('(*) Indicative annual default probability uses a 40% recovery assumption and spread divided by loss given default.')+'</section>'+resources('Credit default swaps','A credit default swap transfers credit exposure in exchange for a premium. Compare quotes only when their reference entity, currency, tenor and contract terms match.');
}
function policyMove(authority,previous,current){
  const lower=delta(current[1],previous[1]),upper=delta(current[2],previous[2]);
  const amount=n=>'<b class="'+(n>0?'pos':n<0?'neg':'')+'">'+(n>0?'+':'')+n+' bp</b>';
  const name=escape(authority),result=' to <b>'+escape(target(current))+'</b>.';
  if(lower===upper){
    return name+(lower>0?' increased':' decreased')+' its policy target by '+amount(lower)+result;
  }
  return name+' changed its policy target range (lower bound '+amount(lower)+', upper bound '+amount(upper)+')'+result;
}
function news(markets){
  const items=[],seen=new Set();
  for(const m of markets){
    for(let i=1;i<m.policyRows.length;i++){
      const r=m.policyRows[i],p=m.policyRows[i-1];
      if(r[1]===p[1]&&r[2]===p[2])continue;
      const authority=m.policy.authority||m.name,id=authority+'|'+r.join('|');
      if(seen.has(id))continue;seen.add(id);
      items.push([r[0],policyMove(authority,p,r)]);
    }
  }
  const latest=maxDate(markets.map(m=>m.policyLast?.[0])),since=latest?dateBack(latest,30):'';
  const list=items.filter(([d])=>d>=since).sort((a,b)=>b[0].localeCompare(a[0]));
  const renderItems=entries=>'<ul class="event-list">'+entries.map(([d,text])=>'<li><time>'+escape(asDate(d))+'</time> · '+text+'</li>').join('')+'</ul>';
  const ratingItems=[];for(const m of markets)for(const r of m.ratings)if(r.action)ratingItems.push([r.date,link(m.ratingUrl,m.name)+' · '+escape(r.agency+' '+r.action+' · '+r.grade)]);
  const referenceDate=maxDate(ratingItems.map(x=>x[0]));const recent=referenceDate?ratingItems.filter(x=>x[0]>=dateBack(referenceDate,30)).sort((a,b)=>b[0].localeCompare(a[0])):[];
  return '<section class="panel news-panel" aria-label="Public headlines"></section><h2>Central bank rate changes</h2><p>Thirty days through the latest policy observation.</p>'+(list.length?renderItems(list):info('No policy-rate changes in the latest observation window.'))+'<div class="cross-link">'+link('/central-bank-rates/','World Central Bank Rates')+'</div><h2>Credit rating actions</h2>'+(recent.length?renderItems(recent):info('No dated rating actions are available.'))+'<div class="cross-link">'+link('/world-credit-ratings/','World Countries Credit Ratings')+'</div>';
}
export function renderGlobal(ctx,route=''){
  if(!Object.hasOwn(routes,route))return false;
  const markets=readMarkets(ctx);let agency='S&P';
  function draw(){
    ctx.app.globalSignals?.abort();ctx.app.globalSignals=new AbortController();
    let body;
    switch(route){
      case 'spread-historical-data':body=spreads();break;
      case 'inverted-yield-curves':body=inversions(markets);break;
      case 'central-bank-rates':body=policyPage(markets);break;
      case 'latest-news':body=news(markets);break;
      case 'world-credit-ratings':body=ratingsPage(ctx,markets,agency);break;
      case 'sovereign-cds':body=cdsPage(ctx,markets);break;
      default:body=overview(ctx,markets);
    }
    document.title=routes[route]+' | World Rates';
    ctx.app.innerHTML='<h1>'+escape(routes[route])+'</h1>'+body;
    if (route === 'latest-news') mountHeadlines(ctx.app.querySelector('.news-panel'), ctx.newsSnapshot);
    wireSorting(ctx.app);bindMap(ctx.app);
    if (route === 'spread-historical-data') mountSpreadMatrix(ctx.app.querySelector('.spread-matrix'), markets);
    for(const button of ctx.app.querySelectorAll('[data-agency]'))button.onclick=()=>{agency=button.dataset.agency;draw();ctx.app.querySelector('[data-agency][aria-pressed=true]')?.focus();};
  }
  draw();
  if(route==='central-bank-rates'){
    const clockState=()=>{
      const now=new Date();
      return markets.filter(m=>m.policyLast).map(m=>{
        const next=nextDecision(m.policy,now);
        return next ? next.day+'/'+next.days : '';
      }).join('|');
    };
    let displayed=clockState();
    watchDecisionClock(ctx.app,()=>{const state=clockState();if(state!==displayed){displayed=state;draw();}});
  }
  return true;
}
