import {mountComparisons} from './macro-comparisons.js';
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

function numberCell(value,unit){
  if(!finite(value))return el('span','—');
  const cell=el('span',new Intl.NumberFormat('en-US',{
    notation:Math.abs(value)>=1e6?'compact':'standard',maximumFractionDigits:2
  }).format(value));
  cell.title=new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(value)+' '+(unit||'');
  return cell;
}

function difference(actual,forecast,inflation){
  if(!finite(actual)||!finite(forecast))return el('span','—');
  const delta=Number((actual-forecast).toFixed(2));
  if(delta===0)return el('span','In line');
  const text=(delta>0?'+':'')+delta.toFixed(2)+' pp';
  return el('span',text+(delta>0?' above':' below'),(inflation?delta<0:delta>0)?'pos':'neg');
}

function periodTable(series,annual,inflation,label){
  const periods=Object.keys(series.values).sort();
  const scroll=el('div',undefined,'macro-scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label',label+' history, oldest to newest');
  const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  table.setAttribute('aria-label',label+' '+(annual?'annual':'quarterly')+' observations');
  for(const title of ['Measure',...periods]){
    const th=el('th',title);th.scope='col';head.append(th);
  }
  function add(name,cell){
    const tr=body.insertRow(),th=el('th',name);
    th.scope='row';tr.append(th);
    for(const period of periods)tr.insertCell().append(cell(period));
  }
  const growth=(p,i=0)=>annual?series.values[p]:series.values[p]?.[i];
  const estimate=p=>series.forecast?.values[p];
  add('Actual level'+(series.unit?' · '+series.unit:''),p=>numberCell(series.levels?.[p],series.unit));
  add(annual?'Annual growth':'Quarter-over-quarter growth',p=>rate(growth(p),growth(priorPeriod(p,1)),inflation));
  if(!annual)add('Year-over-year growth',p=>rate(growth(p,1),growth(priorPeriod(p,1),1),inflation));
  add(annual?'Previous year’s growth':'Previous quarter’s QoQ growth',p=>rate(growth(priorPeriod(p,1)),undefined,false).textContent);
  add(annual?'Forecast · annual growth':'Forecast · QoQ growth',p=>rate(estimate(p)?.[0],undefined,false).textContent);
  add('Actual minus forecast',p=>difference(growth(p),estimate(p)?.[0],inflation));
  if(series.forecast)add('Forecast vintage',p=>estimate(p)?.[1]||'—');
  scroll.append(table);
  requestAnimationFrame(()=>{scroll.scrollLeft=scroll.scrollWidth;});
  return scroll;
}

function measure(box,records,inflation,label,spark){
  const tabs=el('div',undefined,'macro-tabs'),content=el('div',undefined,'macro-measure');
  box.replaceChildren(tabs,content);
  if(!records?.quarterly && !records?.annual){
    content.append(el('p','No observations in the connected sources.','us-muted'));
    return;
  }
  const buttons=new Map();
  function display(freq){
    const series=records[freq],annual=freq==='annual',period=Object.keys(series.values).sort().at(-1);
    for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(key===freq));
    content.replaceChildren();
    const summary=el('div',undefined,'macro-reading'),main=el('div'),reading=annual?series.values[period]:series.values[period][1];
    const prev=series.values[priorPeriod(period,1)];
    main.append(el('small',period+' · '+(annual?'Annual growth':'Year-over-year growth')),rate(reading,annual?prev:prev?.[1],inflation));
    summary.append(main);
    const points=Array.from({length:annual?5:8},(_,i)=>{
      const p=priorPeriod(period,(annual?4:7)-i);
      return {period:p,value:annual?series.values[p]:series.values[p]?.[1]};
    });
    if(points.filter(p=>finite(p.value)).length>=2){
      const fig=el('figure');fig.append(spark(points,label+' growth'),el('figcaption',points[0].period+' – '+period));
      summary.append(fig);
    }
    content.append(summary,periodTable(series,annual,inflation,label),sourceNote(series,period));
    const note=el('p',undefined,'us-muted macro-key');
    if(series.forecast){
      const a=el('a',series.forecast.source);a.href=series.forecast.url;
      note.append(a,annual?' · Prior autumn’s projection for the reporting year. Differences can reflect reporting conventions and revisions.':
        ' · Median from the prior quarter’s survey, converted to quarterly growth. Actuals include later revisions.');
    }else{
      note.append(!annual && records.annual?.forecast?
        'Quarterly forecast unavailable. Select Annual for the IMF projection.':
        'No comparable historical forecast is available for this series.');
    }
    content.append(note,el('p',inflation?'Green indicates slower inflation or a reading below forecast. Red indicates faster inflation or a reading above forecast.':
      'Green indicates expansion or growth above forecast. Red indicates contraction or growth below forecast.','us-muted macro-key'));
  }
  for(const [key,title] of [['quarterly','Quarterly'],['annual','Annual']]){
    const button=el('button',title);button.type='button';button.disabled=!records[key];
    button.onclick=()=>display(key);buttons.set(key,button);tabs.append(button);
  }
  display(records.quarterly?'quarterly':'annual');
}

export function mountQuarterlyMacro(root,slug,spark,country,yieldFeed){
  const group=el('div',undefined,'macro-panels');
  const sections=[
    ['gdp-growth','Real GDP','gdp'],
    ['inflation','Consumer price index (CPI)','cpi'],
    ['consumption-prices',slug==='united-states'?'PCE price index':'Household consumption deflator','consumption']
  ];
  const panels=sections.map(([id,label])=>{
    const section=el('section',undefined,'us-box');section.id=id;
    const body=el('div','Loading observations…');
    section.append(el('h2',label),body);group.append(section);return body;
  });
  function chartSection(id,title){
    const section=el('section',undefined,'us-box');section.id=id;
    const body=el('div','Loading observations…');
    section.append(el('h2',title),body);
    return {section,body};
  }
  const gdpChart=chartSection('gdp-chart','Real and nominal GDP');
  const rateChart=chartSection('rate-chart','Real and nominal benchmark rates');
  group.children[0].after(gdpChart.section,rateChart.section);
  root.append(group);
  let pending;
  function macroData(){
    if(!pending)pending=fetch('/quarterly-macro/'+encodeURIComponent(slug)+'.json').then(response=>{
      if(!response.ok)throw Error('Quarterly data unavailable');
      return response.json();
    }).catch(error=>{pending=null;throw error;});
    return pending;
  }
  mountComparisons(gdpChart.body,rateChart.body,slug,country,yieldFeed,macroData);
  async function load(){
    try{
      const data=await macroData();
      sections.forEach(([,label,key],i)=>measure(panels[i],data[key],key!=='gdp',label,spark));
    }catch{
      for(const panel of panels){
        const retry=el('button','Retry');retry.type='button';retry.onclick=load;
        panel.replaceChildren('Couldn’t load observations. ',retry);
      }
    }
  }
  load();
}
