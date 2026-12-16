import {healthDial} from './health-dial.js';
import {countryEvents} from './health-events.js';
import {prependCountryFlag} from './country-flags.js';
import {bindAxis,bindMark,chartTooltip} from './chart-tooltip.js';

const nf=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt=v=>Number.isFinite(v)?nf.format(v):'—';
const band=h=>!Number.isFinite(h)?'Unrated':h>=67?'Hot':h>=34?'Warm':'Cool';
const month=p=>p.length===4?p+'-12':p.includes('-Q')?p.slice(0,4)+'-'+String(3*Number(p.at(-1))).padStart(2,'0'):p;
const ordinal=p=>{const [y,m]=month(p).split('-').map(Number);return 12*y+m-1;};
function node(tag,text,cls){
  const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;
}
function link(text,href){const a=node('a',text);a.href=href;return a;}
function btn(label,click){const b=node('button',label);b.type='button';b.onclick=click;return b;}
function pctTarget([center,width]){return center+'%'+(width?' ± '+width+' pp':'');}
function figure(v,unit){return Number.isFinite(v)?fmt(v)+' '+unit:'—';}
function signal(h){return node('b',Number.isFinite(h)?h+' · '+band(h):band(h),'hm-status '+band(h).toLowerCase());}
function div(cls){return node('div',undefined,cls);}
function panel(title,id){
  const box=node('section',undefined,'hm-panel');box.id=id;box.append(node('h2',title));return box;
}
function svgNode(name,attrs,text){
  const n=document.createElementNS('http://www.w3.org/2000/svg',name);
  Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,v));if(text!==undefined)n.textContent=text;return n;
}
function historical(rows,episode){
  const subset=rows.filter(r=>month(r[0])>=episode.start && month(r[0])<=episode.end);
  const rated=subset.filter(r=>r[2]!==null);
  return rated.length?rated.reduce((a,b)=>a[2]>b[2]?a:b):subset.at(-1);
}
function compareReadings(f,latest,ref){
  if(!latest || !ref)return {amount:'—',meaning:'No comparable observation',tone:'unrated'};
  const delta=latest[1]-ref[1];
  const amount=(delta>0?'+':'')+differenceFormat.format(delta)+' pp';
  let improvement;
  switch(f.rule){
    case 'lower': improvement=delta;break;
    case 'higher': improvement=-delta;break;
    case 'credit':
    case 'service': improvement=Math.max(0,ref[1])-Math.max(0,latest[1]);break;
    case 'target':
      if(latest[2]===null || ref[2]===null)return {amount,meaning:'Target comparison unavailable',tone:'unrated'};
      improvement=ref[2]-latest[2];break;
  }
  if(improvement>0)return {amount,meaning:'Better',tone:'cool'};
  if(improvement<0)return {amount,meaning:'Worse',tone:'hot'};
  return {amount,meaning:delta===0?'Unchanged':'Same assessed pressure',tone:'unrated'};
}
const differenceFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:3});
function comparisonCell(label,value,detail,tone){
  const cell=node('span',undefined,'hm-comparison-cell');
  cell.append(node('small',label,'hm-mobile-label'),node('span',value,tone));
  if(detail)cell.append(node('small',detail));
  return cell;
}
function stressTrack(value,benchmark){
  const track=div('hm-track');track.setAttribute('aria-hidden','true');
  for(const [v,cls] of [[benchmark,'hm-tick'],[value,'hm-dot '+band(value).toLowerCase()]]){
    if(!Number.isFinite(v))continue;
    const mark=node('i',undefined,cls);mark.style.left=v+'%';track.append(mark);
  }
  return track;
}
function historyPlot(host,f,events,episode,range){
  const all=f.rows;
  if(!all.length){host.append(node('p','No published observations.'));return;}
  const last=ordinal(all.at(-1)[0]),first=ordinal(all[0][0]);
  let lo=first,hi=last;
  if(range==='Episode'){lo=ordinal(episode.start)-12;hi=ordinal(episode.end)+12;}
  else if(range!=='All')lo=Math.max(first,last-Number(range.slice(0,-1))*12);
  const pts=all.filter(r=>ordinal(r[0])>=lo&&ordinal(r[0])<=hi);
  if(!pts.length){host.append(node('p','No observations in this window. Full history begins '+all[0][0]+'.','hm-muted'));return;}
  const w=760,h=220,left=60,right=725,top=27,bottom=184;
  const values=pts.map(r=>r[1]);
  let low=Math.min(...values),high=Math.max(...values);
  const pad=(high-low)*0.08 || 1;low-=pad;high+=pad;
  const x=v=>left+(right-left)*(v-lo)/Math.max(hi-lo,1);
  const y=v=>bottom-(bottom-top)*(v-low)/(high-low);
  const svg=svgNode('svg',{viewBox:'0 0 '+w+' '+h,role:'img','aria-label':f.label+' history with economic event windows'});
  const line=(x1,y1,x2,y2,cls)=>svg.append(svgNode('line',{x1,y1,x2,y2,class:cls}));
  const label=(xp,yp,text,anchor='middle')=>svg.append(svgNode('text',{x:xp,y:yp,'text-anchor':anchor},text));
  const labels=[];
  for(const e of [...events.filter(e=>e.id!==episode.id),episode]){
    const a=Math.max(lo,ordinal(e.start)),b=Math.min(hi,ordinal(e.end));
    if(a>b)continue;
    const rect=svgNode('rect',{x:x(a),y:top,width:Math.max(2,x(b)-x(a)),height:bottom-top,class:e.id===episode.id?'hm-event selected':'hm-event'});
    rect.append(svgNode('title',{},e.name));svg.append(rect);
    const center=Math.min(right-20,Math.max(left+20,(x(a)+x(b))/2));
    labels.push({center,e});
  }
  const printed=[];
  for(const {center,e} of labels.reverse()){
    if(printed.some(px=>Math.abs(px-center)<36))continue;
    label(center,17,e.start.slice(0,4));printed.push(center);
  }
  for(let i=0;i<4;i++){const v=low+(high-low)*i/3;line(left,y(v),right,y(v),'hm-gridline');label(left-6,y(v)+4,fmt(v),'end');}
  if(f.normal!==null && f.normal>=low && f.normal<=high)line(left,y(f.normal),right,y(f.normal),'hm-normal');
  const step=hi-lo>240?120:hi-lo>96?48:hi-lo>48?24:hi-lo>20?12:6;
  for(let t=Math.ceil(lo/step)*step;t<=hi;t+=step)label(x(t),205,step>=12?Math.floor(t/12):Math.floor(t/12)+'-'+String(t%12+1).padStart(2,'0'));
  let d='',previous;
  for(const r of pts){
    const t=ordinal(r[0]),limit=r[0].length===4 || previous?.[0].length===4?13:r[0].includes('Q')?4:2;
    d+=(previous && previous[3]===r[3] && t-ordinal(previous[0])<=limit?' L':' M')+x(t)+','+y(r[1]);previous=r;
  }
  svg.append(svgNode('path',{d,fill:'none',stroke:'var(--amber,#ffac32)','stroke-width':2}));
  const ref=historical(all,episode);
  for(const [r,cls] of [[ref,'hm-reference'],[pts.at(-1),'hm-last']]){
    if(r && ordinal(r[0])>=lo && ordinal(r[0])<=hi)svg.append(svgNode('circle',{cx:x(ordinal(r[0])),cy:y(r[1]),r:4,class:cls}));
  }
  host.append(svg);
  bindAxis(svg,pts.map(r=>({x:x(ordinal(r[0])),y:y(r[1]),title:r[0],rows:[[f.label,figure(r[1],f.unit),'#ffac32'],['Pressure',band(r[2])+' · '+fmt(r[2]),'#98adbe']]})));
}

