import {chartTooltip} from './chart-tooltip.js';
const finite=Number.isFinite;
const colors=['#ffb541','#80c9ee','#65dab7'];
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
const precise=new Intl.NumberFormat('en-US',{maximumFractionDigits:3});
function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function svg(name,attrs,text){
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,v] of Object.entries(attrs))node.setAttribute(key,v);
  if(text!==undefined)node.textContent=text;
  return node;
}

export function domesticRates(feed,cpi,today=new Date()){
  const values={},dates={};
  for(const row of feed?.rows||[]){
    const key=Object.keys(row.yields||{}).find(k=>Number(k)===10);
    const nominal=row.yields?.[key],date=row.dates?.[key]||row.date;
    if(!finite(nominal)||!/^\d{4}-\d\d-\d\d$/.test(date))continue;
    const year=Number(date.slice(0,4)),month=Number(date.slice(5,7));
    if(year<today.getUTCFullYear()-6||month%3!==0||Date.UTC(year,month,1)>today.getTime())continue;
    const period=year+'-Q'+month/3;
    if(dates[period] && dates[period]>=date)continue;
    const inflation=cpi?.values?.[period]?.[1];
    const real=finite(inflation)&&inflation>-100 ? 100*((1+nominal/100)/(1+inflation/100)-1):null;
    values[period]=[nominal,real,finite(inflation)?inflation:null];dates[period]=date;
  }
  return {values,dates,unit:'Percent',source:feed?.source,url:feed?.url,
    basis:'Completed quarters. Last reported 10-year sovereign yield in each quarter’s final month. The estimated real yield adjusts it for that quarter’s year-over-year CPI inflation using the Fisher equation.'};
}

function ordinal(p){return p.length===4?Number(p):Number(p.slice(0,4))*4+Number(p.at(-1))-1;}

export function gdpGrowth(series,steps){
  if(!series)return;
  const values={},byPeriod=new Map(Object.entries(series.values).map(([p,v])=>[ordinal(p),v]));
  for(const [p,[nominal,real]] of Object.entries(series.values)){
    const prior=byPeriod.get(ordinal(p)-steps);
    if(!prior||![nominal,real,...prior].every(v=>finite(v)&&v>0))continue;
    const n=nominal/prior[0],r=real/prior[1];
    values[p]=[100*(n-1),100*(r-1),100*(n/r-1)];
  }
  return {...series,unit:'Percent',values,levels:series.values,basis:series.basis+' Deflator inflation is the change in the ratio of nominal GDP to real GDP.'};
}

function rangeControls(all,remember,refresh){
  const bar=element('div',undefined,'mc-range'),presets=element('div',undefined,'mc-tabs');
  const quarterly=all[0].includes('-Q'),last=all.at(-1);
  const from=element('select'),to=element('select'),buttons=new Map();
  function field(label,select){
    const wrapper=element('label',label+' ');
    select.setAttribute('aria-label',label);
    for(const p of all)select.add(new Option(p,p));
    wrapper.append(select);return wrapper;
  }
  const limits=element('div',undefined,'mc-limits');
  limits.append(field('From',from),field('To',to));bar.append(presets,limits);
  function update(start,end,preset){
    from.value=start;to.value=end;
    for(const [label,button] of buttons)button.setAttribute('aria-pressed',String(label===preset));
    Object.assign(remember,{start,end,preset,quarterly});
    refresh(all.filter(p=>p>=start&&p<=end));
  }
  const choices=quarterly?[['1Q',1],['1Y',4],['3Y',12],['5Y',20],['YTD',Number(last.at(-1))]]:
    [['1Y',1],['3Y',3],['5Y',5]];
  for(const [label,count] of [...choices,['All',Infinity]]){
    const b=element('button',label);b.type='button';
    b.onclick=()=>update(all.find(p=>ordinal(p)>=ordinal(last)-count),last,label);
    presets.append(b);buttons.set(label,b);
  }
  from.onchange=()=>update(from.value,to.value<from.value?from.value:to.value,'');
  to.onchange=()=>update(from.value>to.value?to.value:from.value,to.value,'');
  if(remember.quarterly===quarterly && buttons.has(remember.preset))buttons.get(remember.preset).click();
  else if(remember.quarterly===quarterly && remember.start<=last && remember.end>=all[0]){
    const subset=all.filter(p=>p>=remember.start&&p<=remember.end);
    if(subset.length)update(subset[0],subset.at(-1),'');else buttons.get('All').click();
  }else buttons.get('All').click();
  return bar;
}

