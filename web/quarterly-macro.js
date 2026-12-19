import {gdpGrowth,mountGdpChart,mountRateChart} from './macro-comparisons.js';
const finite=Number.isFinite;

function el(tag,text,className){
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  if(className)item.className=className;
  return item;
}

function priorPeriod(period,steps){
  if(period.length===4)return String(Number(period)-steps);
  if(/^\d{4}-\d{2}$/.test(period)){
    const d=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5))-1-steps));
    return d.toISOString().slice(0,7);
  }
  const n=Number(period.slice(0,4))*4+Number(period.at(-1))-1-steps;
  return Math.floor(n/4)+'-Q'+(n%4+1);
}

export function upcomingQuarter(last,today=new Date()){
  const current=today.getUTCFullYear()+'-Q'+(1+Math.floor(today.getUTCMonth()/3));
  const next=last && priorPeriod(last,-1);
  return next && next>current?next:current;
}

export function surveyProjection(series,period){
  const survey=series.consensus?.values?.[period];
  return finite(survey?.[0])?{growth:survey[0],vintage:survey[1],source:series.consensus.source,url:series.consensus.url}:null;
}

// History and SPF forecasts are stored as single-quarter changes. Calendar
// observations already use their publisher's units and must pass through unchanged.
function annualizedGrowth(qoq){
  return finite(qoq) ? 100 * Math.expm1(4 * Math.log1p(qoq/100)) : null;
}

function seasonallyAdjusted(series){
  return series.feed==='us_gdp' || /^seasonally adjusted\b/i.test(series.basis||'');
}

