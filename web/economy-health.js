import {prependCountryFlag} from './country-flags.js';
import {bindMark,chartTooltip} from './chart-tooltip.js';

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
function table(headers){
  const t=el('table'),h=t.createTHead().insertRow();
  for(const name of headers){const cell=el('th',name);cell.scope='col';h.append(cell);}
  t.createTBody();return t;
}
function row(t,cells){
  const r=t.tBodies[0].insertRow();
  for(const value of cells)r.insertCell().append(value);
}
let pending;
async function draw(host,render,slug){
  host.setAttribute('aria-busy','true');
  try{
    pending??=fetch('/economy-health.json').then(r=>{
      if(!r.ok)throw Error(r.status);return r.json();
    }).catch(e=>{pending=null;throw e;});
    const index=await pending;
    let data=index;
    if(slug && Object.hasOwn(index.countries,slug) && !index.countries[slug].fields){
      const response=await fetch('/economy-health/'+encodeURIComponent(slug)+'.json');
      if(!response.ok)throw Error(response.status);
      data={...index,countries:{[slug]:await response.json()}};
    }
    host.replaceChildren();render(data);
  }catch{
    const retry=el('button','Retry');retry.type='button';retry.onclick=()=>draw(host,render,slug);
    host.replaceChildren('Economy health data unavailable. ',retry);
  }finally{host.removeAttribute('aria-busy');}
}
export function mountCountryHealth(host,ctx,slug){
  return draw(host,data=>{
    const c=data.countries[slug];
    const score=usable(c.current,data.maxAgeDays)?c.history[c.current]?.score:null;
    const h=el('div',undefined,'snapshot-heading');
    h.append(el('h2','Economy health'),link('Open health monitor ↗',ctx.routeURL('/economy-health/'+slug+'/')));
    host.append(h,el('strong',Number.isFinite(score)?score+' / 100 · '+labels[Math.round(score/25)]:'Insufficient current data'),
      el('small','  '+c.current+' · Six economic groups','us-muted'));
  });
}
export async function mountMonitorPage(host,ctx,slug){
  const {renderMonitor}=await import('./health-monitor.js');
  return draw(host,data=>{
    if(data.countries[slug])renderMonitor(host,ctx,slug,data);
    else {
      host.append(el('h1','Economy health monitors'));
      for(const [id,c] of Object.entries(data.countries))host.append(link(c.name+' ',ctx.routeURL('/economy-health/'+id+'/')));
    }
  },slug);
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

      for(const p of plot){
        const a=svgNode('a',{href:p.href,'aria-label':'Open '+p.c.name+' economy health'});
        const color=p.dy>0?'#40c89c':p.dy<0?'#ed7984':'#91a5bb';
        a.append(svgNode('circle',{cx:x(p.score),cy:y(p.dy),r:24*Math.sqrt(p.c.gdpSize/max),fill:color,'fill-opacity':0.7,stroke:color}));
        const tag=svgNode('text',{x:x(p.score),y:y(p.dy)-24*Math.sqrt(p.c.gdpSize/max)-4,'text-anchor':'middle',fill:'#e1eaf2','font-size':12});
        tag.textContent=p.c.iso2 || p.c.name;a.append(tag);svg.append(a);
        bindMark(a,tip,()=>[p.c.name,[[q,fmt(p.score)+' / 100',color],['YoY',signed(p.dy)+' points',color],['GDP · '+p.c.gdpYear,fmt(p.c.gdpSize)+' USD bn',color]]]);
      }
      host.append(svg);
    }
    host.append(el('p',q+' · Bubble area represents annual nominal GDP in USD. Select a country for its sources and component scores.','us-muted'));
    const t=table(['Economy','Health / 100','Quarterly change','One-year change','GDP year']);
    for(const p of points){
      const a=link(p.c.name,p.href);prependCountryFlag(a,p.c.name);
      const qo=Number.isFinite(p.score)?change(p.c,q,1):null,yo=Number.isFinite(p.score)?p.dy:null;
      row(t,[a,Number.isFinite(p.score)?fmt(p.score):'Insufficient current data',el('span',signed(qo),tone(qo)),el('span',signed(yo),tone(yo)),p.c.gdpYear||'—']);
    }
    host.append(t);
  });
}
