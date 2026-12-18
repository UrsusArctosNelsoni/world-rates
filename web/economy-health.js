import {countryCode,prependCountryFlag} from './country-flags.js';
import {bindMark,chartTooltip} from './chart-tooltip.js';
import {currentMonitorScore,displayMonitorScore} from './economic-period.js';
import {healthDial,healthDialColor,pressureBand} from './health-dial.js';

const labels=['Weak','Soft','Mixed','Firm','Strong'];
const number=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt=v=>Number.isFinite(v)?number.format(v):'—';
const signed=v=>Number.isFinite(v)?(v>0?'+':'')+fmt(v):'—';
const tone=v=>v>0?'positive':v<0?'negative':'';
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function link(label,url){
  if(!url)return el('span',label);
  const a=el('a',label);a.href=url;return a;
}
function svgNode(tag,attrs){
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
  return n;
}
function lag(q,n){
  const i=Number(q.slice(0,4))*4+Number(q.at(-1))-1-n;
  return Math.floor(i/4)+'-Q'+(i%4+1);
}
function usable(q,days){
  const end=Date.UTC(+q.slice(0,4),3*Number(q.at(-1)),0);
  return Date.now()-end<(days+1)*86400000;
}
function change(c,q,n){
  const a=c.history[q]?.score,b=c.history[lag(q,n)]?.score;
  return Number.isFinite(a)&&Number.isFinite(b)?a-b:null;
}
function comparisonTable(points,plot,q){
  const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  const plotted=new Set(plot);
  const rows=points.map(p=>{
    const rated=Number.isFinite(p.score);
    const quarter=rated?change(p.c,q,1):null,year=rated?p.dy:null;
    const gdpYear=p.c.gdpYear?Number(p.c.gdpYear):null;
    const name=link(p.c.name,p.href);prependCountryFlag(name,p.c.name);
    const tr=body.insertRow();
    for(const value of [name,rated?fmt(p.score):'Insufficient current data',
      el('span',signed(quarter),tone(quarter)),el('span',signed(year),tone(year)),p.c.gdpYear||'—']){
      tr.insertCell().append(value);
    }
    return {tr,group:plotted.has(p)?0:rated?1:2,values:[p.c.name,rated?p.score:null,quarter,year,gdpYear]};
  });
  const names=new Intl.Collator('en',{sensitivity:'base'});
  function sort(column,ascending,initial=false){
    for(const th of head.cells)th.removeAttribute('aria-sort');
    if(!initial)head.cells[column].setAttribute('aria-sort',ascending?'ascending':'descending');
    rows.sort((a,b)=>{
      if((initial||column!==0)&&a.group!==b.group)return a.group-b.group;
      const x=a.values[column],y=b.values[column];
      if((x==null)!==(y==null))return x==null?1:-1;
      const order=column===0?names.compare(x,y):x-y;
      return (ascending?order:-order)||names.compare(a.values[0],b.values[0]);
    });
    body.append(...rows.map(r=>r.tr));
  }
  for(const [column,title] of ['Economy','Health / 100','Quarterly change','One-year change','GDP year'].entries()){
    const th=el('th'),button=el('button',title);
    th.scope='col';button.type='button';
    button.title='Sort by '+title;
    button.onclick=()=>sort(column,th.getAttribute('aria-sort')!=='ascending');
    th.append(button);head.append(th);
  }
  sort(0,true,true);
  return table;
}
const snapshots=new Map();
async function draw(host,render,{slug,file='economy-health'}={}){
  host.setAttribute('aria-busy','true');
  try{
    if(!snapshots.has(file))snapshots.set(file,fetch('/'+file+'.json').then(r=>{
      if(!r.ok)throw Error(r.status);return r.json();
    }).catch(e=>{snapshots.delete(file);throw e;}));
    const index=await snapshots.get(file);
    let data=index;
    if(slug && Object.hasOwn(index.countries,slug) && !index.countries[slug].fields){
      const response=await fetch('/economy-health/'+encodeURIComponent(slug)+'.json');
      if(!response.ok)throw Error(response.status);
      data={...index,countries:{[slug]:await response.json()}};
    }
    host.replaceChildren();render(data);
  }catch{
    const retry=el('button','Retry');retry.type='button';retry.onclick=()=>draw(host,render,{slug,file});
    host.replaceChildren('Economy health data unavailable. ',retry);
  }finally{host.removeAttribute('aria-busy');}
}
const healthMeaning={
  Weak:'The six economic groups show high pressure overall.',
  Soft:'The six economic groups show elevated pressure overall.',
  Mixed:'The six economic groups show moderate pressure overall.',
  Firm:'The six economic groups show relatively low pressure overall.',
  Strong:'The six economic groups show very little pressure overall.'
};
const pressureMeaning={
  Cool:'Financing conditions, cash flows and market stress show low pressure overall.',
  Warm:'Financing conditions, cash flows and market stress show moderate pressure overall.',
  Hot:'Financing conditions, cash flows and market stress show high pressure overall.'
};