function headlineGdpHistory(series){
  const values=Object.fromEntries(Object.entries(series.values).map(([p,[qoq,yoy]])=>
    [p,[annualizedGrowth(qoq),yoy]]));
  const consensus=series.consensus && {...series.consensus,values:Object.fromEntries(
    Object.entries(series.consensus.values).map(([p,[qoq,vintage]])=>[p,[annualizedGrowth(qoq),vintage]]))};
  return {...series,values,consensus};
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
  const end=Date.UTC(+period.slice(0,4),period.length===4?12:period.includes('Q')?3*Number(period.at(-1)):Number(period.slice(5)),0);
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

function periodTable(series,freq,inflation,label,expectedPeriod,rowsView,headline){
  const annual=freq==='annual',monthly=freq==='monthly';
  const periods=Object.keys(series.values).sort();
  if(expectedPeriod)periods.push(expectedPeriod);
  const measures=[];
  const add=(name,cell)=>measures.push({name,cell});
  const growth=(p,i=0)=>annual?series.values[p]:series.values[p]?.[i];
  const estimate=p=>series.consensus?.values?.[p];
  add('Actual level'+(series.unit?' · '+series.unit:''),p=>numberCell(series.levels?.[p],series.unit));
  add(annual?'Actual · annual growth':monthly?'Actual · MoM growth':headline?'Actual · annualized QoQ':'Actual · QoQ growth',p=>rate(growth(p),growth(priorPeriod(p,1)),inflation));
  if(!annual)add('Year-over-year growth',p=>rate(growth(p,1),growth(priorPeriod(p,1),1),inflation));
  add(headline?'Forecast · SPF median (annualized)':'Forecast · consensus',p=>rate(estimate(p)?.[0],undefined,false).textContent);
  add('Previous',p=>rate(growth(priorPeriod(p,1)),undefined,false).textContent);
  add('Actual minus forecast',p=>difference(growth(p),estimate(p)?.[0],inflation));
  if(series.consensus)add('Survey vintage',p=>estimate(p)?.[1]||'—');
  return renderTable(periods,measures,label,annual?'Year':monthly?'Month':'Quarter',rowsView,expectedPeriod,
    p=>p===expectedPeriod?p+'E':p);
}

function releaseTable(series,inflation,rowsView,usGdp){
  const {rows,title}=series;
  const keys=Object.keys(rows).sort((a,b)=>rows[a].time.localeCompare(rows[b].time)||Number(a)-Number(b));
  const pct=n=>usGdp && finite(n)?(n>0?'+':'')+n.toFixed(1)+'%':rate(n,undefined,false).textContent;
  const measures=[
    {name:'Period',cell:k=>rows[k].period||'—'},
    {name:'Time (UTC)',cell:k=>rows[k].time.slice(11,16)},
    {name:'Actual',cell:k=>{
      const {actual,forecast}=rows[k];
      const cell=el('span',pct(actual));
      if(finite(actual)&&finite(forecast))cell.className=difference(actual,forecast,inflation).className;
      return cell;
    }},
    {name:'Forecast · consensus',cell:k=>pct(rows[k].forecast)},
    {name:'Previous',cell:k=>pct(rows[k].previous)},
    {name:'Actual minus forecast',cell:k=>difference(rows[k].actual,rows[k].forecast,inflation)}
  ];
  return renderTable(keys,measures,title,'Release date',rowsView,null,k=>rows[k].time.slice(0,10));
}

function renderTable(periods,measures,label,heading,rowsView,expectedPeriod,periodName){
  const scroll=el('div',undefined,'macro-scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label',label+' history, '+(rowsView?'newest to oldest':'oldest to newest'));
  if(rowsView)scroll.classList.add('macro-period-rows');
  const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  table.setAttribute('aria-label',label);
  function header(row,title,scope,projected=false){
    const th=el('th',title);th.scope=scope;row.append(th);
    if(projected){th.className='macro-projection';th.title='Expected period';}
  }
  function value(row,measure,period){
    const td=row.insertCell();
    if(period===expectedPeriod)td.className='macro-projection';
    td.append(measure.cell(period));
  }
  if(rowsView){
    header(head,heading,'col');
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

function measure(box,records,inflation,label,spark,usGdp){
  const tabs=el('div',undefined,'macro-tabs'),content=el('div',undefined,'macro-measure');
  box.replaceChildren(tabs,content);
  if(!records?.quarterly && !records?.annual && !records?.monthly){
    content.append(el('p','No observations in the connected sources.','us-muted'));
    return;
  }
  const buttons=new Map(),layout=el('button'),expand=el('button');
  layout.type=expand.type='button';layout.className='macro-layout-toggle';
  const preference='world-rates.period-rows.'+box.closest('details').id;
  let rowsView=true,expanded=false,frequency,observer;
  try{rowsView=localStorage.getItem(preference)!=='false';}catch{}
  function display(freq){
    observer?.disconnect();
    if(frequency!==freq)expanded=false;
    frequency=freq;
    const calendarView=freq.endsWith('Releases');
    const original=records[freq.replace('Releases','')],annual=freq==='annual',monthly=freq==='monthly';
    const headline=usGdp && freq==='quarterly' && seasonallyAdjusted(original);
    const series=headline?headlineGdpHistory(original):original;
    const period=Object.keys(series.values).sort().at(-1);
    const year=String(new Date().getUTCFullYear());
    const expectedPeriod=annual?(!period || period<year?year:null):monthly||calendarView?null:upcomingQuarter(period);
    const projection=surveyProjection(series,expectedPeriod);
    for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(key===freq));
    content.replaceChildren();
    let scroll;
    if(calendarView){
      const calendar=series.calendar;
      const description=usGdp?'U.S. real GDP growth · seasonally adjusted annual rate (SAAR)':calendar.title;
      content.append(el('p',description,'us-muted macro-source'));
      if(usGdp){
        content.append(el('p','Each release compares the BEA reading with the market forecast for that release date. Several releases can cover the same quarter as GDP is revised.','us-muted macro-key'));
      }
      scroll=releaseTable(calendar,inflation,rowsView,usGdp);
      content.append(scroll);
      const p=el('p',undefined,'us-muted macro-source');
      const link=el('a','Investing.com economic calendar');link.href=calendar.url;
      p.append(link,' · Previous is the prior reading shown for that release, including revisions. A dash means the figure was unavailable.');
      content.append(p);
    }else{
      const summary=el('div',undefined,'macro-reading'),main=el('div');
      const actualLabel=annual?'Annual growth':monthly?'Month-over-month growth':headline?'Annualized QoQ growth':'Year-over-year growth';
      const actualAt=p=>annual?series.values[p]:series.values[p]?.[monthly || headline?0:1];
      const reading=actualAt(period);
      const last=projection?expectedPeriod:period;
      const prev=last?series.values[priorPeriod(last,1)]:null;
      const estimateLabel=annual?'Expected annual growth':headline?'SPF median forecast · annualized QoQ':'Expected QoQ growth';
      main.append(el('small',projection?expectedPeriod+'E · '+estimateLabel:(period||year)+' · '+actualLabel),
        rate(projection?projection.growth:reading,annual?prev:prev?.[projection||monthly?0:1],inflation));
      summary.append(main);
      const points=Array.from({length:period?(annual?5:8):0},(_,i)=>{
        const p=priorPeriod(period,(annual?4:7)-i);
        return {period:p,value:actualAt(p)};
      });
      if(points.filter(p=>finite(p.value)).length>=2){
        const fig=el('figure');fig.append(spark(points,label+' · '+actualLabel),el('figcaption',points[0].period+' – '+period));
        summary.append(fig);
      }
      scroll=periodTable(series,freq,inflation,label,expectedPeriod,rowsView,headline);
      content.append(summary,scroll);
      if(headline){
        const note=el('p',undefined,'us-muted macro-key'),link=el('a','BEA methodology');
        link.href='https://www.bea.gov/help/faq/122';
        note.append('U.S. headline growth compounds one quarter of inflation-adjusted growth over four quarters. Year-over-year growth compares with the same quarter a year earlier. ',link);
        content.append(note);
      }
      if(period)content.append(sourceNote(series,period));
      if(expectedPeriod){
        const p=el('p',undefined,'us-muted macro-key');
        if(projection){
          const a=el('a',projection.source);a.href=projection.url;
          p.append(expectedPeriod+'E · '+(annual?'Full-year':'Quarterly')+' estimate from ',a,' · '+projection.vintage+'.');
        }else{
          p.textContent=expectedPeriod+'E · '+(annual?'A full-year':'A quarterly')+' estimate is unavailable for this measure.';
        }
        content.append(p);
      }
      const note=el('p',undefined,'us-muted macro-key');
      if(series.consensus){
        const a=el('a',series.consensus.source);a.href=series.consensus.url;
        note.append(headline?'Prior-quarter survey median from ':'Consensus from ',a,'. Previous is the preceding reported period. Actuals may include revisions.');
        if(headline && series.calendar)note.append(' See Headline releases for the market forecast at each release date.');
      }else{
        note.textContent='No matching economist consensus for this series. Previous is the preceding reported period.';
      }
      content.append(note);
      content.append(el('p',inflation?'Green indicates slower inflation or a reading below forecast. Red indicates faster inflation or a reading above forecast.':
        'Green indicates expansion or growth above forecast. Red indicates contraction or growth below forecast.','us-muted macro-key'));
    }
    layout.textContent=rowsView?'Show periods as columns':'Show periods as rows';
    const count=scroll.querySelector('tbody').rows.length;
    expand.hidden=!rowsView || count<=10;
    expand.textContent=expanded?'Show 10 periods':'Expand full series';
    expand.setAttribute('aria-expanded',String(expanded));
    if(!expand.hidden && !expanded)observer=limitPeriodRows(scroll);
  }
  const choices=[];
  if(records.monthly?.calendar)choices.push(['monthlyReleases','Monthly']);
  if(Object.keys(records.monthly?.values||{}).length)choices.push(['monthly',records.monthly.calendar?'Monthly history':'Monthly']);
  const headlineCalendar=usGdp && Object.keys(records.quarterly?.calendar?.rows||{}).length>0;
  if(headlineCalendar)choices.push(['quarterlyReleases','Headline releases']);
  if(records.quarterly || records.annual)choices.push(['quarterly',headlineCalendar?'Quarterly history':'Quarterly'],['annual','Annual']);
  if(!headlineCalendar && records.quarterly?.calendar)choices.push(['quarterlyReleases','Quarterly releases']);
  for(const [key,title] of choices){
    const button=el('button',title);button.type='button';button.disabled=!records[key.replace('Releases','')];
    button.onclick=()=>display(key);buttons.set(key,button);tabs.append(button);
  }
  layout.onclick=()=>{
    rowsView=!rowsView;expanded=false;
    try{localStorage.setItem(preference,String(rowsView));}catch{}
    display(frequency);
  };
  expand.onclick=()=>{expanded=!expanded;display(frequency);};
  tabs.append(layout,expand);
  display(headlineCalendar?'quarterlyReleases':records.quarterly?'quarterly':records.monthly?choices[0][0]:'annual');
}

const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// Compare reference periods, since a revision released today can describe an older quarter.
export function latestMacroReading(records,slug,metric){
  let latest;
  function consider(year,month,period,value,basis,source){
    const end=year*12+month;
    if(finite(value) && (!latest || end>latest.end))latest={end,period,value,basis,source};
  }
  for(const frequency of ['monthly','quarterly','annual']){
    const series=records?.[frequency];
    if(!series)continue;
    for(const [period,rates] of Object.entries(series.values||{})){
      const year=Number(period.slice(0,4));
      if(frequency==='annual'){
        consider(year,12,period,rates,'annual',series.source);
      }else{
        const monthly=frequency==='monthly';
        const month=monthly?Number(period.slice(5)):3*Number(period.at(-1));
        const label=monthly?months[month-1]+' '+year:'Q'+period.at(-1)+' '+year;
        if(frequency==='quarterly' && metric==='gdp' && slug==='united-states' && seasonallyAdjusted(series) && finite(rates?.[0])){
          consider(year,month,label,annualizedGrowth(rates[0]),'QoQ ann.',series.source);
          continue;
        }
        const yoy=finite(rates?.[1]);
        consider(year,month,label,yoy?rates[1]:rates?.[0],yoy?'YoY':monthly?'MoM':'QoQ',series.source);
      }
    }
    const releases=Object.values(series.calendar?.rows||{}).filter(r=>finite(r.actual)).sort((a,b)=>b.time.localeCompare(a.time));
    for(const row of releases){
      const monthly=frequency==='monthly';
      const month=monthly?months.indexOf(row.period)+1:/^Q[1-4]$/.test(row.period)?Number(row.period[1])*3:0;
      if(!month)continue;
      const year=Number(row.time.slice(0,4))-(month>Number(row.time.slice(5,7))?1:0);
      const basis=monthly?'MoM':['united-states','israel'].includes(slug)?'QoQ ann.':'QoQ';
      consider(year,month,row.period+' '+year,row.actual,basis,series.calendar.title);
    }
  }
  return latest;
}

export function nominalGdpReading(data){
  const records={};
  if(data.quarterly){
    const yoy=gdpGrowth(data.quarterly,4).values,qoq=gdpGrowth(data.quarterly,1).values;
    const values={};
    for(const p of Object.keys(data.quarterly.values))values[p]=[qoq[p]?.[0],yoy[p]?.[0]];
    records.quarterly={source:data.quarterly.source,values};
  }
  if(data.annual){
    const growth=gdpGrowth(data.annual,1).values;
    records.annual={source:data.annual.source,values:Object.fromEntries(Object.entries(growth).map(([p,row])=>[p,row[0]]))};
  }
  return latestMacroReading(records);
}

// Use release timestamps, since a CPI month or GDP quarter is only a reference period.
export function calendarRelease(records,now=Date.now()){
  let upcoming=null,published=null;
  for(const slots of Object.values(records)){
    for(const {calendar} of Object.values(slots)){
      if(!calendar?.title || !calendar.url)continue;
      for(const row of Object.values(calendar.rows || {})){
        const at=Date.parse(row.time);
        const event={at,time:row.time,title:calendar.title,url:calendar.url};
        if(at>now && !finite(row.actual) && (!upcoming || at<upcoming.at))upcoming=event;
        if(at<=now && finite(row.actual) && (!published || at>published.at))published=event;
      }
    }
  }
  return upcoming?{...upcoming,label:'Next economic release'}:published?{...published,label:'Latest economic release'}:null;
}

export function countryMacroLoader(slug,directory='quarterly-macro'){
  let pending;
  return function macroData(){
    if(!pending)pending=fetch('/'+directory+'/'+encodeURIComponent(slug)+'.json').then(response=>{
      if(!response.ok)throw Error('Macro data unavailable');
      return response.json();
    }).catch(error=>{pending=null;throw error;});
    return pending;
  };
}

export function mountQuarterlyMacro(group,slug,spark,country,yieldFeed,disclosure,macroData,gdpData){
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
        measure(body,data[key],key!=='gdp',label,spark,key==='gdp' && slug==='united-states');
      }catch{
        const retry=el('button','Retry');retry.type='button';retry.onclick=()=>render(body);
        body.replaceChildren('Couldn’t load observations. ',retry);
      }
    }
    add(id,label,render);
  }
  addMeasure('gdp-growth','Real GDP growth','gdp');
  add('gdp-chart','Real and nominal GDP',body=>mountGdpChart(body,gdpData));
  addMeasure('inflation','Consumer price index (CPI)','cpi');
  addMeasure('consumption-prices',slug==='united-states'?'PCE price index':'Household consumption deflator','consumption');
  if(slug==='united-states')addMeasure('core-ppi','Core producer price index (PPI)','core_ppi');
  add('rate-chart','Real and nominal benchmark rates',body=>mountRateChart(body,slug,country,yieldFeed,macroData));
}
