const finite=Number.isFinite;

function el(tag,text,className){
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  if(className)item.className=className;
  return item;
}

function priorPeriod(period,steps){
  if(period.length===4)return String(Number(period)-steps);
  const n=Number(period.slice(0,4))*4+Number(period.at(-1))-1-steps;
  return Math.floor(n/4)+'-Q'+(n%4+1);
}

function rate(value,prior,inflation){
  if(!finite(value))return el('span','—');
  const display=Number(value.toFixed(2));
  const direction=inflation?(finite(prior)?display-Number(prior.toFixed(2)):0):display;
  const tone=direction===0?'':(inflation?direction<0:direction>0)?'pos':'neg';
  const n=el('span',(display>0?'+':'')+display.toFixed(2)+'%',tone);
  if(inflation && finite(prior)){
    const delta=Number((display-Number(prior.toFixed(2))).toFixed(2));
    n.title=(delta>0?'+':'')+delta.toFixed(2)+' percentage points vs the prior period’s inflation rate';
    if(delta!==0){
      const arrow=el('small',delta>0?' ↑':' ↓');
      arrow.setAttribute('aria-label',delta>0?'accelerating':'slowing');
      n.append(arrow);
    }
  }
  return n;
}

function sourceNote(series,period){
  const p=el('p',undefined,'us-muted macro-source');
  const a=el('a',series.source);a.href=series.url;
  p.append(a,' · '+series.basis);
  const end=Date.UTC(+period.slice(0,4),period.length===4?12:3*Number(period.at(-1)),0);
  if(Date.now()-end>(period.length===4?730:210)*86400000)p.append(' · Older observation');
  if(series.cached)p.append(' · Saved release');
  return p;
}

function history(series,periods,annual,inflation){
  const details=el('details',undefined,'us-disclosure');
  details.append(el('summary',annual?'Annual history':'Quarterly history'));
  const table=el('table');
  const head=table.createTHead().insertRow();
  for(const title of (annual?['Year','Annual change']:['Quarter','QoQ','YoY'])){
    const th=el('th',title);th.scope='col';head.append(th);
  }
  const body=table.createTBody();
  for(const period of periods.slice().reverse()){
    const row=body.insertRow(),th=el('th',period);th.scope='row';row.append(th);
    const prev=series.values[priorPeriod(period,1)];
    if(annual)row.insertCell().append(rate(series.values[period],prev,inflation));
    else series.values[period].forEach((v,i)=>row.insertCell().append(rate(v,prev?.[i],inflation)));
  }
  details.append(table);return details;
}

function measure(label,records,inflation,spark){
  const card=el('div',undefined,'macro-measure'),title=el('h3',label);card.append(title);
  const series=records?.quarterly || records?.annual;
  if(!series){
    card.append(el('p','No observations in the connected sources.','us-muted'));
    return card;
  }
  const annual=!records.quarterly;
  const periods=Object.keys(series.values).sort(),period=periods.at(-1),prev=series.values[priorPeriod(period,1)];
  title.append(el('small',period));
  const readings=el('dl');
  const values=annual?[series.values[period]]:series.values[period];
  values.forEach((v,i)=>{
    const item=el('div'),label=annual?'Annual change':i===0?'Quarter over quarter':'Year over year';
    const dd=el('dd');dd.append(rate(v,annual?prev:prev?.[i],inflation));
    item.append(el('dt',label),dd);readings.append(item);
  });
  card.append(readings);
  if(annual)card.append(el('p','Quarterly series unavailable.','us-muted'));
  else{
    const trend=Array.from({length:8},(_,i)=>{
      const p=priorPeriod(period,7-i);
      return {period:p,value:series.values[p]?.[1]};
    });
    if(trend.filter(p=>finite(p.value)).length>=2){
      const fig=el('figure');
      fig.append(spark(trend,label+' year-over-year change'),el('figcaption','YoY · '+trend[0].period+' – '+period));
      card.append(fig);
    }
  }
  card.append(sourceNote(series,period),history(series,periods,annual,inflation));
  const a=records.annual;
  if(!annual && a){
    const years=Object.keys(a.values).sort(),year=years.at(-1);
    if(year+'-Q4'>period){
      const note=el('p',year+' annual change · ','us-muted');
      note.append(rate(a.values[year],a.values[priorPeriod(year,1)],inflation));
      card.append(note,sourceNote(a,year));
    }
  }
  return card;
}

export function mountQuarterlyMacro(root,slug,spark){
  const group=el('div',undefined,'macro-panels');
  function section(id,label){
    const box=el('section',undefined,'us-box');box.id=id;
    box.append(el('h2',label));
    const body=el('div','Loading observations…');box.append(body);group.append(box);return body;
  }
  const gdp=section('gdp-growth','Real GDP growth'),inflation=section('inflation','Inflation');
  root.append(group);
  async function load(){
    try{
      const response=await fetch('/quarterly-macro/'+encodeURIComponent(slug)+'.json');
      if(!response.ok)throw new Error('quarterly data');
      const data=await response.json();
      gdp.replaceChildren(measure('Real GDP',data.gdp,false,spark));
      if(data.gdp)gdp.append(el('p','Green = expansion. Red = contraction. Quarterly growth is not annualized.','us-muted macro-key'));
      const cards=el('div',undefined,'macro-price-grid');
      const label=slug==='united-states'?'PCE price index':'Household consumption deflator';
      cards.append(measure('Consumer price index (CPI)',data.cpi,true,spark),measure(label,data.consumption,true,spark));
      inflation.replaceChildren(cards);
      if(data.cpi || data.consumption)inflation.append(el('p','Green = inflation slowed. Red = inflation accelerated. Each rate is compared with the previous period’s reading.','us-muted macro-key'));
    }catch{
      for(const panel of [gdp,inflation]){
        const retry=el('button','Retry');retry.type='button';retry.onclick=load;
        panel.replaceChildren('Couldn’t load observations. ',retry);
      }
    }
  }
  load();
}