export function renderMonitor(host,ctx,slug,data){
  const c=data.countries[slug],events=countryEvents(slug),fields=c.fields;
  const groups=[...new Set(fields.map(f=>f.group))];
  const params=new URL(location.href).searchParams;
  const customYears=[...new Set(fields.flatMap(f=>f.rows.map(r=>r[0].slice(0,4))))].sort().reverse();
  const episodes=[...events,...customYears.map(y=>({id:y,name:y+' calendar year',start:y+'-01',end:y+'-12',scope:'Calendar year'}))];
  let episode=episodes.find(e=>e.id===params.get('episode')) || events.find(e=>e.id===({mexico:'tequila',brazil:'br-recession'}[slug]||'financial'));
  const compositeField={key:'composite',label:'Composite economy health',group:'Six economic groups',unit:'/ 100',normal:null,sources:[],
    rationale:'Higher health means lower average pressure across the six groups. The historical comparison highlights the lowest complete health reading in the event window.',
    rows:Object.entries(c.history).filter(([,r])=>Number.isFinite(r.score)).map(([p,r])=>[p,r.score,100-r.score,0])};
  let active=[compositeField,...fields].find(f=>f.key===params.get('metric')) || fields[0],range='All';
  function save(){
    const u=new URL(location.href);u.searchParams.set('episode',episode.id);u.searchParams.set('metric',active.key);
    history.replaceState(history.state,'',u);
  }
  const today=new Date(),now=today.getUTCFullYear()*12+today.getUTCMonth();
  function current(f){
    const r=f.rows.at(-1);
    if(!r)return {r,heat:null,dated:false};
    const age=now-ordinal(r[0]),limit=r[0].length===4?18:r[0].includes('Q')?6:3;
    return {r,heat:age>limit?null:r[2],dated:age>limit};
  }
  const board=div('health-monitor');
  host.append(board);
  const header=div('hm-heading'),name=node('h1',c.name+' · Economy health monitor');
  prependCountryFlag(name,c.name);
  const compare=new URL(ctx.routeURL('/economic-environment/'),location.origin);compare.searchParams.set('econView','health');
  header.append(name,link('Compare economies ↗',compare));board.append(header);
  const top=div('hm-overview'),scorebox=div('hm-composite');
  const q=c.current,ageDays=(Date.now()-Date.UTC(+q.slice(0,4),3*Number(q.at(-1)),0))/86400000;
  const score=ageDays<=data.maxAgeDays+1?c.history[q]?.score:null;
  scorebox.append(node('span','Composite health','hm-kicker'),node('strong',Number.isFinite(score)?score+' / 100':'Insufficient current data'),node('small',q+' · Higher is healthier'));
  scorebox.append(btn('Composite history',()=>select(compositeField)));
  const summary=div('hm-summary');
  const ranked=fields.map(f=>({f,...current(f)})).filter(x=>Number.isFinite(x.heat)).sort((a,b)=>b.heat-a.heat);
  const counts=div('hm-counts');
  for(const s of ['Hot','Warm','Cool'])counts.append(node('b',ranked.filter(x=>band(x.heat)===s).length+' '+s,s.toLowerCase()));
  summary.append(counts,node('p','Highest pressure · '+(ranked[0]?.f.label||'—')+'   /   Lowest pressure · '+(ranked.at(-1)?.f.label||'—')),node('small',ranked.length+' of '+fields.length+' indicators rated · Build '+data.asOf));
  const dial=healthDial(score??null,'Composite economy health',q,100);dial.classList.add('hm-dial');
  top.append(dial,scorebox,summary);board.append(top);
  const monitor=panel('Indicator pressure','pressure'),toolbar=div('hm-toolbar'),pick=node('select');
  const pickLabel=node('label','Compare with ');pickLabel.append(pick);
  for(const [label,es] of [['Economic events',events],['Calendar years',episodes.slice(events.length)]]){
    const group=node('optgroup');group.label=label;for(const e of es)group.append(new Option(e.name,e.id));pick.append(group);
  }
  pick.value=episode.id;
  const context=div('hm-muted');toolbar.append(pickLabel,context);monitor.append(toolbar);
  monitor.append(node('small','Dot = current pressure · Tick = highest rated pressure during the selected episode. Difference is latest minus reference in percentage points. Select a metric for its chart.','hm-muted'));
  const thermo=div('hm-thermo'),tip=chartTooltip(thermo);monitor.append(thermo);board.append(monitor);
  const detail=panel('Metric history','history');detail.tabIndex=-1;board.append(detail);
  const scorecard=panel('Scorecard by group','scorecard');board.append(scorecard);
  function select(f){
    active=f;save();paint();detail.focus({preventScroll:true});detail.scrollIntoView({block:'start',behavior:'instant'});
  }
  function renderThermo(){
    thermo.replaceChildren();
    const head=div('hm-line hm-scale');head.append(node('span','Metric'),node('span','Cool   ·   Warm   ·   Hot'),node('span','Latest'),node('span','Reference event'),node('span','Difference'),node('span','Pressure'));thermo.append(head);
    const sorted=[...fields].sort((a,b)=>(current(b).heat??-1)-(current(a).heat??-1));
    for(const f of sorted){
      const {r,heat,dated}=current(f),ref=historical(f.rows,episode),b=btn('',()=>select(f));b.className='hm-line';
      b.setAttribute('aria-pressed',String(active===f));
      const diff=compareReadings(f,r,ref);
      const latestValue=figure(r?.[1],f.unit),refValue=figure(ref?.[1],f.unit);
      b.append(node('span',f.label),stressTrack(heat,ref?.[2]),
        comparisonCell('Latest',latestValue,r?.[0]),
        comparisonCell('Reference event',refValue,ref?.[0]),
        comparisonCell('Difference',diff.amount,r && ref?diff.meaning:null,diff.tone),
        dated?node('b','Dated','hm-muted'):signal(heat));
      bindMark(b,tip,()=>[f.label,[
        ['Latest',r?differenceFormat.format(r[1])+' '+f.unit:'No reading','#72b8d5',r?.[0]],
        [episode.name,ref?differenceFormat.format(ref[1])+' '+f.unit:'No observation','#c6d3e0',ref?.[0]],
        ['Latest minus reference',diff.amount,{cool:'#54d5ab',hot:'#ff818c',unrated:'#9daebd'}[diff.tone],diff.meaning]
      ]]);
      thermo.append(b);
    }
  }
  function renderDetail(){
    detail.replaceChildren(node('h2',active.label));
    const f=active,{r,heat,dated}=current(f),ref=historical(f.rows,episode);
    const tools=div('hm-toolbar'),ranges=div('hm-ranges');
    for(const key of ['5Y','10Y','All','Episode']){
      const b=btn(key,()=>{range=key;renderDetail();});b.setAttribute('aria-pressed',String(range===key));ranges.append(b);
    }
    tools.append(node('span',f.group+' · '+f.unit,'hm-kicker'),ranges);detail.append(tools);
    const body=div('hm-detail'),plot=div('hm-plot'),stats=div('hm-stats');
    historyPlot(plot,f,events,episode,range);
    function stat(name,value,sub){
      const item=div('hm-stat');item.append(node('small',name),node('b',value));if(sub)item.append(node('small',sub));stats.append(item);
    }
    stat('Latest reading',figure(r?.[1],f.unit),r?.[0]);
    stat('Pressure',dated?'Dated':band(heat),fmt(heat)+' / 100');
    if(f.key!=='composite')stat('Historical median',figure(f.normal,f.unit),'Year-end readings · 2004–19');
    if(f.target)stat('Inflation target',pctTarget(f.target), 'At latest observation');
    stat(episode.name,figure(ref?.[1],f.unit),ref?ref[0]+' · '+band(ref[2])+(ref[2]===null?'':' '+ref[2]+'/100'):'No observation in this window');
    body.append(plot,stats);detail.append(body,node('p',f.rationale));
    if(f.key==='composite'){detail.append(link('Index methodology ↓','#method'));return;}
    const source=div('hm-source');source.append('Source · ');
    if(r && f.sources[r[3]]?.[1])source.append(link(f.sources[r[3]][0],f.sources[r[3]][1]));
    if(ref && ref[3]!==r?.[3] && f.sources[ref[3]]?.[1])source.append(' · Historical series ',link(f.sources[ref[3]][0],f.sources[ref[3]][1]));
    if(f.key==='prices')source.append(' · ',link('Inflation target',c.targetUrl));
    const other=f.sources.filter(([name,url],i)=>url && i!==r?.[3] && i!==ref?.[3]);
    for(const [name,url] of other)source.append(' · ',link(name,url));
    detail.append(source);
  }
  function renderGroups(){
    scorecard.replaceChildren(node('h2','Scorecard by group'));
    const captions=div('hm-score-row hm-muted');captions.append(node('span','Indicator'),node('span','Latest reading'),node('span',episode.name),node('span','Pressure'));scorecard.append(captions);
    for(const group of groups){
      const items=fields.filter(f=>f.group===group),h=node('h3',group);
      scorecard.append(h);
      for(const f of items){
        const {r,heat}=current(f),ref=historical(f.rows,episode),b=btn('',()=>select(f));b.className='hm-score-row';
        b.append(node('span',f.label),node('span',figure(r?.[1],f.unit)+' · '+(r?.[0]||'—')),node('span',ref?figure(ref[1],f.unit)+' · '+ref[0]:'No event reading'),signal(heat));scorecard.append(b);
      }
    }
  }
  function paint(){
    context.replaceChildren(episode.scope+' · '+episode.start+' – '+episode.end);
    if(episode.url)context.append(' · ',link('Event source ↗',episode.url));
    renderThermo();renderDetail();renderGroups();
  }
  pick.onchange=()=>{episode=episodes.find(e=>e.id===pick.value);save();paint();};
  const method=panel('Reading the monitor','method');
  method.append(node('p','A dot marks current pressure. The tick marks the highest rated pressure observed in the selected episode. Ties use the latest observation. An unrated series shows its last observed value in that window. Shading marks event windows on the chart. Annual figures are placed at year end.'),
    node('p','Cool is 0–33, warm is 34–66 and hot is 67–100. Most readings use their percentile among this country’s last observations in each year from 2004 through 2019, requiring eight reference years. The direction reflects the economic rationale shown for each metric. Readings are retrospective and use revised data.'),
    node('p','Inflation heat increases by 5 points per percentage point of deviation within the target band and 15 beyond it. Target scoring begins in 2012 for the U.S., 2003 for Mexico and 2005 for Brazil. Positive credit gaps add 10 points per percentage point and positive debt-service gaps add 20, up to 100. These pilot scales measure pressure.'),
    node('p','Composite health is 100 minus average pressure across six equally weighted groups. Within each group the core indicators have equal weights. Reserves and the debt-service gap are supplementary. The composite uses readings ending by its reference quarter. Output, jobs and prices must be observed in the quarter. Quarterly structural data may lag four months and annual data fifteen months. Missing core inputs withhold the composite.'),
    node('p','Current metric dots can include newer releases than the quarterly composite. Monthly, quarterly and annual dots become dated after three, six and eighteen months respectively.'));board.append(method);
  paint();
}
