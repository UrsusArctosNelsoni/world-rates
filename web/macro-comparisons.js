const finite=Number.isFinite;
const colors=['#ffb541','#80c9ee'];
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
    values[period]=[nominal,real];dates[period]=date;
  }
  return {values,dates,unit:'Percent',source:feed?.source,url:feed?.url,
    basis:'Completed quarters. Last reported 10-year sovereign yield in each quarter’s final month. The estimated real yield adjusts it for that quarter’s year-over-year CPI inflation using the Fisher equation.'};
}

function ordinal(p){return p.length===4?Number(p):Number(p.slice(0,4))*4+Number(p.at(-1))-1;}

function drawChart(host,series,names,title){
  const periods=Object.keys(series.values).sort(),first=ordinal(periods[0]),last=ordinal(periods.at(-1));
  const percent=series.unit==='Percent',fmt=v=>finite(v)?(percent?v.toFixed(2)+'%':precise.format(v)):'—';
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
  note.append(series.basis+(series.cached?' Saved observations.':''));
  host.replaceChildren(element('small',series.unit,'us-muted'),legend,graph,note);
  let selected=periods.length-1,updateCursor=()=>{},xFromPeriod,left,right;
  function show(index){
    selected=Math.max(0,Math.min(periods.length-1,index));
    const p=periods[selected];
    time.textContent=p;
    readings.forEach((r,i)=>{r.textContent=fmt(series.values[p][i]);});
    updateCursor(p);
  }
  function draw(){
    const width=Math.max(240,Math.round(graph.getBoundingClientRect().width)),height=208;
    graph.setAttribute('viewBox','0 0 '+width+' '+height);
    left=65;right=width-25;
    const ys=Object.values(series.values).flat().filter(finite);
    const min=Math.min(...ys),max=Math.max(...ys),pad=(max-min)*.08||Math.abs(max)*.05||1;
    const lo=min-pad,hi=max+pad,y=v=>164-148*(v-lo)/(hi-lo);
    xFromPeriod=p=>first===last?(left+right)/2:left+(right-left)*(ordinal(p)-first)/(last-first);
    graph.replaceChildren();
    for(let i=0;i<=4;i++){
      const v=lo+(hi-lo)*i/4,py=y(v);
      graph.append(svg('line',{x1:left,x2:right,y1:py,y2:py,stroke:'var(--line)'}),
        svg('text',{x:left-8,y:py+4,'text-anchor':'end'},percent?v.toFixed(1)+'%':compact.format(v)));
    }
    const count=Math.min(periods.length,Math.max(2,Math.floor((right-left)/95)));
    for(let i=0;i<count;i++){
      const p=periods[Math.round((periods.length-1)*i/Math.max(1,count-1))];
      graph.append(svg('text',{x:xFromPeriod(p),y:191,'text-anchor':count===1?'middle':i===0?'start':i===count-1?'end':'middle'},p));
    }
    names.forEach((label,index)=>{
      let path='',prev;
      for(const p of periods){
        const n=series.values[p][index];
        if(!finite(n))continue;
        const x=xFromPeriod(p),py=y(n);
        path+=(ordinal(p)===prev+1?'L':'M')+x+' '+py+' ';
        graph.append(svg('circle',{cx:x,cy:py,r:2.3,fill:colors[index]}));
        prev=ordinal(p);
      }
      graph.append(svg('path',{d:path,fill:'none',stroke:colors[index],'stroke-width':2,'stroke-dasharray':index?'6 3':'none'}));
    });
    const cursor=svg('line',{y1:12,y2:166,stroke:'var(--muted)','stroke-dasharray':'2 4'});
    graph.append(cursor);
    updateCursor=p=>{cursor.setAttribute('x1',xFromPeriod(p));cursor.setAttribute('x2',xFromPeriod(p));};
    show(selected);
  }
  graph.onpointermove=e=>{
    const matrix=graph.getScreenCTM();if(!matrix)return;
    const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
    let closest=0;
    periods.forEach((p,i)=>{if(Math.abs(xFromPeriod(p)-x)<Math.abs(xFromPeriod(periods[closest])-x))closest=i;});
    show(closest);
  };
  graph.onpointerleave=()=>show(periods.length-1);
  graph.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();show(e.key==='Home'?0:e.key==='End'?periods.length-1:selected+(e.key==='ArrowLeft'?-1:1));
  };
  draw();
  const observer=new ResizeObserver(()=>{if(graph.isConnected)draw();else observer.disconnect();});
  observer.observe(graph);
}

function renderOptions(host,options,labels,title,empty){
  const tabs=element('div',undefined,'mc-tabs'),body=element('div',undefined,'mc-chart');
  host.replaceChildren(tabs,body);
  const available=options.filter(o=>Object.keys(o.series?.values||{}).length);
  if(!available.length){body.append(element('p',empty,'us-muted'));return;}
  function select(option){
    for(const o of options)o.button.setAttribute('aria-pressed',String(o===option));
    drawChart(body,option.series,option.names||labels,title);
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
export async function mountGdpChart(gdpHost,slug){
  try{
    const data=await read(encodeURIComponent(slug));
    renderOptions(gdpHost,[{label:'Quarterly',series:data.quarterly},{label:'Annual',series:data.annual}],
      ['Nominal GDP','Real GDP'],'Real and nominal GDP','No matched current- and constant-price GDP levels are available.');
  }catch{retry(gdpHost,()=>mountGdpChart(gdpHost,slug));}
}
export async function mountRateChart(rateHost,slug,country,feed,macroData){
  const reload=()=>mountRateChart(rateHost,slug,country,feed,macroData);
  const [usd,macro]=await Promise.allSettled([read('usd-benchmark'),macroData()]);
  try{
    const options=[];
    if(slug!=='united-states'){
      const local=domesticRates(feed,macro.value?.cpi?.quarterly);
      options.push({label:country+' sovereign',series:local,names:['Nominal 10Y','Real 10Y estimate']});
    }
    options.push({label:'USD risk-free benchmark',series:usd.value});
    renderOptions(rateHost,options,['Nominal Treasury 10Y','Real TIPS 10Y'],'10-year benchmark rates','No benchmark observations are available.');
    if(usd.status==='rejected'||macro.status==='rejected'){
      const button=element('button','Retry missing data');button.type='button';button.onclick=reload;rateHost.append(button);
    }
  }catch{retry(rateHost,reload);}
}