export function mountCountryHealth(host,ctx,slug){
  return draw(host,data=>{
    const country=data.countries[slug];
    const grid=el('div',undefined,'country-monitor-pair');
    host.append(el('h2','Economy health'),grid);
    for(const [lens,title] of [['economist','Economic health'],['investor','Global macro conditions']]){
      const investor=lens==='investor', record=country?.[lens];
      const score=currentMonitorScore(displayMonitorScore(record?.score,investor),record?.period,data.maxAgeDays);
      const url=new URL(ctx.routeURL('/economy-health/'+slug+'/'),location.origin);
      if(investor)url.searchParams.set('lens','macro');
      const card=el('section'),heading=el('h3');
      heading.append(link((investor?'Investor':'Economist')+' · '+title+' ↗',url.href));
      const reading=el('div',undefined,'country-monitor-reading');
      let meaning;
      if(Number.isFinite(score)){
        const rating=investor?pressureBand(record.score):labels[Math.round(score/25)];
        const value=el('strong',fmt(score));
        value.setAttribute('aria-label',fmt(score)+' out of 100');
        const label=el('b',investor?{Cool:'Low pressure',Warm:'Moderate pressure',Hot:'High pressure'}[rating]:rating);
        value.style.color=label.style.color=healthDialColor(score,100);
        reading.append(healthDial(score,title,label.textContent,100),value,label);
        meaning=investor?pressureMeaning[rating]:healthMeaning[rating];
        const driver=record.mainDriver;
        if(driver?.pressurePoints===0){
          meaning+=' No group added pressure this quarter.';
        }else if(driver?.pressurePoints>0){
          const impact=investor?'source of pressure':'drag on health';
          const lead=driver.tied?'a joint leading':'the largest';
          meaning+=' '+driver.group+' was '+lead+' '+impact+' ('+fmt(driver.pressurePoints)+' points).';
        }
      }else{
        reading.append(el('b',record?'Insufficient current data':'Unavailable'));
        const missing=record?.missing?.length;
        meaning=missing?missing+' required '+(missing===1?'input is':'inputs are')+' missing for this quarter.':
          record?'There is no complete score within the current reporting window.':'Monitor coverage is unavailable for this economy.';
      }
      if(record?.period){
        const scale=Number.isFinite(score)?(investor?' · Higher means less pressure':' · Higher is healthier'):'';
        reading.append(el('small',record.period+scale,'us-muted'));
      }
      card.append(heading,reading,el('p',meaning,'us-muted'));
      grid.append(card);
    }
  },{file:'monitor-coverage'});
}
export async function mountMonitorPage(host,ctx,slug){
  const {renderMonitor}=await import('./health-monitor.js');
  return draw(host,data=>{
    if(data.countries[slug])renderMonitor(host,ctx,slug,data);
    else {
      host.append(el('h1','Economy health monitors'));
      for(const [id,c] of Object.entries(data.countries))host.append(link(c.name+' ',ctx.routeURL('/economy-health/'+id+'/')));
    }
  },{slug});
}
function comparisonGuide(plot,q){
  const guide=el('section',undefined,'health-comparison-guide');
  guide.append(el('h2','How to read this chart'),
    el('p','Farther right means a higher economic health score (0–100). Above the zero line, the score has improved since the same quarter last year. Below it, the score has fallen.'));
  const key=el('p','Flag outlines are ');
  key.append(el('span','green for improvement','positive'),', ',el('span','red for decline','negative'),
    ', and gray for no change. Larger flags represent larger economies by annual nominal GDP in US dollars. Select a flag to open its monitor.');
  guide.append(key);
  const mexico=plot.find(p=>p.slug==='mexico'),portugal=plot.find(p=>p.slug==='portugal');
  if(mexico && portugal){
    const movement=p=>p.dy===0?'held at '+fmt(p.score):
      (p.dy>0?'rose':'fell')+' from '+fmt(p.score-p.dy)+' to '+fmt(p.score);
    const example=el('p');
    example.append(el('strong',q+' example. '),'Mexico '+movement(mexico)+' and Portugal '+movement(portugal)+'.');
    if((mexico.score-portugal.score)*(mexico.dy-portugal.dy)<0){
      const higher=mexico.score>portugal.score?mexico:portugal;
      const stronger=mexico.dy>portugal.dy?mexico:portugal;
      example.append(' '+higher.c.name+' had the higher score, while '+stronger.c.name+' had the stronger one-year change.');
    }
    guide.append(example);
  }
  return guide;
}

