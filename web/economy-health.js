import {healthDial} from './health-dial.js';
import {prependCountryFlag} from './country-flags.js';
import {bindMark,chartTooltip} from './chart-tooltip.js';

const pillars=['Growth','Employment','Price stability'];
const labels=['Weak','Soft','Mixed','Firm','Strong'];
const number=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt=v=>Number.isFinite(v)?number.format(v):'—';
const signed=v=>Number.isFinite(v)?(v>0?'+':'')+fmt(v):'—';
const pct=v=>Number.isFinite(v)?fmt(v)+'%':'—';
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
function disclosure(title){
  const d=el('details',undefined,'us-disclosure');
  d.append(el('summary',title));return d;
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
async function draw(host,render){
  host.setAttribute('aria-busy','true');
  try{
    pending??=fetch('/economy-health.json').then(r=>{
      if(!r.ok)throw Error(r.status);return r.json();
    }).catch(e=>{pending=null;throw e;});
    const data=await pending;
    host.replaceChildren();render(data);
  }catch{
    const retry=el('button','Retry');retry.type='button';retry.onclick=()=>draw(host,render);
    host.replaceChildren('Economy health data unavailable. ',retry);
  }finally{host.removeAttribute('aria-busy');}
}
function showMetrics(section,c,ids,values){
  for(const [i,id] of ids.entries()){
    const m=c.metrics[id],line=el('p');
    line.append(el('strong',m.label+'  '+pct(values[i])),' · ',link(m.source||'Source unavailable',m.url));
    if(m.cached)line.append(' · Cached release');
    section.append(line);
    const [period,value]=m.latest;
    if(period)section.append(el('small','Latest in series · '+period+' · '+pct(value),'us-muted'));
  }
}
function methodology(){
  const d=disclosure('How the pilot index works');
  for(const text of [
    'Each component contributes one third of the 0–100 score. Growth uses real GDP YoY. Its baseline is the median of up to 12 preceding quarters (at least four). The score starts at 60 and moves 12 points per median absolute deviation, with a minimum spread of 1 percentage point. Zero or negative growth caps the score at 40 plus 10 times the growth rate.',
    'Employment starts at 50. Each percentage-point fall in unemployment and each percentage-point rise in the employment ratio versus a year ago adds 12.5 points. Monthly labor observations are averaged only across complete quarters.',
    'Price stability starts at 100. Each percentage point of distance from the target costs 5 points inside the tolerance range and 15 outside it. A point target uses 15 points throughout. The input is twelve-month inflation in the final month of the quarter.',
    'Components are bounded at 0 and 100. The gauge uses five illustrative pilot bands centered at 0, 25, 50, 75 and 100. A current reading requires every component for the GDP quarter and expires 150 days after quarter end. Historical scores use revised releases and the target in effect that year.'
  ])d.append(el('p',text));
  return d;
}
export function mountCountryHealth(host,ctx,slug){
  host.textContent='Loading economy health…';
  return draw(host,data=>{
    const c=data.countries[slug],q=c.current,r=c.history[q],recent=usable(q,data.maxAgeDays);
    const score=recent?r.score:null,prev=c.history[lag(q,1)],delta=change(c,q,1);
    const header=el('div',undefined,'snapshot-heading');
    const all=new URL(ctx.routeURL('/economic-environment/'),location.origin);all.searchParams.set('econView','health');
    header.append(el('h2','Economy health'),link('Compare pilot economies ↗',all));host.append(header);
    const grid=el('div',undefined,'health-grid'),hero=el('div',undefined,'health-reading');
    const status=score===null?'Insufficient current data':labels[Math.round(score/25)];
    hero.append(healthDial(score,'Economy health',status,100),el('strong',score===null?status:score+' / 100 · '+status),
      el('small',q+' · '+(score!==null && delta!==null?signed(delta)+(Math.abs(delta)===1?' point':' points')+' vs prior quarter':'Quarterly index'),'us-muted'));
    const parts=el('div',undefined,'health-components');
    for(const [i,name] of pillars.entries()){
      const v=r.components[i],d=disclosure(name+'   '+fmt(v)+' / 100');
      const direction=Number.isFinite(v)&&Number.isFinite(prev?.components[i])?v-prev.components[i]:null;
      d.append(el('p',q+' · '+fmt(v===null?null:v/3)+' index points · '+signed(direction)+' component points vs prior quarter','us-muted'));
      if(i===0){
        showMetrics(d,c,['growth'],[r.readings[0]]);
        if(q===c.headline?.period)d.append(el('p','Latest quarterly headline · '+pct(c.headline.value)+' '+c.headline.basis));
      }
      if(i===1)showMetrics(d,c,['unemployment','employment'],r.readings.slice(1,3));
      if(i===2){
        showMetrics(d,c,['prices'],[r.readings[3]]);
        d.append(el('p','Target · '+pct(r.target)+(r.band?' ± '+r.band+' pp':'')+' · '),link('Monetary authority methodology ↗',c.targetUrl));
        if(slug==='united-states')d.append(el('p','Headline CPI · '+pct(c.metrics.cpi.latest[1])+' · '+(c.metrics.cpi.latest[0]||'—')+' · '),link('BLS CPI series ↗',c.metrics.cpi.url));
      }
      parts.append(d);
    }
    if(prev && score!==null){
      const drivers=pillars.map((name,i)=>{
        const last=prev.components[i];if(!Number.isFinite(last))return null;
        const diff=r.components[i]-last;
        return name+' '+(Math.abs(diff)<0.05?'held steady':diff>0?'improved':'weakened');
      }).filter(Boolean);
      if(drivers.length)parts.append(el('p',drivers.join(' · '),'us-muted'));
    }
    grid.append(hero,parts);host.append(grid);
    const history=disclosure('Quarterly score history'),t=table(['Quarter','Health',...pillars]);
    for(const h of Object.values(c.history).reverse())row(t,[h.period,fmt(h.score),...h.components.map(fmt)]);
    history.append(t);host.append(history);
    const resilience=disclosure('Fiscal and financial resilience'),rt=table(['Indicator','Value','Period','Source']);
    for(const s of c.resilience)row(rt,[s.label,Number.isFinite(s.value)?fmt(s.value)+' '+s.unit:'—',s.period||'—',link(s.source||'—',s.url)]);
    resilience.append(rt);host.append(resilience,methodology(),el('small','Data checked '+data.asOf,'us-muted'));
  });
}
export function mountHealthComparison(host,ctx){
  host.classList.add('economy-health');
  return draw(host,data=>{
    host.append(el('h1','Economy health comparison'));
    const entries=Object.entries(data.countries);
    const q=entries.map(([,c])=>c.current).sort().at(-1);
    const points=entries.map(([slug,c])=>({
      c,slug,score:usable(q,data.maxAgeDays)?c.history[q]?.score:null,dy:change(c,q,4),
      href:ctx.routeURL('/country/'+slug+'/')+'#economy-health'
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
      const codes={'united-states':'US',mexico:'MX',brazil:'BR'};
      for(const p of plot){
        const a=svgNode('a',{href:p.href,'aria-label':'Open '+p.c.name+' economy health'});
        const color=p.dy>0?'#40c89c':p.dy<0?'#ed7984':'#91a5bb';
        a.append(svgNode('circle',{cx:x(p.score),cy:y(p.dy),r:24*Math.sqrt(p.c.gdpSize/max),fill:color,'fill-opacity':0.7,stroke:color}));
        const tag=svgNode('text',{x:x(p.score),y:y(p.dy)-24*Math.sqrt(p.c.gdpSize/max)-4,'text-anchor':'middle',fill:'#e1eaf2','font-size':12});
        tag.textContent=codes[p.slug];a.append(tag);svg.append(a);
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