export function drawChart(host,series,names,title,range={},formatValue){
  const all=Object.keys(series.values).sort();
  let periods=all,shadeIndex=2;
  const percent=series.unit==='Percent',fmt=formatValue || (v=>finite(v)?(percent?v.toFixed(2)+'%':precise.format(v)):'—');
  const time=element('strong'),legend=element('div',undefined,'mc-legend'),readings=[];
  legend.append(time);
  names.forEach((label,i)=>{
    const entry=element('span'),dot=element('i'),amount=element('b');
    dot.style.background=colors[i];entry.append(dot,label+' ',amount);legend.append(entry);readings.push(amount);
  });
  const graph=svg('svg',{role:'group',tabindex:0,'aria-label':title+'. Use left and right arrows to inspect periods.'});
  const note=element('p',undefined,'us-muted macro-key');
  if(series.source){
    const link=element('a',series.source);
    if(series.url)link.href=series.url;
    note.append(link,' · ');
  }
  note.append((series.basis||'')+(series.cached?' Saved observations.':''));
  const gap=element('span'),shade=element('select'),shadeLabel=element('label','Shade ');
  if(names.length===3){
    for(const i of [2,1])shade.add(new Option(names[0]+' − '+names[i],String(i)));
    shade.setAttribute('aria-label','Shade');shadeLabel.append(shade);legend.append(gap);
    shade.onchange=()=>{shadeIndex=Number(shade.value);draw();};
  }
  host.replaceChildren(element('small',series.unit,'us-muted'),legend,graph);
  if(note.textContent)host.append(note);
  let selected=periods.length-1,updateCursor=()=>{},xFromPeriod,left,right;
  function show(index){
    selected=Math.max(0,Math.min(periods.length-1,index));
    const p=periods[selected];
    time.textContent=p;
    readings.forEach((r,i)=>{
      r.textContent=fmt(series.values[p][i]);
      const signal=series.signals?.[p];
      if(signal){
        r.className=signal.tone;
        r.title=signal.description;
        if(signal.symbol)r.append(' '+signal.symbol);
      }
    });
    if(names.length===3){
      const [nominal]=series.values[p],other=series.values[p][shadeIndex];
      gap.textContent='Shaded gap '+(finite(nominal)&&finite(other)?(nominal-other).toFixed(2)+' pp':'—');
    }
    updateCursor(p);
  }
  function draw(){
    const width=Math.max(240,Math.round(graph.getBoundingClientRect().width)),height=208;
    graph.setAttribute('viewBox','0 0 '+width+' '+height);
    left=65;right=width-25;
    const first=ordinal(periods[0]),last=ordinal(periods.at(-1));
    const ys=periods.flatMap(p=>series.values[p]).filter(finite);
    const min=Math.min(...ys),max=Math.max(...ys),pad=(max-min)*.08||Math.abs(max)*.05||1;
    const lo=min-pad,hi=max+pad,y=v=>164-148*(v-lo)/(hi-lo);
    xFromPeriod=p=>first===last?(left+right)/2:left+(right-left)*(ordinal(p)-first)/(last-first);
    graph.replaceChildren();
    for(let i=0;i<=4;i++){
      const v=lo+(hi-lo)*i/4,py=y(v);
      graph.append(svg('line',{x1:left,x2:right,y1:py,y2:py,stroke:'var(--line)'}),
        svg('text',{x:left-8,y:py+4,'text-anchor':'end'},percent?v.toFixed(1)+'%':v && Math.abs(v)<0.01?v.toPrecision(2):compact.format(v)));
    }
    if(names.length===1 && lo<0 && hi>0){
      graph.append(svg('line',{x1:left,x2:right,y1:y(0),y2:y(0),stroke:'var(--muted)','stroke-dasharray':'3 4'}));
    }
    const count=Math.min(periods.length,Math.max(2,Math.floor((right-left)/95)));
    for(let i=0;i<count;i++){
      const p=periods[Math.round((periods.length-1)*i/Math.max(1,count-1))];
      graph.append(svg('text',{x:xFromPeriod(p),y:191,'text-anchor':count===1?'middle':i===0?'start':i===count-1?'end':'middle'},p));
    }
    if(names.length===3){
      // Each polygon spans two adjacent observations, so gaps stay empty.
      for(let i=1;i<periods.length;i++){
        const a=periods[i-1],b=periods[i],v=series.values[a],w=series.values[b];
        if(ordinal(b)-ordinal(a)!==1||![v[0],v[shadeIndex],w[0],w[shadeIndex]].every(finite))continue;
        const x=xFromPeriod(a),xx=xFromPeriod(b);
        graph.append(svg('polygon',{points:[[x,y(v[0])],[xx,y(w[0])],[xx,y(w[shadeIndex])],[x,y(v[shadeIndex])]].map(point=>point.join(',')).join(' '),
          fill:colors[shadeIndex],opacity:.18,'fill-rule':'evenodd'}));
      }
    }
    names.forEach((label,index)=>{
      let path='',prev;
      for(const p of periods){
        const n=series.values[p][index];
        if(!finite(n))continue;
        const x=xFromPeriod(p),py=y(n);
        path+=(ordinal(p)===prev+1?'L':'M')+x+' '+py+' ';
        const signal=series.signals?.[p];
        const point=svg('circle',{cx:x,cy:py,r:signal?3:2.3,fill:signal?'currentColor':colors[index]});
        if(signal)point.setAttribute('class',signal.tone);
        graph.append(point);
        prev=ordinal(p);
      }
      graph.append(svg('path',{d:path,fill:'none',stroke:colors[index],'stroke-width':2,'stroke-dasharray':['none','6 3','2 3'][index]}));
    });
    const cursor=svg('line',{y1:12,y2:166,stroke:'var(--muted)','stroke-dasharray':'2 4'});
    const markers=names.map((_,i)=>svg('circle',{r:4,fill:colors[i],stroke:'var(--card)','stroke-width':1.5,'pointer-events':'none'}));
    graph.append(cursor,...markers);
    updateCursor=p=>{
      const x=xFromPeriod(p);
      cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);
      markers.forEach((dot,i)=>{
        const v=series.values[p][i];
        const signal=series.signals?.[p];
        if(signal){dot.setAttribute('class',signal.tone);dot.setAttribute('fill','currentColor');}
        dot.setAttribute('visibility',finite(v)?'visible':'hidden');
        if(finite(v)){dot.setAttribute('cx',x);dot.setAttribute('cy',y(v));}
      });
    };
    show(selected);
  }
  const tip=chartTooltip(graph);
  function inspect(event){
    const p=periods[selected],v=series.values[p];
    const signal=series.signals?.[p];
    const rows=names.map((name,i)=>signal
      ? [name,readings[i].textContent,getComputedStyle(readings[i]).color,signal.description]
      : [name,fmt(v[i]),colors[i]]);
    if(names.length===3)rows.push(['Shaded gap',finite(v[0])&&finite(v[shadeIndex])?(v[0]-v[shadeIndex]).toFixed(2)+' pp':'—',colors[shadeIndex]]);
    const screen=new DOMPoint(xFromPeriod(p),68).matrixTransform(graph.getScreenCTM());
    tip.show(p,rows,event||{clientX:screen.x,clientY:screen.y});
  }
  graph.onpointermove=graph.onpointerdown=e=>{
    const matrix=graph.getScreenCTM();if(!matrix)return;
    const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
    let closest=0;
    periods.forEach((p,i)=>{if(Math.abs(xFromPeriod(p)-x)<Math.abs(xFromPeriod(periods[closest])-x))closest=i;});
    show(closest);inspect(e);
  };
  graph.onfocus=()=>inspect();
  graph.onblur=graph.onpointercancel=graph.onpointerleave=()=>{tip.hide();show(periods.length-1);};
  graph.onkeydown=e=>{
    if(e.key==='Escape'){tip.hide();show(periods.length-1);return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();show(e.key==='Home'?0:e.key==='End'?periods.length-1:selected+(e.key==='ArrowLeft'?-1:1));inspect();
  };
  const total=element('p',undefined,'mc-range-result us-muted');
  const bar=rangeControls(all,range,subset=>{
    periods=subset;selected=periods.length-1;draw();
    const start=periods[0],end=periods.at(-1);
    total.hidden=names.length===1 || start===end;
    if(total.hidden)return;
    const data=series.levels||series.values,isGDP=!!series.levels||!percent;
    const changes=names.slice(0,2).map((name,i)=>{
      const a=data[start][i],b=data[end][i];
      if(!finite(a)||!finite(b)||(isGDP && a<=0))return name.replace(' growth','')+' —';
      const delta=isGDP?100*(b/a-1):b-a;
      return name.replace(' growth','')+' '+(delta>0?'+':'')+delta.toFixed(2)+(isGDP?'%':' pp');
    });
    total.textContent=start+' to '+end+' · '+changes.join(' · ');
  });
  if(names.length===3)bar.append(shadeLabel);
  graph.after(bar,total);
  const observer=new ResizeObserver(()=>{if(graph.isConnected)draw();else observer.disconnect();});
  observer.observe(graph);
  return ()=>{observer.disconnect();tip.hide();};
}

