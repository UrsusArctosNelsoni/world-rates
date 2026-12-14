// Equal-weight screening rules. A positive direction means pressure on the peso.
const dayMs = 86400000;
const number = new Intl.NumberFormat('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const fmt = v => number.format(v);
const signed = v => (v > 0 ? '+' : '') + fmt(v);
const stamp = date => Date.parse(date + 'T00:00:00Z');
const days = (later, earlier) => (stamp(later) - stamp(earlier)) / dayMs;
const direction = (value, limit) => value >= limit ? 'pressure' : value <= -limit ? 'support' : 'neutral';
const unhealthy = s => s?.available === false || s?.stale === true || ['down','cached','stale','archived','unavailable'].includes(s?.status);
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
function marketMove(s,today,spot) {
  const label=spot?'Peso momentum and volatility':'Broad US dollar';
  const rows=observations(s,today,true), pair=windowPair(rows,today,14);
  if(unhealthy(s) || !pair)return missing(label,s,rows.at(-1)?.[0],'Requires a current market observation and a comparison from 28–35 days earlier.');
  const [[start,old],[date,last]]=pair;
  // For a peso's value in USD, the exchange-rate quote must be inverted.
  const change=100*((spot?old/last:last/old)-1);
  if(!spot)return evidence(label,s,date,
    'The broad dollar moved '+signed(change)+'% since '+start+'. A rise of at least 1% signals dollar pressure on MXN. A fall of at least 1% signals support.',
    direction(change,1),true,'The broad U.S. dollar index moved '+signed(change)+'% over four weeks');
  const period=rows.filter(([d])=>d>=start);
  let volatility='Daily coverage is insufficient to estimate volatility.';
  if(period.length>=16 && period.every(([d],i)=>!i || days(d,period[i-1][0])<=5)){
    const returns=period.slice(1).map(([,v],i)=>Math.log(v/period[i][1]));
    const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
    const variance=returns.reduce((total,r)=>total+(r-mean)**2,0)/(returns.length-1);
    volatility='Annualized realized volatility was '+fmt(Math.sqrt(252*variance)*100)+'% over those observations.';
  }
  return evidence(label,s,date,'The peso moved '+signed(change)+'% against USD since '+start+' and closed at '+fmt(last)+' pesos per dollar. '+volatility+' Price context only.');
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
function carry(market,policy,today) {
  let mx=market.mx_bill,us=market.us_bill,pair=matchedSpread(mx,us,today,false);
  const proxy=!pair;
  if(proxy){mx=policy?.Mexico;us=policy?.['United States'];pair=matchedSpread(mx,us,today,true);}
  const label=proxy?'Policy-rate differential · carry proxy':'One-month bill yield differential';
  if(!pair)return missing('Mexico–US short-rate differential',market.mx_bill,null,'No fresh matched bill or policy-rate observations cover the four-week comparison.');
  const [[start,old,usStart],[date,spread,usDate]]=pair,delta=100*(spread-old);
  const detail=(proxy?'Valid one-month bills were unavailable. Mexican policy rate minus the US target midpoint':'Mexican 28-day CETES minus the US one-month Treasury constant-maturity yield')+
    ' was '+signed(spread)+' percentage points, a '+signed(delta)+' bp change since '+start+'. US observation dates were '+usStart+' and '+usDate+
    '. Narrowing by at least 25 bp flags pressure. Widening by at least 25 bp flags support. This measures the short-rate incentive for a dollar-funded position.';
  const row=evidence(label,mx,date,detail,direction(-delta,25),true,'The Mexico–U.S. '+(proxy?'policy-rate':'bill yield')+' spread changed by '+signed(delta)+' bp over four weeks');
  row.sources=[mx,us].map(s=>({source:s.nationalSource || s.source,url:s.url}));return row;
}
function annual(economy,key,today,label,describe) {
  const s=economy?.series?.[key], values=s?.values || {};
  const year=Object.keys(values).filter(y=>/^\d{4}$/.test(y) && y+'-12-31'<=today && Number.isFinite(values[y])).sort().at(-1);
  if(!year || unhealthy(economy?.feeds?.[s.feed]) || days(today,year+'-12-31')>730)
    return missing(label,s,year,'A recent annual observation from a working source is required.');
  const old=values[Number(year)-1];
  return describe(label,s,year,values[year],Number.isFinite(old)?old:null);
}
function external(e,today){
  return annual(e,'ca_gdp',today,'Current-account financing need',(label,s,year,value,old)=>{
    if(old===null)return missing(label,s,year,'The current account was '+fmt(value)+'% of GDP. Prior-year comparison unavailable.');
    const delta=value-old;
    return evidence(label,s,year,'The balance was '+signed(value)+'% of GDP, changing '+signed(delta)+' percentage points from '+(Number(year)-1)+'. Deterioration of at least 0.25 points flags pressure. Improvement of that size flags support.',direction(-delta,.25),true,'The current-account balance changed by '+signed(delta)+' percentage points of GDP in '+year);
  });
}
function buffer(e,today){
  return annual(e,'short_debt_reserves_wdi',today,'Debt relative to reserves',(label,s,year,value,old)=>{
    const delta=old===null?null:value-old;
    const detail='Short-term external debt equaled '+fmt(value)+'% of reserves'+(delta===null?'.':', a '+signed(delta)+' percentage-point change from '+(Number(year)-1)+'.')+
      ' Above 100% flags refinancing pressure. Otherwise a rise or fall of at least two points flags weakening or improving coverage.';
    return evidence(label,s,year,detail,value>100?'pressure':delta===null?'neutral':direction(delta,2),value>100 || delta!==null,'Short-term external debt reached '+fmt(value)+'% of reserves in '+year+(delta===null?'':' ('+signed(delta)+' percentage points year over year)'));
  });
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
function rating(credit,today){
  const label='Sovereign credit context';
  const r=(credit?.ratings?.Mexico || []).filter(v=>v.date && v.date<=today && v.grade).sort((a,b)=>b.date.localeCompare(a.date))[0];
  if(!r)return missing(label,null,null,'No dated sovereign grade is available.');
  return evidence(label,r,r.date,r.agency+' reported '+r.grade+(r.outlook?' with a '+r.outlook+' outlook':'')+'. This dated grade provides credit context. Assessing an upgrade or downgrade requires a verified prior action.');
}
export function assessFx(market,economy,policy,credit,todayISO=new Date().toISOString().slice(0,10)){
  const s=market?.series || {};
  return {near:[carry(s,policy,todayISO),marketMove(s.dollar,todayISO,false),marketMove(s.spot,todayISO,true)],
    medium:[external(economy,todayISO),buffer(economy,todayISO),financing(economy,todayISO),rating(credit,todayISO)]};
}