export function mountHealthComparison(host,ctx){
  host.classList.add('economy-health');
  return draw(host,data=>{
    host.append(el('h1','Economy health comparison'));
    const entries=Object.entries(data.countries);
    const q=entries.map(([,c])=>c.current).sort().at(-1);
    const points=entries.map(([slug,c])=>({
      c,slug,score:usable(q,data.maxAgeDays)?c.history[q]?.score:null,dy:change(c,q,4),
      href:ctx.routeURL('/economy-health/'+slug+'/')
    }));
    const plot=points.filter(p=>Number.isFinite(p.score)&&Number.isFinite(p.dy)&&p.c.gdpSize>0);
    if(plot.length){
      const svg=svgNode('svg',{viewBox:'0 0 680 240',class:'health-plot',role:'group','aria-label':'Economy health versus one-year change'});
      const extent=Math.max(10,...plot.map(p=>Math.ceil(Math.abs(p.dy)/10)*10));
      const x=v=>65+v*5.7,y=v=>105-72*v/extent;
      const axis=(x1,y1,x2,y2)=>svg.append(svgNode('line',{x1,y1,x2,y2,stroke:'#334657'}));
      function label(x,y,text,anchor='middle'){
        const t=svgNode('text',{x,y,'text-anchor':anchor,fill:'#b4c1d0','font-size':12});
        t.textContent=text;svg.append(t);
      }
      for(const v of [-extent,0,extent]){axis(x(0),y(v),x(100),y(v));label(51,y(v)+4,signed(v),'end');}
      for(const v of [0,25,50,75,100]){axis(x(v),y(extent),x(v),y(-extent));label(x(v),199,v);}
      label(10,17,'One-year change (points)','start');label(350,226,'Economy health (0–100)');
      const max=Math.max(...plot.map(p=>p.c.gdpSize)),tip=chartTooltip(svg);

      // Paint the largest economies first so smaller flags remain selectable.
      for(const p of plot.slice().sort((a,b)=>b.c.gdpSize-a.c.gdpSize)){
        const radius=24*Math.sqrt(p.c.gdpSize/max);
        const color=p.dy>0?'#40c89c':p.dy<0?'#ed7984':'#91a5bb';
        const a=svgNode('a',{href:p.href,class:'country-marker',tabindex:0,
          transform:'translate('+x(p.score)+' '+y(p.dy)+')',
          'aria-label':p.c.name+', health '+fmt(p.score)+' out of 100, one-year change '+signed(p.dy)+' points. Open monitor.'});
        a.append(svgNode('circle',{r:Math.max(6,radius),fill:'transparent'}));
        const disc=svgNode('g',{transform:'scale('+radius/6+')','aria-hidden':'true'});
        disc.append(svgNode('circle',{r:6,fill:'#263241'}));
        const code=countryCode(p.c.name);
        if(code){
          disc.append(svgNode('use',{href:'/country-flag-symbols.svg#'+code,x:-6,y:-6,width:12,height:12}));
        }else{
          const fallback=svgNode('text',{y:2,'text-anchor':'middle',fill:'#e1eaf2','font-size':6});
          fallback.textContent=p.c.iso2||p.c.name.slice(0,2);
          disc.append(fallback);
        }
        a.append(disc,svgNode('circle',{r:radius,fill:'none',stroke:color,'stroke-width':1.25,class:'health-flag-outline'}));
        svg.append(a);
        bindMark(a,tip,()=>[p.c.name,[[q,fmt(p.score)+' / 100','#b4c1d0'],['One-year change',signed(p.dy)+' points',color],['GDP · '+p.c.gdpYear,fmt(p.c.gdpSize)+' USD bn','#b4c1d0']]]);
      }
      host.append(svg,el('small',q,'us-muted'),comparisonGuide(plot,q));
    }else{
      host.append(el('p','No economies have a current score, a score one year earlier and a GDP reading for this comparison.','us-muted'));
    }
    host.append(el('p','Charted economies appear first by default. Select Economy to sort all countries alphabetically.','us-muted'),comparisonTable(points,plot,q));
  });
}
