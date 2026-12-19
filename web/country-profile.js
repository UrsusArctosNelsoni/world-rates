import {mountRecentHeadlines} from './news-headlines.js';
import {nextDecision,watchDecisionClock} from './decision-clock.js';
import {latestPeriod,periodSource,olderObservation} from './economic-period.js';
import {bindAxis} from './chart-tooltip.js';
import {calendarRelease,countryMacroLoader,latestMacroReading,nominalGdpReading,mountQuarterlyMacro} from './quarterly-macro.js';
import {agencies, latestRatings, gradeBand} from './sovereign-ratings.js';
import {prependCountryFlag} from './global.js';
import {reviewReason} from './economy-accounts.js';
import {yearChange} from './economy-statement.js';
import {addFieldHelp} from './field-help.js';

const metrics=[
  ['current_account','Current account','quarterly','USD bn'],
  ['niip_gdp','Net external position','annual','% GDP'],
  ['budget_balance','Budget balance','annual','% GDP'],
  ['government_debt','Gross government debt','annual','% GDP']
];
const dayMs=86400000;
const number=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const finite=Number.isFinite;
const pct=v=>finite(v)?v.toFixed(2)+'%':'—';
const signed=v=>(v>0?'+':'')+number.format(v);
function node(tag,text,cls){
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function link(text,url){const a=node('a',text);a.href=url;return a;}
function econURL(ctx,slug,key,freq){
  const u=new URL(ctx.routeURL('/economic-environment/'+slug+'/'),location.origin);
  u.searchParams.set('econView',key?'charts':'table');
  if(key){
    u.searchParams.set('econIndicator',key);
    u.searchParams.set('econFreq',freq);
    u.hash='indicator-history';
  }
  return u.href;
}
function periodAt(index,quarterly){
  return quarterly?Math.floor(index/4)+'-Q'+(index%4+1):String(index);
}
function recent(series,quarterly){
  const values=series?.values || {};
  const pattern=quarterly?/^\d{4}-Q[1-4]$/:/^\d{4}$/;
  const last=Object.keys(values).filter(p=>pattern.test(p)&&finite(values[p])).sort().at(-1);
  if(!last)return [];
  const end=quarterly?Number(last.slice(0,4))*4+Number(last.at(-1))-1:Number(last);
  return Array.from({length:8},(_,i)=>{
    const period=periodAt(end-7+i,quarterly);
    return {period,value:values[period]};
  });
}
function spark(points,label,unit='%'){
  const ns='http://www.w3.org/2000/svg';
  function shape(tag,attrs){const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);return e;}
  const svg=shape('svg',{viewBox:'0 0 230 44',role:'img','aria-label':label});
  const values=points.map(p=>p.value).filter(finite),lo=Math.min(...values),hi=Math.max(...values);
  const y=v=>hi===lo?22:38-32*(v-lo)/(hi-lo);
  const observations=[];
  let path='',previous=false;
  for(const [i,p] of points.entries()){
    if(!finite(p.value)){previous=false;continue;}
    const x=4+i*222/Math.max(1,points.length-1);path+=(previous?'L':'M')+x+' '+y(p.value)+' ';previous=true;
    observations.push({x,y:y(p.value),title:p.period,rows:[[label,number.format(p.value)+' '+unit,'currentColor']]});
    svg.append(shape('circle',{cx:x,cy:y(p.value),r:i===points.length-1?2.7:1.5,fill:'currentColor'}));
  }
  svg.prepend(shape('path',{d:path,fill:'none',stroke:'currentColor','stroke-width':1.7}));
  bindAxis(svg,observations);
  return svg;
}
function economicCard(ctx,slug,raw,key,label,frequency,unit){
  const s=raw.series[key];
  const annual=recent(s,false),quarters=recent(s,true);
  const yearEnd=annual.length?annual.at(-1).period+'-Q4':'';
  const quarter=quarters.at(-1)?.period || '';
  if(quarter!==yearEnd)frequency=quarter>yearEnd?'quarterly':'annual';
  const points=frequency==='quarterly'?quarters:annual;
  if(!points.length)return null;
  const quarterly=frequency==='quarterly';
  const card=node('article',undefined,'us-metric');
  const h=node('h3',label);addFieldHelp(h,key,s?.label||label);card.append(h);
  const last=points.at(-1);
  const val=node('strong',number.format(last.value));val.append(node('small',' '+unit));
  const chart=link('Open history',econURL(ctx,slug,key,frequency));
  chart.className='us-metric-history';
  chart.setAttribute('aria-label',label+' · '+frequency+' history');
  chart.replaceChildren(spark(points,label,unit),node('span',points[0].period+' — '+last.period+' ↗'));
  const change=yearChange(key,last.value,points.at(-2)?.value);
  const delta=node('div',change?signed(change.delta)+' '+(unit==='USD bn'?'bn':(unit.startsWith('%') || unit==='pp')?'pp':unit)+' '+(quarterly?'QoQ':'YoY'):'Prior period unavailable',change?.tone || 'us-muted');
  if(change)delta.title=change.reason;
  const meta=periodSource(s,quarterly);
  const source=node('small',last.period+' · ','us-muted');
  if(meta.sourceUrl && /^https?:\/\//i.test(meta.sourceUrl))source.append(link(meta.source || meta.feed,meta.sourceUrl));
  else source.append(meta.source || meta.feed);
  const feed=raw.feeds?.[meta.feed];
  const end=Date.UTC(+last.period.slice(0,4),quarterly?3*Number(last.period.at(-1)):12,0);
  if(feed?.status==='down')source.append(' · Feed down');
  if(feed?.status==='archived')source.append(' · Archived');
  if(olderObservation(end,quarterly))source.append(' · Older observation');
  card.append(val,delta,chart,source);
  if(!quarterly && reviewReason(key,raw.series,+last.period)){
    const alert=link('Review signal ↓','#us-signals');alert.className='us-review-link';card.append(alert);
  }
  return card;
}
function signal(host,tone,label,...message){
  const line=node('p',undefined,'us-signal '+tone);
  line.append(node('b',label),' ',...message);host.append(line);
}
async function readEconomy(slug){
  const response=await fetch('/economy/'+encodeURIComponent(slug)+'.json');
  if(!response.ok)throw Error('Economic observations unavailable');
  const raw=await response.json();
  if(!raw?.series)throw Error('Missing economic series');
  return raw;
}
async function loadEconomy(ctx,slug,host,signals,data=readEconomy(slug)){
  host.textContent='Loading economic indicators…';
  signals.replaceChildren();
  try{
    const raw=await data;
    const cards=metrics.map(m=>economicCard(ctx,slug,raw,...m)).filter(Boolean);
    const preferred=['cpi_3y_avg','reserves_gdp','nominal_gdp_usd_bn','goods_services','niip','short_debt_reserves_wdi','ca_gdp'];
    const used=new Set(metrics.map(m=>m[0]));
    for(const key of new Set([...preferred,...Object.keys(raw.series)])){
      if(cards.length===4)break;
      const series=raw.series[key];
      if(!series || used.has(key))continue;
      const unit=series.unit==='USD billions'?'USD bn':series.unit || '';
      const card=economicCard(ctx,slug,raw,key,series.label || key,unit==='USD bn'?'quarterly':'annual',unit);
      if(card)cards.push(card);
    }
    host.replaceChildren(...cards);
    if(!cards.length)host.append(node('p','No economic observations have been reported in the connected sources.','us-muted'));
    for(const key of ['ca_gdp','niip_gdp','short_debt_reserves_wdi']){
      const last=recent(raw.series[key],false).at(-1);
      const reason=last && reviewReason(key,raw.series,+last.period);
      if(reason){
        const health=raw.feeds?.[raw.series[key].feed]?.status;
        signal(signals,'review','Review · '+last.period,reason+(health==='down'?' Source unavailable at last refresh.':''));
      }
    }
    const quarterlyBudget=latestPeriod(raw.series.budget_balance?.values)?.includes('-Q');
    const recentBudget=recent(raw.series.budget_balance,quarterlyBudget);
    const latest=recentBudget.at(-1);
    if(latest && latest.value<0){
      const change=yearChange('budget_balance',latest.value,recentBudget.at(-2)?.value);
      if(change?.delta && recentBudget.at(-2).value<0)signal(signals,change.tone,(change.delta>0?'Easing':'Pressure')+' · '+latest.period,
        'The '+(quarterlyBudget?'quarterly':'annual')+' fiscal deficit '+(change.delta>0?'narrowed':'widened')+' by '+number.format(Math.abs(change.delta))+' percentage points of GDP.');
    }
    if(!signals.childElementCount)signals.append(node('p','No additional signal from the available fiscal and external indicators.','us-muted'));
  }catch{
    const retry=node('button','Retry');retry.type='button';retry.onclick=()=>loadEconomy(ctx,slug,host,signals);
    host.replaceChildren('Economic snapshot unavailable. ',retry);
    signals.textContent='Economic review inputs unavailable.';
  }
}
function disclosure(label,id,html){
  const d=node('details',undefined,'us-disclosure');d.id=id;
  const contents=node('div',undefined,'us-detail-content');contents.innerHTML=html;
  d.append(node('summary',label),contents);return d;
}
function snapshotMacro(slug,macroData,gdpData){
  const group=node('div',undefined,'snapshot-macro');
  const us=slug==='united-states';
  const fields=[
    ['cpi','CPI','Consumer price inflation','inflation'],
    ['consumption',us?'PCE':'PCE proxy',us?'PCE inflation':'Household consumption deflator inflation (PCE proxy)','consumption-prices'],
    ['gdp','Real GDP','Real GDP growth','gdp-growth'],
    ['nominal','Nominal GDP','Nominal GDP growth','gdp-chart']
  ];
  const updates=fields.map(async ([key,label,description,id])=>{
    const item=link('','#'+id),value=node('strong','—'),period=node('small','Loading…');
    item.title=description;
    item.setAttribute('aria-label',description+' history');
    item.append(node('span',label),value,period);group.append(item);
    item.onclick=()=>{const detail=document.getElementById(id);if(detail)detail.open=true;};
    try{
      const reading=key==='nominal'?nominalGdpReading(await gdpData()):latestMacroReading((await macroData())[key],slug,key);
      if(!reading){period.textContent='Unavailable';return;}
      const formatted=us && key==='gdp' && reading.basis==='QoQ ann.'?reading.value.toFixed(1)+'%':pct(reading.value);
      value.textContent=(reading.value>0?'+':'')+formatted;
      if(key==='gdp'||key==='nominal')value.className=reading.value>0?'pos':reading.value<0?'neg':'';
      period.textContent=reading.period+' · '+reading.basis;
      item.title=[description,reading.source].filter(Boolean).join(' · ');
      item.setAttribute('aria-label',description+' '+value.textContent+', '+period.textContent+'. Open history');
    }catch{period.textContent='Unavailable';}
  });
  Promise.all(updates).then(()=>{group.dataset.state='ready';});
  return group;
}

function countryBrief(ctx,slug,policy,macroData){
  const panel=node('section',undefined,'us-box country-brief');panel.id='news-calendar';
  const news=node('div'),head=node('div',undefined,'us-head'),items=node('div');
  head.append(node('h2','Recent news'),link('All news ↗',ctx.routeURL('/country-news/'+slug+'/')));
  news.append(head,items);
  mountRecentHeadlines(items,slug);
  const calendar=node('div'),entries=node('dl');
  calendar.append(node('h2','Economic calendar'),entries);
  function entry(label,value){
    const name=node('dt',label),detail=node('dd',value);
    entries.append(name,detail);
    return {name,detail};
  }
  const move=policy?.lastChange,change=entry('Last policy rate change','No dated rate change available.');
  if(move?.date && finite(move.upperBp)){
    const amount=finite(move.lowerBp) && move.lowerBp!==move.upperBp
      ?signed(move.lowerBp)+' bp lower bound · '+signed(move.upperBp)+' bp upper bound'
      :signed(move.upperBp)+' bp';
    change.detail.replaceChildren(policy.url?link(move.date,policy.url):move.date,' · '+amount);
  }
  const meeting=entry('Next central bank decision','No confirmed decision date available.');
  const other=entry('Economic release','Loading release calendar…');
  const rating=(ctx.credit.ratings?.[ctx.names[slug]] || [])
    .filter(r=>r.date && r.url && !r.source?.includes('normalized annual observations'))
    .sort((a,b)=>b.date.localeCompare(a.date))[0];
  const ratingEvent=rating && {label:'Latest sovereign rating update',time:rating.date,
    title:rating.agency+' · '+rating.grade,url:rating.url};
  let records,decisionKey,releaseKey;
  function update(){
    const next=nextDecision(policy);
    if(next?.day!==decisionKey){
      decisionKey=next?.day;
      if(next)meeting.detail.replaceChildren(link(next.day,next.url),next.timeLabel?' · '+next.timeLabel:'');
      else meeting.detail.textContent='No confirmed decision date available.';
    }
    if(!records)return;
    const macro=calendarRelease(records);
    const release=macro?.label==='Next economic release' || !ratingEvent || (macro && macro.time.slice(0,10)>=ratingEvent.time)
      ?macro:ratingEvent;
    const key=release?release.label+release.time+release.title:'none';
    if(key===releaseKey)return;
    releaseKey=key;
    if(release){
      other.name.textContent=release.label;
      other.detail.replaceChildren(link(release.time.slice(0,10),release.url),' · '+release.title);
    }else other.detail.textContent='No dated economic release available.';
  }
  update();watchDecisionClock(panel,update);
  macroData().then(data=>{records=data;update();}).catch(()=>{
    records={};update();
    if(!ratingEvent)other.detail.textContent='Release calendar unavailable.';
  });
  panel.append(news,calendar);
  return panel;
}

export function renderCountryProfile(ctx,{slug,sections,info,latest,points,yield10,yield2,benchmarkLabel,historicalCurve,publishedTable}){
  const country=ctx.names[slug],isUS=slug==='united-states';
  const policy=ctx.rates[country],policyRow=policy?.rows?.at(-1),yieldFeed=ctx.yields[country];
  const hasCurve=points.length>=2,hasYields=points.length>0;
  const ratings=latestRatings(ctx.credit.ratings?.[country]);
  const cds=ctx.credit.cds?.[country]?.findLast(r=>finite(r.bps));
  const root=node('article',undefined,'us-profile');
  const header=node('header',undefined,'us-header'),heading=node('h1',country);
  prependCountryFlag(heading,country,ctx.economy?.countries?.[slug]?.iso2);
  header.append(heading);
  root.append(header);ctx.app.replaceChildren(root);
  const top=node('div',undefined,'us-top'),summary=node('section',undefined,'us-box us-rates');summary.id='section-0';
  const macroData=countryMacroLoader(slug),gdpData=countryMacroLoader(slug,'macro-comparisons');
  const headingRow=node('div',undefined,'snapshot-heading');
  headingRow.append(node('h2','Rates snapshot'));
  const rated=agencies.map(a=>ratings.get(a)).filter(Boolean);
  summary.dataset.agencies=String(rated.length);
  const featured=rated.find(row=>gradeBand(row.agency,row.grade).tone)||rated[0];
  if(featured){
    const band=gradeBand(featured.agency,featured.grade);
    const rating=link('','#section-4');rating.className='snapshot-rating';
    rating.append(featured.agency+' ',node('b',featured.grade,band.tone),' ↓');
    rating.title='All credit ratings · '+band.label+(featured.date?' · '+featured.date:'');
    rating.setAttribute('aria-label',featured.agency+' '+featured.grade+' · View all credit ratings');
    rating.onclick=()=>{root.querySelector('#section-4').open=true;};
    headingRow.append(rating);
  }
  summary.append(headingRow);
  const quotes=node('div',undefined,'us-quotes');
  function quote(label,text,detail,helpKey){
    const box=node('div'),h=node('h3',label);if(helpKey)addFieldHelp(h,helpKey,label);
    const value=node('strong');value.append(text);
    box.append(h,value,node('small',detail,'us-muted'));quotes.append(box);
  }
  const slope=finite(yield10)&&finite(yield2)?Math.round((yield10-yield2)*100):null;
  const slopeTone=slope>0?'pos':slope<0?'neg':'';
  const move=policy?.lastChange;
  const lower=policyRow?.[1],upper=policyRow?.[2];
  const range=finite(lower) && finite(upper) && lower!==upper;
  const target=range?lower.toFixed(2)+'–'+pct(upper):pct(lower);
  if(finite(yield10))quote(isUS?'10-year Treasury':'10-year government yield',pct(yield10),latest.date,'yield10');
  if(finite(yield2))quote(isUS?'2-year Treasury':'2-year government yield',pct(yield2),latest.date);
  if(slope!==null)quote('10Y − 2Y',node('span',signed(slope || 0)+' bp',slopeTone),latest.date,'slope10_2');
  if(!finite(yield10) && !finite(yield2) && hasYields){
    const [term,v]=points.at(-1);
    quote((term<1?Math.round(term*12)+'-month':term+'-year')+' government yield',pct(v),latest.date);
  }
  if(finite(lower))quote(isUS?'Fed target range':range?'Policy target range':'Policy rate',target,
    (policy?.discontinued?'Historical · ':'')+(policyRow?.[0] || 'Unavailable'));
  if(!hasCurve && cds)quote('5-year sovereign CDS',number.format(cds.bps)+' bp',cds.date || 'Undated');
  summary.append(quotes);
  const rateNotes=node('div',undefined,'us-rate-notes');
  if(slope===0)signal(rateNotes,'neutral','Flat slope','The 10-year yield is level with the 2-year yield.');
  else if(slope!==null){
    const upward=slope>0;
    signal(rateNotes,upward?'neutral':'adverse',upward?'Upward slope':'Inverted curve',
      'The 10-year yield is ',node('span',Math.abs(slope)+' bp',slopeTone),
      upward?' above the 2-year yield.':' below the 2-year yield.');
  }
  if(move && finite(move.upperBp)){
    const bp=move.upperBp;
    signal(rateNotes,'neutral',isUS?'Last Fed move':'Last policy move',
      node('span',signed(bp || 0)+' bp',bp<0?'pos':bp>0?'neg':''),
      (range?' at the upper bound':'')+' on '+move.date+'.');
  }
  if(policy?.decisionCalendar && !policy.discontinued){
    const p=node('p');
    let displayed;
    const update=()=>{
      const next=nextDecision(policy);
      const day=next?.day || null;
      if(day===displayed)return;
      displayed=day;
      p.hidden=!next;
      if(next){
        p.replaceChildren(isUS?'Next Fed decision · ':'Next policy decision · ',link(next.day,next.url));
        if(next.timeLabel)p.append(' · '+next.timeLabel);
      }
    };
    update();
    rateNotes.append(p);
    watchDecisionClock(p,update);
  }
  const feeds=node('small',undefined,'us-muted');
  const yieldSource=isUS?'Treasury':yieldFeed?.source || 'Government yields';
  const policySource=isUS?'Federal Reserve':policy?.nationalSource || policy?.source || 'Policy rate';
  for(const [source,name,day,limit] of [[yieldFeed,yieldSource,latest?.date,yieldFeed?.freshnessDays||(yieldFeed?.frequency==='monthly'?62:7)],[policy,policySource,policyRow?.[0],14]]){
    if(!source)continue;
    if(feeds.childNodes.length)feeds.append(' · ');
    feeds.append(source?.url?link(name,source.url):document.createTextNode(name));
    if(source?.available===false)feeds.append(' (feed down)');
    else if(source?.discontinued)feeds.append(' (discontinued)');
    else if(!day)feeds.append(' (unavailable)');
    else if(Date.now()-Date.parse(day)>limit*dayMs)feeds.append(' (stale)');
  }
  summary.append(rateNotes);
  summary.append(snapshotMacro(slug,macroData,gdpData));
  summary.append(feeds);
  const curve=node('section',undefined,'us-box us-curve');curve.id='section-1';
  const staging=node('div');staging.innerHTML=sections[1][1];
  const calendar=staging.querySelector('.dt-calendar'),curveHost=staging.querySelector('#country-curves');
  const tableLink=link('Yields by maturity ↓','#us-maturities');
  tableLink.addEventListener('click',()=>{root.querySelector('#us-maturities').open=true;});
  if(hasCurve){
    const curveHead=node('div',undefined,'us-head');
    curveHead.append(node('h2',isUS?'Treasury yield curve':'Government yield curve'),calendar);
    curve.append(curveHead,curveHost);
    if(yieldFeed?.methodology)curve.append(node('small',yieldFeed.methodology,'us-muted'));
    curve.append(tableLink);
  }else if(hasYields){
    const chart=node('div');chart.id='profile-benchmark';
    curve.append(node('h2',benchmarkLabel+' benchmark history'),
      node('p','One reported maturity · '+(yieldFeed.frequency || 'historical')+' observations · latest '+latest.date,'us-muted'),chart,tableLink);
  }
  if(quotes.childElementCount || rateNotes.childElementCount || ratings.size)top.append(summary);
  if(publishedTable){
    const market=ctx.bondMarkets.markets[slug],snapshot=market.curve;
    const published=node('section',undefined,'us-box us-curve');
    published.id='published-yield-curve';
    const chart=node('div');chart.id='published-curve';
    const caption=node('small',undefined,'us-muted');
    caption.append(link('World Government Bonds','https://www.worldgovernmentbonds.com/country/'+slug+'/'),
      ' · '+snapshot.date+((snapshot.cached || ctx.bondMarkets.cached)?' · cached':''));
    const quote=node('p', '10Y '+(finite(market.ten)?market.ten.toFixed(3)+'%':'—')+(market.estimated?' (estimated)':'')+' · Bank rate '+pct(market.policy)+' · S&P '+(market.grade || '—'));
    published.append(node('h2','Government yield curve'),chart,caption,quote,tableLink);
    top.append(published);
    if(hasYields && yieldFeed?.source!=='World Government Bonds'){
      const other=disclosure('National source · '+(yieldFeed.source || country),'national-yield-curve','');
      other.lastChild.append(curve);published.append(other);
    }
  }else if(hasYields)top.append(curve);
  root.append(top);
  let health;
  if(ctx.economy?.countries?.[slug]){
    health=node('section',undefined,'us-box economy-health');
    health.id='economy-health';
    root.append(health);
    import('./economy-health.js').then(({mountCountryHealth})=>mountCountryHealth(health,ctx,slug));
  }
  const economicData=readEconomy(slug);
  // Both sections share the same country observations on the initial load.
  const macro=node('section',undefined,'us-box us-macro'),mh=node('div',undefined,'us-head');
  macro.id='us-economy';
  mh.append(node('h2','Economic environment'),link('All indicators ↗',econURL(ctx,slug)));
  const metricsHost=node('div',undefined,'us-metrics');macro.append(mh,metricsHost);root.append(macro);
  if(!hasYields){
    macro.append(node('p',yieldFeed?.available===false?'Government yield feed unavailable at the last refresh.':'No national benchmark yield feed is connected for '+country+'.','us-muted'));
  }
  const fx=node('section',undefined,'us-box fx-pressure');
  fx.id='fx-pressure';fx.setAttribute('aria-labelledby','fx-pressure-title');
  const title=node('h2','FX pressure · '+(slug==='mexico'?'Mexican peso':country));title.id='fx-pressure-title';
  const body=node('div','Loading currency observations…');
  fx.append(title,body);root.append(fx);
  import('./country-fx.js').then(({mountFx})=>mountFx(body,ctx,slug,economicData,readEconomy))
    .catch(()=>{body.textContent='Currency section unavailable. Reload to try again.';});
  const growth=node('section',undefined,'us-box us-drilldowns');
  growth.id='growth-inflation';growth.append(node('h2','GDP growth & inflation'));
  root.append(growth);
  mountQuarterlyMacro(growth,slug,spark,country,yieldFeed,disclosure,macroData,gdpData);
  const risk=node('section',undefined,'us-box us-signals'),signals=node('div');risk.id='us-signals';risk.append(node('h2','Signals to watch'),signals);root.append(risk);
  const details=node('section',undefined,'us-box us-drilldowns');
  details.id='us-details';details.append(node('h2','Rates & credit detail'));
  if(publishedTable)details.append(disclosure('Yields by maturity','us-maturities',publishedTable));
  if(hasYields && (!publishedTable || yieldFeed?.source!=='World Government Bonds')){
    const maturities=publishedTable?disclosure('National source maturities','national-maturities',''):disclosure('Yields by maturity','us-maturities','');
    if(historicalCurve)maturities.lastChild.append(calendar,curveHost);
    maturities.lastChild.append(staging.querySelector('#curve-table'));details.append(maturities);
  }
  const drilldowns=[
    [2,'Yield history',hasYields || Boolean(publishedTable)],[3,'Domestic spreads',hasCurve || historicalCurve],
    [7,sections[7][0],true],[4,'Credit ratings',true],
    [5,'Monetary policy',finite(lower)],[6,'Sovereign CDS',cds],[8,'Illustrative bond prices',hasYields]
  ];
  for(const [i,label,available] of drilldowns){
    if(available)details.append(disclosure(label,'section-'+i,sections[i][1]));
  }
  const peers=details.querySelector('#section-7');
  peers.querySelector('summary').id='peer-spreads';
  if(yieldFeed)details.append(disclosure('Yield source and methodology','us-source',info));
  if(details.querySelector('details'))root.append(details);
  const brief=countryBrief(ctx,slug,policy,macroData);root.append(brief);
  const panels={summary:[top,...(health?[health]:[]),macro,risk,brief],rates:[details],growth:[growth],fx:[fx]};
  function updateProfileMenu(scrollToTarget,openFirst=false){
    const id=location.hash.slice(1);
    const target=document.getElementById(id);
    const requested=new URL(location.href).searchParams.get('countrySection');
    const group=Object.keys(panels).find(key=>target && panels[key].some(panel=>panel.contains(target)))
      || (id.startsWith('fx-')?'fx':Object.hasOwn(panels,requested)?requested:'summary');
    for(const [key,boxes] of Object.entries(panels))for(const box of boxes)box.hidden=key!==group;
    let items=[];
    if(group==='summary'){
      const curvePanel=top.querySelector('.us-curve');
      items=[[summary,'Rates snapshot'],[curvePanel,'Yield curve'],[health,'Economy health'],[macro,'Economic environment'],[risk,'Signals to watch'],[brief,'News & calendar']];
    }
    if(group==='rates' || group==='growth'){
      const container=panels[group][0];
      items=Array.from(container.children).filter(el=>el.tagName==='DETAILS')
        .map(d=>[d,d.querySelector('summary').textContent]);
      if(openFirst && (!id || target===container) && items.length)items[0][0].open=true;
    }
    if(group==='fx')items=[[fx,'Pressure overview'],...[...fx.querySelectorAll('[data-fx-topic]')].map(el=>[el,el.dataset.fxTopic])];
    const links=items.filter(([el])=>el?.isConnected && el.id).map(([el,label])=>{
      const a=link(label,'#'+el.id);
      if(el===target || (target && el.contains(target) && el!==fx))a.setAttribute('aria-current','location');
      a.addEventListener('click',()=>{if(el.tagName==='DETAILS')el.open=true;});
      return a;
    });
    if(group==='rates')links.push(...ctx.navigation.rateLinks());
    ctx.navigation.countryMenu(group,links);
    if(target && root.contains(target) && scrollToTarget){
      const disclosure=target.closest('details');
      if(disclosure)disclosure.open=true;
      target.scrollIntoView();
    }
  }
  root.addEventListener('profile-curve-ready',()=>{
    updateProfileMenu(location.hash==='#fitted-yield-curve');
  });
  const sectionMenu=document.querySelector('.rate-subnav');
  sectionMenu.addEventListener('click',event=>{
    const a=event.target.closest('a[data-profile-section]');
    if(!a || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return;
    event.preventDefault();
    if(a.href!==location.href)history.pushState(null,'',a.href);
    updateProfileMenu(false,true);
    sectionMenu.querySelector('[aria-current]')?.focus({preventScroll:true});
  });
  window.addEventListener('popstate',()=>updateProfileMenu(true,true));
  updateProfileMenu(false,true);
  if(location.hash)requestAnimationFrame(()=>updateProfileMenu(true));
  window.addEventListener('hashchange',()=>updateProfileMenu(true,true));
  fx.addEventListener('fx-topics-ready',()=>{
    if(!fx.hidden)updateProfileMenu(!!fx.querySelector('[data-fx-topic]:target'));
  });
  loadEconomy(ctx,slug,metricsHost,signals,economicData);
}
