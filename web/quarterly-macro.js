import {mountGdpChart,mountRateChart} from './macro-comparisons.js';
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

export function upcomingQuarter(last,today=new Date()){
  const current=today.getUTCFullYear()+'-Q'+(1+Math.floor(today.getUTCMonth()/3));
  const next=last && priorPeriod(last,-1);
  return next && next>current?next:current;
}

export function quarterProjection(series,period){
  if(series.outlook?.period===period)return series.outlook;
  const survey=series.forecast?.values?.[period];
  if(finite(survey?.[0]))return {growth:survey[0],vintage:survey[1],source:series.forecast.source,url:series.forecast.url};
  // Compare the same quarter across years to preserve recurring seasonal movements.
  if(!series.values[priorPeriod(period,1)])return null;
  const periods=[12,8,4].map(lag=>priorPeriod(period,lag));
  const rates=periods.map(p=>series.values[p]?.[0]);
  if(!rates.every(finite))return null;
  return {growth:rates.sort((a,b)=>a-b)[1],vintage:periods[0]+' – '+periods[2],model:true};
}

function projectedLevel(series,period,projection){
  const previous=series.levels?.[priorPeriod(period,1)];
  return finite(previous)&&finite(projection?.growth)?previous*(1+projection.growth/100):null;
}

