import {latestPeriod,periodSource} from './economic-period.js';
// Equal-weight screening rules. A positive direction means pressure on the selected currency.
const dayMs = 86400000;
const number = new Intl.NumberFormat('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const fmt = v => number.format(v);
const signed = v => (v > 0 ? '+' : '') + fmt(v);
const stamp = date => Date.parse(date + 'T00:00:00Z');
const days = (later, earlier) => (stamp(later) - stamp(earlier)) / dayMs;
const direction = (value, limit) => value >= limit ? 'pressure' : value <= -limit ? 'support' : 'neutral';
const unhealthy = s => s?.available === false || s?.stale === true || ['down','cached','stale','archived','unavailable','not-covered'].includes(s?.status);
function evidence(label, s, date, detail, tone='neutral', votes=false, summary='') {
  return {label,tone,votes,summary,date:date || '',detail,source:s?.source || '',url:s?.sourceUrl || s?.url || ''};
}
function missing(label, s, date, detail) {
  return evidence(label,s,date,detail,'unavailable');
}
function observations(s,today,positive=false) {
  return (s?.rows || []).filter(([d,v])=>/^\d{4}-\d{2}-\d{2}$/.test(d) && d<=today && Number.isFinite(v) && (!positive || v>0));
}
function windowPair(rows,today,maxAge) {
  const last=rows.at(-1);
  if(!last || days(today,last[0])>maxAge)return null;
  const prior=rows.findLast(([d])=>days(last[0],d)>=28);
  return prior && days(last[0],prior[0])<=35 ? [prior,last] : null;
}
function marketMove(s,today,spot,code,fallback=false,broad){
  const usd=code==='USD',peso=code==='MXN';
  const label=spot?(peso?'Peso':code)+' momentum and volatility':'Broad US dollar';
  if(s?.frequency && s.frequency!=='daily')return missing(label,s,s.latestDate,'Daily observations are required for a four-week market signal.');
  const rows=observations(s,today,true),pair=windowPair(rows,today,14);
  if(unhealthy(s) || !pair)return missing(label,s,rows.at(-1)?.[0],'Requires a current observation and a comparison from 28–35 days earlier.');
  const [[start,old],[date,last]]=pair;
  // Spot is expressed in local currency per USD. The broad index rises as USD strengthens.
  const change=100*((spot?old/last:last/old)-1);
  if(!spot)return evidence(label,s,date,'The broad dollar moved '+signed(change)+'% since '+start+'. '+
    (usd?'A rise of at least 1% signals dollar strength against its basket. A fall of at least 1% signals pressure.':
      'A rise of at least 1% signals dollar pressure on '+code+'. A fall of at least 1% signals support.'),
    direction(usd?-change:change,1),true,'The broad U.S. dollar index moved '+signed(change)+'% over four weeks');
  const period=rows.filter(([d])=>d>=start);
  let volatility='Daily coverage is insufficient to estimate volatility.';
  if(period.length>=16 && period.every(([d],i)=>!i || days(d,period[i-1][0])<=5)){
    const returns=period.slice(1).map(([,v],i)=>Math.log(v/period[i][1]));
    const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
    const variance=returns.reduce((total,r)=>total+(r-mean)**2,0)/(returns.length-1);
    volatility='Annualized realized volatility was '+fmt(Math.sqrt(252*variance)*100)+'% over those observations.';
  }
  const move=(peso?'The peso':code)+' moved '+signed(change)+'% against USD since '+start;
  const detail=move+' and closed at '+fmt(last)+' '+code+' per USD. '+volatility;
  if(!fallback)return evidence(label,s,date,detail+' Price context only.','neutral',false,move);
  // When broad USD already votes, remove its movement over matched dates from the fallback.
  const dollarRows=observations(broad,today,true);
  const broadValid=!unhealthy(broad) && windowPair(dollarRows,today,14);
  if(!broadValid)return evidence('FX momentum · rate-data fallback',s,date,detail,direction(-change,1),true,move);
  const dollarByDay=new Map(dollarRows);
  const common=rows.filter(([day])=>dollarByDay.has(day));
  const matched=windowPair(common,today,14);
  if(!matched)return evidence(label,s,date,detail+' Matching broad-dollar dates are unavailable for a relative momentum reading.');
  const [[from,firstSpot],[to,lastSpot]]=matched;
  const adjusted=100*((firstSpot/lastSpot)*(dollarByDay.get(to)/dollarByDay.get(from))-1);
  const rule=' Dollar-adjusted strength was '+signed(adjusted)+'% on matched dates from '+from+' to '+to+'. A rise or fall of at least 1% signals support or pressure when the short-rate spread is unavailable.';
  const row=evidence('Relative FX momentum · rate-data fallback',s,to,detail+rule,direction(-adjusted,1),true,code+' moved '+signed(adjusted)+'% after adjusting for the broad dollar ('+from+' to '+to+')');
  row.sources=[s,broad].map(x=>({source:x.source,url:x.url}));
  return row;
}
function matchedSpread(mx,us,today,policy) {
  if(unhealthy(mx) || unhealthy(us))return null;
  function rates(series){
    return observations(series,today).map(([date,lo,hi])=>[date,policy && Number.isFinite(hi)?(lo+hi)/2:lo]);
  }
  const usa=rates(us), pairs=[];
  let j=-1;
  for(const [date,rate] of rates(mx)){
    while(j+1<usa.length && usa[j+1][0]<=date)j++;
    if(j>=0 && days(date,usa[j][0])<=4)pairs.push([date,rate-usa[j][1],usa[j][0]]);
  }
  return windowPair(pairs,today,14);
}
function euroPolicy(policy){
  const candidates=[policy?.['Euro area'],...Object.values(policy || {}).filter(s=>s?.authority==='Euro area')];
  return candidates.filter(s=>!unhealthy(s) && s?.rows?.length)
    .sort((a,b)=>b.rows.at(-1)[0].localeCompare(a.rows.at(-1)[0]))[0];
}
function carry(market,policy,today,{country,code,shared,policyCountry}){
  const usd=code==='USD',mexico=code==='MXN' && country==='Mexico';
  let local=mexico?market.mx_bill:null,ref=market.us_bill;
  let pair=mexico && matchedSpread(local,ref,today,false);
  const proxy=!pair;
  if(proxy){
    local=usd?policy?.['United States']:code==='EUR'?euroPolicy(policy):policy?.[policyCountry || (!shared?country:'')];
    ref=usd?euroPolicy(policy):policy?.['United States'];
    pair=matchedSpread(local,ref,today,true);
  }
  const name=(usd?'US–euro area':code==='EUR'?'Euro area–US':(policyCountry || country)+'–US');
  if(!pair)return missing(name+' short-rate differential',local || market.mx_bill,null,'No current matched short-rate observations cover the four-week comparison.');
  const [[start,old,refStart],[date,spread,refDate]]=pair,delta=Math.round(1e8*(spread-old))/1e6;
  const localName=code==='EUR'?'ECB':policyCountry || country;
  const measure=usd?'US target midpoint minus the shared ECB rate (a bilateral proxy for the dollar basket)':proxy?
    (mexico?'Valid one-month bills were unavailable. Mexican':localName)+' policy rate minus the US target midpoint':
    'Mexican 28-day CETES minus the US one-month Treasury constant-maturity yield';
  const detail=measure+' was '+signed(spread)+' percentage points, a '+signed(delta)+' bp change since '+start+'. Reference observations were '+refStart+' and '+refDate+
    '. Narrowing by at least 25 bp flags pressure. Widening by at least 25 bp flags support. The spread measures the short-rate incentive for holding the currency.';
  const row=evidence(proxy?'Policy-rate differential · carry proxy':'One-month bill yield differential',local,date,detail,direction(-delta,25),true,
    'The '+name+' '+(proxy?'policy-rate':'bill yield')+' spread changed by '+signed(delta)+' bp over four weeks');
  row.sources=[local,ref].map(s=>({source:s.nationalSource || s.source,url:s.url}));return row;
}
function yearComparison(economy,key,today,label,describe) {
  const s=economy?.series?.[key], values=s?.values || {};
  const day=new Date(stamp(today)), year=day.getUTCFullYear();
  const q=Math.floor(day.getUTCMonth()/3)+1;
  const quarterEnd=new Date(Date.UTC(year,q*3,0)).toISOString().slice(0,10);
  const last=q-(today<quarterEnd?1:0);
  const period=latestPeriod(values,last?year+'-Q'+last:(year-1)+'-Q4');
  const quarterly=period?.length===7, meta=periodSource(s,quarterly);
  const end=period && new Date(Date.UTC(+period.slice(0,4),quarterly?3*Number(period.at(-1)):12,0)).toISOString().slice(0,10);
  if(!period || unhealthy(economy?.feeds?.[meta.feed]) || days(today,end)>(quarterly?548:730))
    return missing(label,meta,period,'A recent observation from a working source is required.');
  const prior=(Number(period.slice(0,4))-1)+period.slice(4);
  return describe(label,meta,period,values[period],Number.isFinite(values[prior])?values[prior]:null,prior);
}
function external(e,today){
  const label='Current-account financing need';
  function describe(label,s,year,value,old,prior){
    if(old===null)return missing(label,s,year,'The current account was '+fmt(value)+'% of GDP. Prior-year comparison unavailable.');
    const delta=value-old;
    return evidence(label,s,year,'The balance was '+signed(value)+'% of GDP, changing '+signed(delta)+' percentage points from '+prior+'. Deterioration of at least 0.25 points flags pressure. Improvement of that size flags support.',direction(-delta,.25),true,'The current-account balance changed by '+signed(delta)+' percentage points of GDP in '+year);
  }
  const published=yearComparison(e,'ca_gdp',today,label,describe);
  if(published.votes)return published;
  const ca=e?.series?.current_account,gdp=e?.series?.nominal_gdp_usd_bn;
  if(ca?.unit!=='USD billions' || gdp?.unit!=='USD bn' || unhealthy(e?.feeds?.[ca.feed]) || unhealthy(e?.feeds?.[gdp.feed]))return published;
  const values={};
  for(const [year,value] of Object.entries(ca.values || {})){
    const denom=gdp.values?.[year];
    if(/^\d{4}$/.test(year) && Number.isFinite(value) && Number.isFinite(denom) && denom>0)values[year]=100*value/denom;
  }
  const derived={source:'IMF BOP and World Bank GDP',url:ca.sourceUrl,values};
  const row=yearComparison({series:{ratio:derived}},'ratio',today,label,describe);
  if(!row.votes)return published;
  row.detail+=' Calculated from the annual current account and same-year nominal GDP, both in USD billions.';
  row.sources=[ca,gdp].map(s=>({source:s.source,url:s.sourceUrl}));
  return row;
}
function debtCover(e,today){
  return yearComparison(e,'short_debt_reserves_wdi',today,'Debt relative to reserves',(label,s,year,value,old)=>{
    const delta=old===null?null:value-old;
    const detail='Short-term external debt equaled '+fmt(value)+'% of reserves'+(delta===null?'.':', a '+signed(delta)+' percentage-point change from '+(Number(year)-1)+'.')+
      ' Above 100% flags refinancing pressure. Otherwise a rise or fall of at least two points flags weakening or improving coverage.';
    return evidence(label,s,year,detail,value>100?'pressure':delta===null?'neutral':direction(delta,2),value>100 || delta!==null,'Short-term external debt reached '+fmt(value)+'% of reserves in '+year+(delta===null?'':' ('+signed(delta)+' percentage points year over year)'));
  });
}
function buffer(e,today,context){
  const debt=debtCover(e,today);
  if(context.code==='MXN' || (context.code!=='USD' && debt.votes))return debt;
  for(const [key,label,band] of [['niip_gdp','Net external asset position',5],['reserves_gdp','Reserves relative to GDP',1]]){
    const row=yearComparison(e,key,today,label,(name,s,year,value,old)=>{
      if(old===null)return missing(name,s,year,'A prior-year observation is required for comparison.');
      const delta=value-old;
      const ratio=key==='niip_gdp'?'Net foreign assets':'International reserves';
      return evidence(name,s,year,ratio+' were '+signed(value)+'% of GDP, a '+signed(delta)+' percentage-point change year over year in '+year+
        '. A rise of at least '+band+' points signals a stronger external buffer. A comparable fall signals pressure. Valuation or GDP changes can also move this ratio.',
        direction(-delta,band),true,ratio+' changed by '+signed(delta)+' percentage points of GDP in '+year);
    });
    if(row.votes)return row;
  }
  return context.code==='USD'?missing('Net external asset position',e?.series?.niip_gdp,null,'Comparable recent external buffer observations unavailable.'):debt;
}
function financing(e,today){
  const label='External financing mix',direct=e?.series?.direct_liabilities_flow,portfolio=e?.series?.portfolio_liabilities_flow;
  const periods=Object.keys(direct?.values || {}).filter(q=>/^\d{4}-Q[1-4]$/.test(q) &&
    Number.isFinite(direct.values[q]) && Number.isFinite(portfolio?.values?.[q])).sort().reverse();
  for(const q of periods){
    const end=new Date(Date.UTC(+q.slice(0,4),+q.at(-1)*3,0)).toISOString().slice(0,10);
    if(end>today)continue;
    if(days(today,end)>185 || unhealthy(e?.feeds?.[direct.feed]) || unhealthy(e?.feeds?.[portfolio.feed]))
      return missing(label,direct,q,'The latest matched quarterly financing figures are too old or their feed is unavailable.');
    return evidence(label,direct,q,'Direct investment liabilities changed by '+signed(direct.values[q])+' USD bn and portfolio liabilities by '+signed(portfolio.values[q])+' USD bn. Positive values denote net inflows in that channel. Portfolio outflows can expose financing pressure. These two channels are only part of the financial account.');
  }
  return missing(label,direct,null,'Requires direct and portfolio liability flows for the same reported quarter.');
}
function rating(credit,today,country){
  const label='Sovereign credit context';
  const r=(credit?.ratings?.[country] || []).filter(v=>v.date && v.date<=today && v.grade).sort((a,b)=>b.date.localeCompare(a.date))[0];
  if(!r)return missing(label,null,null,'No dated sovereign grade is available.');
  return evidence(label,r,r.date,r.agency+' reported '+r.grade+(r.outlook?' with a '+r.outlook+' outlook':'')+'. This dated grade provides credit context. Assessing an upgrade or downgrade requires a verified prior action.');
}
export function assessFx(market,economy,policy,credit,todayISO=new Date().toISOString().slice(0,10),options={}){
  const ctx={country:'Mexico',code:'MXN',...options};
  const s=market?.series || {},usd=ctx.code==='USD';
  const peg=ctx.fundingOnly || ['usd-peg','peg'].includes(ctx.regime);
  const currencyArea=!peg && (ctx.shared || (usd && ctx.country!=='United States'));
  const fundamentals=currencyArea?ctx.currencyEconomy:economy;
  const spread=carry(s,policy,todayISO,ctx);
  const near=[spread,marketMove(s.dollar,todayISO,false,ctx.code)];
  if(!usd)near.push(marketMove(s.spot,todayISO,true,ctx.code,!ctx.restricted && ctx.code!=='MXN' && !spread.votes,s.dollar));
  const medium=[external(fundamentals,todayISO),buffer(fundamentals,todayISO,ctx)];
  if(currencyArea){
    const area=usd?'United States':ctx.code==='EUR'?'Euro area':ctx.policyCountry || 'Currency area';
    for(const row of medium){row.label=area+' · '+row.label;if(row.summary)row.summary=area+': '+row.summary;}
    const national=external(economy,todayISO);
    if(national.votes)medium.push({...national,label:ctx.country+' · national context',detail:'Local current-account context. '+national.summary+'.',tone:'neutral',votes:false,summary:''});
  }
  medium.push(financing(economy,todayISO),rating(credit,todayISO,ctx.country));
  if(ctx.restricted || !ctx.code){
    for(const row of (peg?near:[...near,...medium])){
      if(row.votes){row.votes=false;row.tone='neutral';row.summary='';}
    }
  }
  return {near,medium};
}
