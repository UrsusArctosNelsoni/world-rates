import {mountMonitorCoverage} from './monitor-coverage.js';
import {olderObservation} from './economic-period.js';
import {countryFilter} from './country-picker.js';
import {bindAxis} from './chart-tooltip.js';
import {bondChangeCell} from './bond-change.js';
import {agencies, ratingScale, latestRatings, ratingHeaders, ratingRows, ratingCell, actionCell} from './sovereign-ratings.js';
const MS_DAY=86400000;

function safe(value) {
  return String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function a(url,text) {return '<a href="'+safe(url)+'">'+safe(text)+'</a>';}
function table(labels,records) {
  return '<div class="sec-scroll"><table class="sec-table"><thead><tr>'+labels.map(s=>'<th>'+safe(s)+'</th>').join('')+
    '</tr></thead><tbody>'+records.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function hero(k,name,label,value='') {
  return '<div class="sec-hero"><small>'+safe(label)+'</small><b>'+safe(name.toUpperCase())+'</b>'+ (value?'<strong>'+safe(value)+'</strong>':'')+'</div>';
}
function heading(ctx,title,body) {
  document.title=title+' | World Government Bonds';
  ctx.app.innerHTML='<div class="secondary"><h1>'+safe(title)+'</h1>'+body+'</div>';
}
function panels(items) {
  return '<div class="sec-links">'+items.map(([url,title,caption])=>'<a href="'+safe(url)+'"><b>'+safe(title)+'</b><small>'+safe(caption||'')+'</small></a>').join('')+'</div>';
}
function help(title,body) {
  return '<details class="sec-help"><summary>'+safe(title)+'</summary><p>'+safe(body)+'</p></details>';
}
function note(text) {return '<p class="sec-note">'+safe(text)+'</p>';}
function marketLinks(k,name) {return ['/country/'+k+'/',name+' Government Bonds','Yield curve'];}
function validLink(url) {try{return ['https:','http:'].includes(new URL(url).protocol);}catch{return false;}}
function sourceCitation(row) {
  return row ? '<p class="sec-note">Source · '+(validLink(row.url)?a(row.url,row.source):safe(row.source))+' · '+safe(row.date)+'</p>' : '';
}
function years(slug) {
  const m=/^(\d+(?:\.\d+)?)-(years?|months?)$/.exec(slug || '');
  return m?+m[1]/(m[2].startsWith('month')?12:1):NaN;
}
function tenorTitle(slug) {
  return slug.replace('-',' ').replace(/\b(years?|months?)\b/,s=>s[0].toUpperCase()+s.slice(1));
}
function seriesValue(row,t) {
  const key=Object.keys(row.yields||{}).find(k=>Math.abs(+k-t)<0.001);
  return key===undefined?null:row.yields[key];
}
function pointChart(points,unit,options={}) {
  if (!points.length) return '<p class="sec-empty">No observations available for this selection.</p>';
  const W=780,H=245,pad=42;
  const values=points.map(r=>r[1]),min=Math.min(...values),max=Math.max(...values);
  const start=Date.parse(points[0][0]),finish=Date.parse(points.at(-1)[0]);
  const y=v=>H-pad-((v-min)/(max-min||1))*(H-2*pad);
  const coords=points.map(([date,v,label])=>({date,v,label,x:pad+(Date.parse(date)-start)*(W-pad*2)/(finish-start||1),y:y(v)}));
  const ticks=[min,(min+max)/2,max];
  const line=coords.map((p,i)=>i===0?'M'+p.x+' '+p.y:(options.step?'H'+p.x+'V'+p.y:'L'+p.x+' '+p.y)).join(' ');
  return '<svg viewBox="0 0 '+W+' '+H+'" class="sec-chart" aria-label="'+safe(options.title||'Historical observations')+'">'+ticks.map(v=>'<line x1="'+pad+'" x2="'+(W-pad)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="2" y="'+(y(v)-2)+'">'+safe(options.axisLabel?options.axisLabel(v):v.toFixed(1))+'</text>').join('')+'<path d="'+line+'" fill="none" stroke="#3d86b9" stroke-width="2"/>'+coords.map(p=>'<circle data-period="'+safe(p.date)+'" data-value="'+safe((p.label??Number(p.v.toFixed(3)))+' '+unit)+'" cx="'+p.x+'" cy="'+p.y+'" r="4"><title>'+safe(p.date+' · '+(p.label??p.v)+' '+unit)+'</title></circle>').join('')+'<text x="'+pad+'" y="235">'+points[0][0]+'</text><text text-anchor="end" x="'+(W-pad)+'" y="235">'+points.at(-1)[0]+'</text></svg>';
}

function bindPointChart(host){
  const graph=host.querySelector('.sec-chart');if(!graph)return;
  const label=graph.getAttribute('aria-label'),color=getComputedStyle(graph.querySelector('path')).stroke;
  const points=Array.from(graph.querySelectorAll('circle'),dot=>{
    dot.querySelector('title')?.remove();
    return {title:dot.dataset.period,x:dot.cx.baseVal.value,y:dot.cy.baseVal.value,rows:[[label,dot.dataset.value,color]]};
  });
  bindAxis(graph,points);
}

function ratingPage(ctx,k,name) {
  const entries=ctx.credit.ratings[name]||[], latest=latestRatings(entries);
  let agency=agencies.find(a=>latest.has(a))||agencies[0];
  heading(ctx,name+' Credit Rating',hero(k,name,'Credit ratings · summary')+
    table(ratingHeaders,ratingRows(entries))+
    (entries.length?'':note('No dated rating observation is available for this country.'))+
    help('What is a credit rating?','A sovereign credit rating is an agency’s opinion of the government’s credit risk. An outlook indicates the possible direction of a future rating change.')+
    '<h2>'+safe(name)+': Long-term Rating Scales Comparison</h2>'+
    table(['Grade','S&P','Moody’s','Fitch','DBRS'],[
      ['Investment grade','AAA to BBB−','Aaa to Baa3','AAA to BBB−','AAA to BBB (low)'],
      ['Speculative grade','BB+ and below','Ba1 and below','BB+ and below','BB (high) and below']])+
    '<h2>'+safe(name)+' Credit Ratings historical data</h2><div class="sec-tabs" id="rating-agencies"></div><div id="grade-chart"></div><div id="grade-rows"></div>'+
    panels([marketLinks(k,name),['/world-credit-ratings/','World Credit Ratings']]));
  function show() {
    const scale=ratingScale(agency);
    const selected=entries.filter(r=>r.agency===agency);
    const points=selected.map(r=>[r.date,scale.length-scale.indexOf(r.grade),r.grade]).filter(p=>p[1]<=scale.length);
    ctx.app.querySelector('#grade-chart').innerHTML=pointChart(points,'',{step:true,title:agency+' ratings',axisLabel:v=>scale[scale.length-Math.round(v)]||''});
    bindPointChart(ctx.app.querySelector('#grade-chart'));
    ctx.app.querySelector('#grade-rows').innerHTML=table(['Date','Rating','Outlook','Action','Source'],selected.slice().reverse().map(r=>[safe(r.date),ratingCell(r),safe(r.outlook||'—'),actionCell(r.action),validLink(r.url)?a(r.url,r.source):safe(r.source)]));
    for(const b of ctx.app.querySelectorAll('#rating-agencies button'))b.setAttribute('aria-pressed',String(b.textContent===agency));
  }
  for(const label of agencies){const btn=document.createElement('button');btn.textContent=label;btn.onclick=()=>{agency=label;show();};ctx.app.querySelector('#rating-agencies').append(btn);}show();
}
function cdsPage(ctx,k,name) {
  const records=ctx.credit.cds[name]||[],last=records.at(-1);
  const obs=records.map(r=>[r.date,r.bps]);
  const prefix=name+' 5 Years CDS';
  const sections=['Interactive Chart','Latest variations','Yearly Range'];
  heading(ctx,prefix+' - Historical Data',hero(k,name,'Sovereign credit default swap · 5 years',last?last.bps.toFixed(2)+' bp':'—')+
    sourceCitation(last)+(last?'':note('Five-year sovereign CDS quotations require a licensed spread history.'))+
    '<h2>Table of contents</h2><ul>'+sections.map((s,i)=>'<li>'+a('#cds-'+i,prefix+' - '+s)+'</li>').join('')+'</ul>'+
    '<h2 id="cds-0">'+safe(prefix)+' - Interactive Chart</h2><div class="sec-tabs" id="cds-range"></div><div id="cds-chart"></div>'+
    '<h2 id="cds-1">'+safe(prefix)+' - Latest variations</h2>'+table(['Period','Change','Min','Max'],[['1 Week',7],['1 Month',30],['6 Months',180],['1 Year',365]].map(([label,days])=>{
      if (!last)return [label,'—','—','—'];const lim=Date.parse(last.date)-days*MS_DAY;
      const period=records.filter(r=>Date.parse(r.date)>=lim), prior=records.filter(r=>Date.parse(r.date)<=lim).at(-1);
      return [label,bondChangeCell(prior?last.bps-prior.bps:undefined),Math.min(...period.map(r=>r.bps)).toFixed(2),Math.max(...period.map(r=>r.bps)).toFixed(2)];
    }))+'<h2 id="cds-2">'+safe(prefix)+' - Yearly Range</h2>'+
    table(['Year','Last CDS','Min','Max'],Array.from(new Set(records.map(r=>r.date.slice(0,4)))).reverse().map(year=>{
      const vs=records.filter(r=>r.date.startsWith(year)).map(r=>r.bps);return [year,vs.at(-1).toFixed(2),Math.min(...vs).toFixed(2),Math.max(...vs).toFixed(2)];
    }))+help('What does the recovery assumption explain?','The reference assumes 40% recovery when displaying an implied default probability. The complete probability model and horizon have not been verified.')+panels([marketLinks(k,name),['/sovereign-cds/','World Sovereign CDS']]));
  const chart=ctx.app.querySelector('#cds-chart');
  const range=ctx.app.querySelector('#cds-range');
  for(const [label,days] of [['1M',30],['3M',90],['6M',180],['1Y',365],['All',Infinity]]){
    const btn=document.createElement('button');btn.textContent=label;btn.disabled=!last;
    btn.onclick=()=>{for(const b of range.children)b.setAttribute('aria-pressed',String(b===btn));chart.innerHTML=pointChart(obs.filter(([d])=>Date.parse(d)>=Date.parse(last.date)-days*MS_DAY),'bp',{title:'5-year CDS'});bindPointChart(chart);};
    range.append(btn);
  }
  chart.innerHTML=pointChart(obs,'bp',{title:'5-year CDS'});bindPointChart(chart);range.lastChild.setAttribute('aria-pressed','true');
}

// An independently specified trend calculation. Anchor at the latest observation
// and limit extrapolation to four quarter ends; never label targets as quotes.
function forecast(rows,t,frequency) {
  const clean=rows.map(r=>[r.date,seriesValue(r,t)]).filter(p=>Number.isFinite(p[1]));
  const last=clean.at(-1);if(!last)return {clean,targets:[]};
  const recent=clean.filter(([day])=>Date.parse(last[0])-Date.parse(day)<=365*MS_DAY);
  if(recent.length<(frequency==='monthly'?9:60))return {clean,targets:[]};
  const x=recent.map(r=>(Date.parse(r[0])-Date.parse(last[0]))/MS_DAY);
  const mean=x.reduce((a,b)=>a+b,0)/x.length,avg=recent.reduce((a,p)=>a+p[1],0)/recent.length;
  const variance=x.reduce((sum,v)=>sum+(v-mean)**2,0);if(!variance)return {clean,targets:[]};
  const slope=recent.reduce((s,p,i)=>s+(x[i]-mean)*(p[1]-avg),0)/variance;
  const day=new Date(last[0]);let month=(Math.floor(day.getUTCMonth()/3)+1)*3;
  if(Date.UTC(day.getUTCFullYear(),month,0)<=Date.parse(last[0]))month+=3;
  return {clean,targets:Array.from({length:4},(_,i)=>{const ts=Date.UTC(day.getUTCFullYear(),month+i*3,0);return [new Date(ts).toISOString().slice(0,10),last[1]+slope*((ts-Date.parse(last[0]))/MS_DAY)];})};
}
function forecastPage(ctx,k,name,slug) {
  const t=years(slug),entry=ctx.yields[name]||{},result=forecast(entry.rows||[],t,entry.frequency),last=result.clean.at(-1);
  const title=name+' '+tenorTitle(slug)+' Bond';
  heading(ctx,title+' - Forecast',hero(k,name,'Government bond · forecast',tenorTitle(slug))+
    note('Independent trend projection. Targets are model estimates, not observed yields or the reference publisher’s forecasts.')+
    '<h2>Detailed Forecast</h2>'+table(['Tenor','Last observation',...result.targets.map(p=>p[0])],[[safe(tenorTitle(slug)),last?last[1].toFixed(3)+'%':'—',...result.targets.map(p=>p[1].toFixed(3)+'%')],['Change vs last',last?safe(last[0]):'—',...result.targets.map(p=>bondChangeCell((p[1]-last[1])*100))]])+
    (result.targets.length?pointChart([last,...result.targets],'% · projected path',{title:'Independent forecast path'}):note('Insufficient dated observations for the trend calculation.'))+
    help('How is this projection calculated?','Fit a least-squares yield trend against elapsed calendar days over the latest year, anchor the trend at the latest observed yield, and extrapolate to the next four quarter ends. At least 60 daily or nine monthly observations are required. The model has no calibrated confidence interval.')+
    sourceCitation(last&&{date:last[0],url:entry.url,source:entry.source})+panels([['/bond-historical-data/'+k+'/'+slug+'/',title,'Historical Data'],marketLinks(k,name)]));
  bindPointChart(ctx.app);
}

const glossary = {
  '10-year-treasury-yield':['10 Year Treasury Yield','The US Treasury 10-year constant-maturity rate is estimated from the Treasury yield curve. It measures an annualized nominal yield for a ten-year maturity.','/bond-historical-data/united-states/10-years/','US 10-year yield history'],
  'government-bonds-definition':['Government Bonds Definition','A sovereign bond is a debt security issued by a government. Its price depends on the currency, maturity, promised cash flows and risks investors assign to repayment.','/country-detail/','Explore government bond markets'],
  'bonds-definition':['Bonds Definition','A bond promises payments under agreed terms. Its yield relates its price today to its future cash flows. For a fixed set of payments, a higher discount rate produces a lower price.','/spread-historical-data/','Compare benchmark yields']
};
function directory(ctx,type) {
  const title={'country-detail':'Government Bonds by Country','credit-rating':'Credit Ratings by Country','cds-historical-data':'Sovereign CDS Historical Data','bond-forecast':'Government Bond Yield Forecasts'}[type];
  const items=Object.entries(ctx.names).sort((a,b)=>a[1].localeCompare(b[1]));
  heading(ctx,title,'<label>Country <input type="search" id="country-filter"></label><ul class="sec-directory">'+items.map(([k,name])=>{
    const url=type==='country-detail'?'/country/'+k+'/':type==='cds-historical-data'?'/cds-historical-data/'+k+'/5-years/':type==='credit-rating'?'/credit-rating/'+k+'/':'/bond-forecast/'+k+'/10-years/';
    return '<li>'+a(url,name)+'</li>';}).join('')+'</ul>');
  const entries=Array.from(ctx.app.querySelectorAll('.sec-directory li'));
  countryFilter(ctx.app.querySelector('#country-filter'),()=>items.map(([,name])=>name),matches=>{
    entries.forEach((li,i)=>{li.hidden=!matches(items[i][1]);});
  });

}
export function renderSecondary(ctx,path) {
  const [route,k,tenor]=path.split('/').filter(Boolean),name=ctx.names[k];
  if(route==='credit-rating'&&name)ratingPage(ctx,k,name);
  else if(route==='cds-historical-data'&&name&&tenor==='5-years')cdsPage(ctx,k,name);
  else if(route==='bond-forecast'&&name&&Number.isFinite(years(tenor)))forecastPage(ctx,k,name,tenor);
  else if(['country-detail','credit-rating','bond-forecast','cds-historical-data'].includes(route)&&!k)directory(ctx,route);
  else if(route==='glossary'||route==='author'&&k==='admin')heading(ctx,route==='author'?'Author archive: Admin':'Glossary',Object.entries(glossary).map(([url,[title,body]])=>'<h2>'+a('/'+url+'/',title)+'</h2><p>'+safe(body)+'</p>').join(''));
  else if(glossary[route]){const [title,body,url,text]=glossary[route];heading(ctx,title,'<p>'+safe(body)+'</p>'+panels([[url,text],['/glossary/','Glossary']]));}
  else if(route==='terms-privacy-policy'||route==='app-privacy-policy')heading(ctx,'Preview privacy and data sources','<p>This preview displays public market observations and, when supplied, authorized credit datasets. No account or trading functionality is built into the portal. Access to a protected deployment is managed by Vercel.</p>'+panels([['/connections/','Data connections'],['/','Market overview']]));
  else if(route==='connections')connections(ctx);
  else return false;
  return true;
}
function connectionHealth(available, day, windowDays, checkedAt, discontinued=false) {
  if(available===false)return ['Down',day?'Refresh failed. Cached observations are shown.':'Refresh failed. Check the source or connection.'];
  if(!day)return ['Down','No validated observations are available.'];
  if(available!==true||!Number.isFinite(Date.parse(checkedAt)))return ['Down','No verified refresh time.'];
  if(Date.now()-Date.parse(checkedAt)>4*MS_DAY)return ['Stale','Last successful refresh was over four days ago. Check the preview rebuild.'];
  const age=Math.floor(Date.now()/MS_DAY)-Math.floor(Date.parse(day)/MS_DAY);
  if(!Number.isFinite(age)||age<0)return ['Down','Observation date could not be verified.'];
  if(discontinued)return ['Historical','Publisher discontinued this series. The latest refresh confirmed the final observation.'];
  if(windowDays&&age>windowDays)return ['Stale','Latest observation exceeds the '+windowDays+'-day freshness window.'];
  return ['OK','Refresh succeeded.'];
}
function connections(ctx) {
  const checked=ctx.credit.checkedAt;
  const entries=obj=>Object.entries(obj).sort(([a],[b])=>a.localeCompare(b));
  const counts={};
  const status=([label,reason])=>{
    counts[label]=(counts[label]||0)+1;
    return ['<strong data-connection-status="'+safe(label)+'">'+safe(label)+'</strong>',safe(reason)];
  };
  const currentTargetSources={'South Korea':'https://www.bok.or.kr/eng/main/main.do',
    'Hungary':'https://www.mnb.hu/en',
    'Saudi Arabia':'https://www.sama.gov.sa/en-US/MonetaryPolicy/MonetaryPolicyTools/Pages/RepoRate.aspx',
    'Serbia':'https://www.nbs.rs/en/ciljevi-i-funkcije/monetarna-politika/kamatne-stope/index.html'};
  const markets=(data,isPolicy)=>{
    const rows=entries(data).map(([name,s])=>{
      const last=s.rows?.at(-1);
      const day=isPolicy?last?.[0]:last?.date;
      const days=isPolicy?14:s.freshnessDays||(s.frequency==='monthly'?62:7);
      const targetSource=isPolicy&&currentTargetSources[name];
      const verifiedAge=Date.now()-Date.parse(s.currentTargetVerifiedAt);
      const targetVerified=targetSource&&s.currentTargetSource===targetSource&&verifiedAge>=0&&verifiedAge<=4*MS_DAY;
      const health=connectionHealth(s.available,day,targetVerified?0:days,s.fetched,s.discontinued);
      if(targetVerified&&health[0]==='OK')health[1]='The central bank confirmed the current target on '+s.currentTargetVerifiedAt.slice(0,10)+'. The table shows the latest dated observation.';
      if(s.notice&&s.available)health[1]+=' '+s.notice;
      const source=[s.source,isPolicy&&s.nationalSource!==s.source?s.nationalSource:null].filter(Boolean).join(' · ');
      const extra=isPolicy?[]:[safe(s.frequency||'daily'),String(new Set((s.rows||[]).flatMap(r=>Object.keys(r.yields||{}))).size)];
      return [safe(name),...status(health),(validLink(s.url)?a(s.url,source):safe(source))+(targetVerified?' · '+a(s.currentTargetSource,'Current target') : ''),safe(day||'—'),...extra];
    });
    if(!rows.length)rows.push(['Snapshot',...status(['Down','No market rows loaded. Check the build and snapshot file.']),'—','—',...(isPolicy?[]:['—','—'])]);
    return table(['Market','Status','Details','Provider','Latest observation',...(isPolicy?[]:['Frequency','Tenors'])],rows);
  };
  const yields=markets(ctx.yields,false),policy=markets(ctx.rates,true);
  const checks=entries(ctx.credit.policyChecks||{}).map(([name,ok])=>[safe(name),...status(connectionHealth(ok,checked?.slice(0,10),0,checked).map((v,i)=>!ok&&i===1?'Provider check failed. Market rows may use another provider or cached data.':v))]);
  if(!checks.length)checks.push(['Policy checks',...status(['Down','Provider check results could not be loaded.'])]);
  const credit=['ratings','cds'].map(kind=>{
    const state=ctx.credit.status?.[kind],rows=Object.values(ctx.credit[kind]||{}).flat();
    const day=rows.reduce((d,r)=>r.date>d?r.date:d,'');
    let health;
    if(state==='unconfigured')health=['Setup needed','Connect a licensed '+(kind==='cds'?'CDS':'ratings')+' feed.'];
    else if(!state)health=['Down','Credit feed status could not be loaded.'];
    else health=connectionHealth(state==='available',day,kind==='cds'?7:0,checked);
    if(state==='empty')health=['Down','Provider returned no validated observations.'];
    if(kind==='ratings'&&ctx.credit.ratingsCoverage)health[1]+=' '+ctx.credit.ratingsCoverage;
    return [kind==='cds'?'Sovereign CDS':'Credit ratings',...status(health),safe(day||'—')];
  });
  const economic=entries(ctx.economy?.feeds||{}).map(([feed,record])=>{
    const archived=record.status==='archived';
    const health=archived ? ['Stale',record.detail||'Dated reference edition.'] :
      connectionHealth(record.status==='ok',record.checkedAt?.slice(0,10),0,record.checkedAt);
    if(!archived && record.detail)health[1]=record.detail;
    if(archived&&feed==='IMF Fiscal Monitor structural tables'&&/October 2026/i.test(record.detail||''))health[1]+=' October 2026 is a special edition focused on taxation and growth; maintain the April structural-table vintage until a comparable appendix is published.';
    const periods=Object.entries(record.observationPeriods||{});
    if(periods.length && !archived && feed!=='IMF Fiscal Monitor structural tables'){
      const year=new Date().getUTCFullYear();
      const recent=periods.filter(([period])=>Number(period.slice(0,4))>=year).reduce((n,[,count])=>n+count,0);
      const total=periods.reduce((n,[,count])=>n+count,0);
      const now=Date.now();
      const allOlder=periods.every(([p])=>{
        const quarterly=p.includes('-Q');
        const end=Date.UTC(Number(p.slice(0,4)),quarterly?3*Number(p.at(-1)):12,0);
        return olderObservation(end,quarterly,now);
      });
      if(health[0]==='OK' && allOlder){
        health[0]='Stale';
        health[1]='Every reported observation is older than the '+(record.latestQuarter?'applicable quarterly or annual':'annual')+' freshness window.';
      }
      health[1]+=' '+recent+' of '+total+' country series have a '+year+' observation.';
      if(feed.includes('Japan')&&feed.toLowerCase().includes('government operations'))health[1]+=' Japan Cabinet Office reports the remaining quarterly operations within 12 months of the reference period; the standard freshness warning may precede that release deadline.';
    }
    return [safe(record.label||feed),...status(health),String(record.countries||0),safe(record.latestYear || '—'),safe(record.latestQuarter || '—')];
  });
  if(!economic.length)economic.push(['Economic Environment',...status(['Down','Economic source checks could not be loaded.']),'—','—','—']);
  const fx=Object.entries({spot:'Peso spot',dollar:'Broad U.S. dollar',mx_bill:'28-day CETES',us_bill:'U.S. one-month Treasury yield'}).map(([key,label])=>{
    const feed=ctx.mexicoFx?.series?.[key],day=feed?.rows?.at(-1)?.[0];
    const health=connectionHealth(['ok','stale'].includes(feed?.status),day,14,feed?.checkedAt || ctx.mexicoFx?.checkedAt);
    return [label,...status(health),validLink(feed?.url)?a(feed.url,feed.source):'—',safe(day||'—')];
  });
  const fxCurrencies=entries(ctx.fxIndex?.currencies||{}).filter(([code])=>!['USD','MXN'].includes(code)).map(([code,feed])=>{
    let health;
    if(feed.status==='setup-needed')health=['Setup needed','No published series is connected for this currency.'];
    else if(feed.status==='down')health=['Down',feed.latestDate?'Refresh failed. Dated observations retained.':'Refresh failed. No validated observations.'];
    else if(feed.status==='stale')health=['Stale','Latest available exchange-rate observations are outside the freshness window.'];
    else health=connectionHealth(feed.status==='ok',feed.latestDate,feed.freshnessDays || 14,feed.checkedAt || ctx.fxIndex.checkedAt);
    return [safe(code),...status(health),validLink(feed.url)?a(feed.url,feed.source):safe(feed.source||'—'),safe(feed.latestDate||'—'),safe(feed.frequency||'—')];
  });
  if(!fxCurrencies.length)fxCurrencies.push(['FX currency directory',...status(['Down','The currency snapshot could not be loaded.']),'—','—','—']);
  const news=entries(ctx.newsSnapshot?.sources||{}).map(([name,feed])=>{
    const day=feed.items?.[0]?.published?.slice(0,10);
    const health=connectionHealth(feed.status==='ok',feed.lastSuccess?.slice(0,10),0,feed.lastSuccess);
    if(feed.status!=='ok')health[1]=day?'Refresh failed. Showing saved headlines.':'No headlines available from the latest refresh.';
    return [safe(name),...status(health),a(feed.url,'Publisher feed'),safe(day||'—')];
  });
  if(!news.length)news.push(['Public news feeds',...status(['Down','News snapshot could not be loaded.']),'—','—']);
  const total=Object.values(counts).reduce((sum,n)=>sum+n,0);
  const needsAttention=label=>['Stale','Setup needed','Down'].includes(label);
  const filters=[['All',total],['Needs attention',Object.entries(counts).reduce((sum,[label,n])=>sum+(needsAttention(label)?n:0),0)],
    ...['OK',...(counts.Historical?['Historical']:[]),'Stale','Setup needed','Down'].map(label=>[label,counts[label]||0])];
  const summary='<div class="connection-filters" role="group" aria-label="Filter connections by status">'+filters.map(([label,n])=>
    '<button type="button" data-filter="'+label+'" '+(label!=='All'&&label!=='Needs attention'?'data-connection-status="'+label+'" ':'')+
    'aria-pressed="'+(label==='All')+'">'+label+' ('+n+')</button>').join('')+'</div>';
  const checkedText=checked?checked.replace('T',' ').slice(0,19)+' UTC':'Unavailable';
  heading(ctx,'Data connections',summary+'<p id="connection-empty" hidden role="status"></p><p>Last build check: '+safe(checkedText)+'. Status reflects that refresh. Observation dates show how current the published values are.</p>'+
    '<p>Daily yields and CDS use a 7-day freshness window. Australia’s RBA F2 daily yields are released on Fridays through the preceding Wednesday and use 9 days. Swiss daily spot yields are published in monthly batches and use 40 days, monthly yields 62 days, and policy observations 14 days. Ratings actions can be infrequent, so ratings use refresh time. Successful checks become stale after four days.</p>'+
    '<section id="monitor-coverage"></section>'+
    '<h2>Economic Environment</h2>'+table(['Connection','Status','Details','Economies with data','Latest year across economies','Latest quarter across economies'],economic)+
    '<h2>FX benchmarks and Mexico market feeds</h2>'+table(['Connection','Status','Details','Provider','Latest observation'],fx)+
    '<h2>Currency exchange rates</h2>'+table(['Currency','Status','Details','Provider','Latest observation','Frequency'],fxCurrencies)+
    '<h2>Government bond yields</h2>'+yields+'<h2>Central bank policy rates</h2>'+policy+
    '<h2>Policy provider checks</h2>'+table(['Connection','Status','Details'],checks)+
    '<h2>Ratings and sovereign CDS</h2>'+table(['Feed','Status','Details','Latest observation'],credit)+
    '<h2>Public news feeds</h2>'+table(['Publisher','Status','Details','Source','Latest headline (UTC)'],news)+
    panels([['/connections.md','Reference endpoints and calculations'],['https://github.com/UrsusArctosNelsoni/world-rates/blob/main/CONNECTIONS.md','Build and provider configuration'],['https://github.com/UrsusArctosNelsoni/world-rates/blob/main/CREDIT.md','Credit feed configuration'],['/review/index.html','App screenshots and visual review'],['/explorer.html','Audit and compact explorer']]));
  mountMonitorCoverage(ctx.app.querySelector('#monitor-coverage'),ctx);
  const buttons=ctx.app.querySelectorAll('.connection-filters button');
  for(const button of buttons)button.onclick=()=>{
    const filter=button.dataset.filter;
    let visible=0;
    for(const panel of ctx.app.querySelectorAll('.sec-scroll')){
      let matching=0;
      for(const row of panel.querySelectorAll('tbody tr')){
        const label=row.querySelector('[data-connection-status]').dataset.connectionStatus;
        const show=filter==='All'||filter===label||(filter==='Needs attention'&&needsAttention(label));
        row.hidden=!show;
        if(show)matching++;
      }
      panel.hidden=matching===0;
      panel.previousElementSibling.hidden=panel.hidden;
      visible+=matching;
    }
    for(const other of buttons)other.setAttribute('aria-pressed',String(other===button));
    const empty=ctx.app.querySelector('#connection-empty');
    empty.hidden=visible!==0;
    empty.textContent=visible?'':'No connections match '+filter+'.';
  };
}