function renderOptions(host,options,labels,title,empty){
  const tabs=element('div',undefined,'mc-tabs'),body=element('div',undefined,'mc-chart');
  host.replaceChildren(tabs,body);
  const available=options.filter(o=>Object.keys(o.series?.values||{}).length);
  if(!available.length){body.append(element('p',empty,'us-muted'));return;}
  const range={};
  function select(option){
    for(const o of options)o.button.setAttribute('aria-pressed',String(o===option));
    drawChart(body,option.series,option.names||labels,title,range);
  }
  for(const o of options){
    o.button=element('button',o.label);o.button.type='button';o.button.disabled=!available.includes(o);
    o.button.onclick=()=>select(o);tabs.append(o.button);
  }
  select(available[0]);
}

async function read(path){
  const r=await fetch('/macro-comparisons/'+path+'.json');
  if(!r.ok)throw Error('Data request failed');
  return r.json();
}
function retry(host,action){
  const button=element('button','Retry');button.type='button';button.onclick=action;
  host.replaceChildren('Couldn’t load chart data. ',button);
}
export async function mountGdpChart(gdpHost,load){
  try{
    const data=await load();
    const names=['Nominal GDP growth','Real GDP growth','GDP-deflator inflation'];
    renderOptions(gdpHost,[
      {label:'Quarterly YoY',series:gdpGrowth(data.quarterly,4),names},
      {label:'QoQ · single quarter',series:gdpGrowth(data.quarterly,1),names},
      {label:'Annual YoY',series:gdpGrowth(data.annual,1),names},
      {label:'Quarterly levels',series:data.quarterly},{label:'Annual levels',series:data.annual}
    ],['Nominal GDP','Real GDP'],'Real and nominal GDP','No matched current- and constant-price GDP levels are available.');
  }catch{retry(gdpHost,()=>mountGdpChart(gdpHost,load));}
}
export async function mountRateChart(rateHost,slug,country,feed,macroData){
  const reload=()=>mountRateChart(rateHost,slug,country,feed,macroData);
  const [usd,macro]=await Promise.allSettled([read('usd-benchmark'),macroData()]);
  try{
    const options=[];
    if(slug!=='united-states'){
      const local=domesticRates(feed,macro.value?.cpi?.quarterly);
      options.push({label:country+' sovereign',series:local,names:['Nominal 10Y','Real 10Y estimate','CPI inflation (YoY)']});
    }
    const benchmark=usd.value && {...usd.value,
      basis:usd.value.basis+' The 10-year breakeven is the nominal Treasury yield less the real TIPS yield.',
      values:Object.fromEntries(Object.entries(usd.value.values).map(([p,[n,r]])=>[p,[n,r,finite(n)&&finite(r)?n-r:null]]))};
    options.push({label:'USD risk-free benchmark',series:benchmark});
    renderOptions(rateHost,options,['Nominal Treasury 10Y','Real TIPS 10Y','10Y breakeven inflation'],'10-year benchmark rates','No benchmark observations are available.');
    if(usd.status==='rejected'||macro.status==='rejected'){
      const button=element('button','Retry missing data');button.type='button';button.onclick=reload;rateHost.append(button);
    }
  }catch{retry(rateHost,reload);}
}