function projectedYoY(series,period,projection){
  if(finite(projection?.yoy))return projection.yoy;
  const level=projectedLevel(series,period,projection),prior=series.levels?.[priorPeriod(period,4)];
  return finite(level)&&finite(prior)&&prior>0?100*(level/prior-1):null;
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

function periodTable(series,annual,inflation,label,expectedPeriod,projection,rowsView){
  const periods=Object.keys(series.values).sort();
  if(expectedPeriod)periods.push(expectedPeriod);
  const scroll=el('div',undefined,'macro-scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label',label+' history, '+(rowsView?'newest to oldest':'oldest to newest'));
  if(rowsView)scroll.classList.add('macro-period-rows');
  const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  table.setAttribute('aria-label',label+' '+(annual?'annual':'quarterly')+' observations');
  function header(row,title,scope,projected=false){
    const th=el('th',title);th.scope=scope;row.append(th);
    if(projected){th.className='macro-projection';th.title=annual?'Full-year estimate':'Quarterly estimate';}
  }
  const measures=[];
  const add=(name,cell)=>measures.push({name,cell});
  const growth=(p,i=0)=>annual?series.values[p]:series.values[p]?.[i];
  const estimate=p=>series.forecast?.values[p];
  add((expectedPeriod?'Level':'Actual level')+(series.unit?' · '+series.unit:''),p=>{
    if(p!==expectedPeriod)return numberCell(series.levels?.[p],series.unit);
    return numberCell(projectedLevel(series,p,projection),series.unit);
  });
  add(annual?'Annual growth':'Quarter-over-quarter growth',p=>rate(p===expectedPeriod?projection?.growth:growth(p),growth(priorPeriod(p,1)),inflation));
  if(!annual)add('Year-over-year growth',p=>rate(p===expectedPeriod?projectedYoY(series,p,projection):growth(p,1),growth(priorPeriod(p,1),1),inflation));
  add(annual?'Previous year’s growth':'Previous quarter’s QoQ growth',p=>rate(growth(priorPeriod(p,1)),undefined,false).textContent);
  add(annual?'Forecast · annual growth':'Forecast · QoQ growth',p=>{
    const value=p===expectedPeriod?projection?.growth:estimate(p)?.[0];
    if(p===expectedPeriod && projection?.model)return '—';
    return rate(value,undefined,false).textContent;
  });
  add('Actual minus forecast',p=>difference(growth(p),estimate(p)?.[0],inflation));
  if(series.forecast||projection)add(projection?.model?'Forecast vintage / model sample':'Forecast vintage',p=>(p===expectedPeriod?projection?.vintage:estimate(p)?.[1])||'—');
  const periodName=p=>p===expectedPeriod?p+'E':p;
  function value(row,measure,period){
    const td=row.insertCell();
    if(period===expectedPeriod)td.className='macro-projection';
    td.append(measure.cell(period));
  }
  if(rowsView){
    header(head,annual?'Year':'Quarter','col');
    for(const measure of measures)header(head,measure.name,'col');
    for(const period of periods.reverse()){
      const row=body.insertRow();
      header(row,periodName(period),'row',period===expectedPeriod);
      for(const measure of measures)value(row,measure,period);
    }
  }else{
    header(head,'Measure','col');
    for(const period of periods)header(head,periodName(period),'col',period===expectedPeriod);
    for(const measure of measures){
      const row=body.insertRow();
      header(row,measure.name,'row');
      for(const period of periods)value(row,measure,period);
    }
  }
  scroll.append(table);
  if(!rowsView)requestAnimationFrame(()=>{scroll.scrollLeft=scroll.scrollWidth;});
  return scroll;
}

function limitPeriodRows(scroll){
  const table=scroll.querySelector('table'),tenth=table.tBodies[0].rows[9];
  // Measure rendered rows so wrapped headings, zoom and native scrollbars all fit.
  function resize(){
    if(!scroll.isConnected){observer.disconnect();return;}
    if(!table.offsetWidth)return;
    const height=tenth.getBoundingClientRect().bottom-table.getBoundingClientRect().top;
    const scrollbar=scroll.offsetHeight-scroll.clientHeight;
    scroll.style.maxHeight=Math.ceil(height+scrollbar)+'px';
  }
  const observer=new ResizeObserver(resize);
  observer.observe(table);
  resize();
  return observer;
}

function measure(box,records,inflation,label,spark){
  const tabs=el('div',undefined,'macro-tabs'),content=el('div',undefined,'macro-measure');
  box.replaceChildren(tabs,content);
  if(!records?.quarterly && !records?.annual){
    content.append(el('p','No observations in the connected sources.','us-muted'));
    return;
  }
  const buttons=new Map(),layout=el('button'),expand=el('button');
  layout.type=expand.type='button';layout.className='macro-layout-toggle';
  const preference='world-rates.period-rows.'+box.closest('details').id;
  let rowsView=false,expanded=false,frequency,observer;
  try{rowsView=localStorage.getItem(preference)==='true';}catch{}
  function display(freq){
    observer?.disconnect();
    if(frequency!==freq)expanded=false;
    frequency=freq;
    const series=records[freq],annual=freq==='annual',period=Object.keys(series.values).sort().at(-1);
    const year=String(new Date().getUTCFullYear());
    const expectedPeriod=annual?(!period || period<year?year:null):upcomingQuarter(period);
    const projection=annual?(series.estimate?.year===expectedPeriod?series.estimate:null):quarterProjection(series,expectedPeriod);
    for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(key===freq));
    content.replaceChildren();
    const summary=el('div',undefined,'macro-reading'),main=el('div'),reading=annual?series.values[period]:series.values[period]?.[1];
    const last=projection?expectedPeriod:period;
    const prev=last?series.values[priorPeriod(last,1)]:null;
    const estimateLabel=annual?'Expected annual growth':projection?.model?'Model estimate · QoQ growth':'Expected QoQ growth';
    main.append(el('small',projection?expectedPeriod+'E · '+estimateLabel:(period||year)+' · '+(annual?'Annual growth':'Year-over-year growth')),
      rate(projection?projection.growth:reading,annual?prev:prev?.[projection?0:1],inflation));
    summary.append(main);
    const points=Array.from({length:period?(annual?5:8):0},(_,i)=>{
      const p=priorPeriod(period,(annual?4:7)-i);
      return {period:p,value:annual?series.values[p]:series.values[p]?.[1]};
    });
    if(points.filter(p=>finite(p.value)).length>=2){
      const fig=el('figure');fig.append(spark(points,label+' growth'),el('figcaption',points[0].period+' – '+period));
      summary.append(fig);
    }
    const scroll=periodTable(series,annual,inflation,label,expectedPeriod,projection,rowsView);
    content.append(summary,scroll);
    layout.textContent=rowsView?'Show periods as columns':'Show periods as rows';
    const count=scroll.querySelector('tbody').rows.length;
    expand.hidden=!rowsView || count<=10;
    expand.textContent=expanded?'Show 10 periods':'Expand full series';
    expand.setAttribute('aria-expanded',String(expanded));
    if(!expand.hidden && !expanded)observer=limitPeriodRows(scroll);
    if(period)content.append(sourceNote(series,period));
    if(expectedPeriod){
      const p=el('p',undefined,'us-muted macro-key');
      if(projection?.model){
        p.textContent=expectedPeriod+'E · Model estimate using the median QoQ growth for this quarter in the previous three years ('+projection.vintage+').';
      }else if(projection){
        const a=el('a',projection.source);a.href=projection.url;
        p.append(expectedPeriod+'E · '+(annual?'Full-year':'Quarterly')+' estimate from ',a,' · '+projection.vintage+'.');
      }else{
        p.textContent=expectedPeriod+'E · '+(annual?'A full-year':'A quarterly')+' estimate is unavailable for this measure.';
      }
      if(projection && finite(series.levels?.[priorPeriod(expectedPeriod,1)]))
        p.append(' The estimated level applies forecast growth to the previous '+(annual?'year':'quarter')+'’s reported level.');
      content.append(p);
    }
    const note=el('p',undefined,'us-muted macro-key');
    if(series.forecast){
      const a=el('a',series.forecast.source);a.href=series.forecast.url;
      note.append(a,annual?' · Historical columns use the prior autumn’s projection for the reporting year. Differences can reflect reporting conventions and revisions.':
        ' · Median from the prior quarter’s survey, converted to quarterly growth. Actuals include later revisions.');
    }else{
      note.append(!annual && records.annual?.forecast?
        'Quarterly forecast unavailable. Select Annual for the IMF projection.':
        'No comparable historical forecast is available for this series.');
    }
    if(series.forecast || !projection)content.append(note);
    content.append(el('p',inflation?'Green indicates slower inflation or a reading below forecast. Red indicates faster inflation or a reading above forecast.':
      'Green indicates expansion or growth above forecast. Red indicates contraction or growth below forecast.','us-muted macro-key'));
  }
  for(const [key,title] of [['quarterly','Quarterly'],['annual','Annual']]){
    const button=el('button',title);button.type='button';button.disabled=!records[key];
    button.onclick=()=>display(key);buttons.set(key,button);tabs.append(button);
  }
  layout.onclick=()=>{
    rowsView=!rowsView;expanded=false;
    try{localStorage.setItem(preference,String(rowsView));}catch{}
    display(frequency);
  };
  expand.onclick=()=>{expanded=!expanded;display(frequency);};
  tabs.append(layout,expand);
  display(records.quarterly?'quarterly':'annual');
}

export function mountQuarterlyMacro(group,slug,spark,country,yieldFeed,disclosure){
  let pending;
  function macroData(){
    if(!pending)pending=fetch('/quarterly-macro/'+encodeURIComponent(slug)+'.json').then(response=>{
      if(!response.ok)throw Error('Quarterly data unavailable');
      return response.json();
    }).catch(error=>{pending=null;throw error;});
    return pending;
  }
  function add(id,label,render){
    const row=disclosure(label,id,'');
    const body=row.lastElementChild;
    body.textContent='Loading observations…';
    function onOpen(){
      if(!row.open)return;
      row.removeEventListener('toggle',onOpen);
      render(body);
    }
    row.addEventListener('toggle',onOpen);
    group.append(row);
  }
  function addMeasure(id,label,key){
    async function render(body){
      try{
        const data=await macroData();
        measure(body,data[key],key!=='gdp',label,spark);
      }catch{
        const retry=el('button','Retry');retry.type='button';retry.onclick=()=>render(body);
        body.replaceChildren('Couldn’t load observations. ',retry);
      }
    }
    add(id,label,render);
  }
  addMeasure('gdp-growth','Real GDP growth','gdp');
  add('gdp-chart','Real and nominal GDP',body=>mountGdpChart(body,slug));
  addMeasure('inflation','Consumer price index (CPI)','cpi');
  addMeasure('consumption-prices',slug==='united-states'?'PCE price index':'Household consumption deflator','consumption');
  add('rate-chart','Real and nominal benchmark rates',body=>mountRateChart(body,slug,country,yieldFeed,macroData));
}
