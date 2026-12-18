import {currentMonitorScore,displayMonitorScore} from './economic-period.js';
import {healthDial,healthDialColor,pressureBand as band} from './health-dial.js';
import {countryEvents} from './health-events.js';
import {prependCountryFlag} from './country-flags.js';
import {bindAxis,bindMark,chartTooltip} from './chart-tooltip.js';

const nf=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt=v=>Number.isFinite(v)?nf.format(v):'—';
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
function adverseReading(field,row){
  const value=row[1];
  switch(field.rule){
    case 'lower': return -value;
    case 'higher': return value;
    case 'credit':
    case 'service': return Math.max(0,value);
    case 'target': {
      const center=field.targetCenters?.[row[0].slice(0,4)];
      // Compare distances at the published precision of the monitor payload.
      return Number.isFinite(center)?Math.round(Math.abs(value-center)*1000):0;
    }
    default: return 0;
  }
}
export function historical(field,episode){
  const subset=field.rows.filter(r=>month(r[0])>=episode.start && month(r[0])<=episode.end);
  const rated=subset.filter(r=>Number.isFinite(r[2]));
  if(!rated.length)return subset.at(-1);
  return rated.reduce((peak,row)=>{
    if(peak[2]!==row[2])return peak[2]>row[2]?peak:row;
    return adverseReading(field,peak)>adverseReading(field,row)?peak:row;
  });
}
function compareReadings(f,latest,ref){
  if(!latest || !ref)return {amount:'—',meaning:'No comparable observation',tone:'unrated'};
  const delta=latest[1]-ref[1];
  const unit=f.unit==='index points'?' index points':' pp';
  const amount=(delta>0?'+':'')+differenceFormat.format(delta)+unit;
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
function scorecardReading(field,reading,other,emptyLabel){
  const comparison=compareReadings(field,reading,other);
  const cell=node('span');
  cell.append(node('span',reading?figure(reading[1],field.unit):emptyLabel,comparison.tone));
  if(reading)cell.append(' · '+reading[0]);
  cell.title=comparison.meaning+(reading && other?' · '+comparison.amount:'');
  return cell;
}
function comparisonCell(label,value,detail,tone){
  const cell=node('span',undefined,'hm-comparison-cell');
  cell.append(node('small',label,'hm-mobile-label'),node('span',value,tone));
  if(detail)cell.append(node('small',detail));
  return cell;
}
const markerColors=['#ffdc55','#f3f5fa','#65b8ff'];
function stressTrack(value,refs){
  const track=div('hm-track');track.setAttribute('aria-hidden','true');
  const ticks=refs.filter(ref=>Number.isFinite(ref.row?.[2]));
  for(const tick of ticks){
    const v=tick.row[2],peers=ticks.filter(t=>t.row[2]===v);
    const mark=node('i',undefined,'hm-tick');
    // Adjacent strokes keep coincident crisis readings individually visible.
    const offset=(peers.indexOf(tick)-(peers.length-1)/2)*3;
    mark.style.left='calc('+v+'% + '+offset+'px)';mark.style.color=tick.color;track.append(mark);
  }
  if(Number.isFinite(value)){
    const dot=node('i',undefined,'hm-dot '+band(value).toLowerCase());
    dot.style.left=value+'%';track.append(dot);
  }
  return track;
}
export function historyBreak(field,previous,row){
  const period=row[0],prior=previous[0];
  const cadence=p=>p.length===4?'Annual':p.includes('-Q')?'Quarterly':'Monthly';
  const frequency=cadence(period);
  if(cadence(prior)!==frequency)return frequency+' coverage begins at '+period+' after the '+prior+' reading.';
  const step={Annual:12,Quarterly:3,Monthly:1}[frequency];
  if(ordinal(period)-ordinal(prior)!==step)return 'Missing '+frequency.toLowerCase()+' readings between '+prior+' and '+period+'.';
  const group=r=>field.sourceGroups?.[r[3]]??r[3];
  if(group(previous)!==group(row))return 'Source changes at '+period+'. The two series have not been verified as comparable.';
  return '';
}

function historyPlot(host,f,events,refs,range){
  const all=f.rows,composite=f.key==='composite';
  if(composite && !all.length){host.append(node('p','No quarter has all required inputs for the composite.'));return;}
  if(!all.length){host.append(node('p','No published observations.'));return;}
  const last=ordinal(all.at(-1)[0]),first=ordinal(all[0][0]);
  let lo=first,hi=last;
  if(range==='Episode'){lo=ordinal(refs[0].event.start)-12;hi=ordinal(refs[0].event.end)+12;}
  else if(range!=='All')lo=Math.max(first,last-Number(range.slice(0,-1))*12);
  const pts=all.filter(r=>ordinal(r[0])>=lo&&ordinal(r[0])<=hi);
  if(!pts.length){host.append(node('p',composite?'No complete quarterly score in this window.':'No observations in this window. Full history begins '+all[0][0]+'.','hm-muted'));return;}
  const w=760,h=220,left=60,right=725,top=27,bottom=184;
  const values=pts.map(r=>r[1]);
  let low=Math.min(...values),high=Math.max(...values);
  const pad=(high-low)*0.08 || 1;low-=pad;high+=pad;
  if(composite){low=0;high=100;}
  const x=v=>hi===lo?(left+right)/2:left+(right-left)*(v-lo)/Math.max(hi-lo,1);
  const y=v=>bottom-(bottom-top)*(v-low)/(high-low);
  const svg=svgNode('svg',{viewBox:'0 0 '+w+' '+h,role:'img','aria-label':f.label+' history with economic event windows'});
  const line=(x1,y1,x2,y2,cls)=>svg.append(svgNode('line',{x1,y1,x2,y2,class:cls}));
  const label=(xp,yp,text,anchor='middle')=>svg.append(svgNode('text',{x:xp,y:yp,'text-anchor':anchor},text));
  const labels=[];
  for(const e of [...events.filter(e=>!refs.some(ref=>ref.event.id===e.id)),...refs.map(ref=>ref.event)]){
    const a=Math.max(lo,ordinal(e.start)),b=Math.min(hi,ordinal(e.end));
    if(a>b)continue;
    const rect=svgNode('rect',{x:x(a),y:top,width:Math.max(2,x(b)-x(a)),height:bottom-top,class:'hm-event'});
    const reference=refs.find(ref=>ref.event.id===e.id);
    if(reference){rect.style.fill=reference.color;rect.style.opacity=.14;}
    rect.append(svgNode('title',{},e.name));svg.append(rect);
    const center=Math.min(right-20,Math.max(left+20,(x(a)+x(b))/2));
    labels.push({center,e});
  }
  const printed=[];
  for(const {center,e} of labels.reverse()){
    if(printed.some(px=>Math.abs(px-center)<36))continue;
    label(center,17,e.start.slice(0,4));printed.push(center);
  }
  const intervals=composite?4:3;
  for(let i=0;i<=intervals;i++){const v=low+(high-low)*i/intervals;line(left,y(v),right,y(v),'hm-gridline');label(left-6,y(v)+4,fmt(v),'end');}
  if(f.normal!==null && f.normal>=low && f.normal<=high)line(left,y(f.normal),right,y(f.normal),'hm-normal');
  const step=hi-lo>240?120:hi-lo>96?48:hi-lo>48?24:hi-lo>20?12:6;
  if(composite){
    let previousX=-Infinity;
    for(const [i,r] of pts.entries()){
      const pos=x(ordinal(r[0]));
      if(i===0 || i===pts.length-1 || (pos-previousX>=90 && x(ordinal(pts.at(-1)[0]))-pos>=90)){
        label(pos,205,r[0]);previousX=pos;
      }
    }
  }else for(let t=Math.ceil(lo/step)*step;t<=hi;t+=step)label(x(t),205,step>=12?Math.floor(t/12):Math.floor(t/12)+'-'+String(t%12+1).padStart(2,'0'));
  let d='';
  const breaks=new Map();
  for(const [i,r] of pts.entries()){
    const reason=i?historyBreak(f,pts[i-1],r):'';
    if(reason)breaks.set(r[0],reason);
    d+=(i && !reason?' L':' M')+x(ordinal(r[0]))+','+y(r[1]);
  }
  svg.append(svgNode('path',{d,fill:'none',stroke:'var(--amber,#ffac32)','stroke-width':2}));
  for(const [i,r] of pts.slice(0,-1).entries()){
    if(composite || ((!i || breaks.has(r[0])) && breaks.has(pts[i+1][0])))
      svg.append(svgNode('circle',{cx:x(ordinal(r[0])),cy:y(r[1]),r:2.5,class:'hm-last'}));
  }
  for(const {row,event,color} of refs){
    if(!row || ordinal(row[0])<lo || ordinal(row[0])>hi)continue;
    const pos=x(ordinal(row[0]));
    const marker=svgNode('line',{x1:pos,x2:pos,y1:top,y2:bottom,stroke:color,'stroke-width':1.5});
    marker.append(svgNode('title',{},event.name+' · '+row[0]));svg.append(marker);
    svg.append(svgNode('circle',{cx:pos,cy:y(row[1]),r:3,fill:color}));
  }
  const lastVisible=pts.at(-1);
  svg.append(svgNode('circle',{cx:x(ordinal(lastVisible[0])),cy:y(lastVisible[1]),r:4,class:'hm-last'}));
  host.append(svg);
  if(composite)host.append(node('small',pts.length+' complete quarter'+(pts.length===1?'':'s')+' in view · '+pts[0][0]+(pts.length>1?' – '+pts.at(-1)[0]:'')+'. Gaps indicate missing inputs.','hm-muted'));
  if(breaks.size===1)host.append(node('small',[...breaks.values()][0],'hm-muted'));
  if(breaks.size>1){
    const notes=node('details',undefined,'hm-muted');
    notes.append(node('summary','Coverage notes ('+breaks.size+')'));
    const list=node('ul');
    for(const reason of breaks.values())list.append(node('li',reason));
    notes.append(list);host.append(notes);
  }
  bindAxis(svg,pts.map(r=>{
    const rows=[[f.label,figure(r[1],f.unit),'#ffac32'],['Pressure',band(r[2])+' · '+fmt(r[2]),'#98adbe']];
    if(f.sources[r[3]]?.[0])rows.push(['Source',f.sources[r[3]][0]]);
    if(breaks.has(r[0]))rows.push(['Coverage',breaks.get(r[0])]);
    return {x:x(ordinal(r[0])),y:y(r[1]),title:r[0],rows};
  }));
}

export function renderMonitor(host,ctx,slug,data){
  const country=data.countries[slug],params=new URL(location.href).searchParams;
  const investor=params.get('lens')==='macro' && Boolean(country.pressure);
  const c=investor?country.pressure:country,fields=c.fields,events=[...countryEvents(slug),...(country.events || [])].sort((a,b)=>a.start.localeCompare(b.start));
  const title=investor?'Global macro conditions':'Economic health';
  const groups=[...new Set(fields.map(f=>f.group))];
  const scored=fields.filter(f=>f.core);
  const channelCount=new Set(scored.map(f=>f.group)).size;
  const allFields=[...country.fields,...(country.pressure?.fields||[])];
  const customYears=[...new Set(allFields.flatMap(f=>f.rows.map(r=>r[0].slice(0,4))))].sort().reverse();
  const episodes=[...events,...customYears.map(y=>({id:y,name:y+' calendar year',start:y+'-01',end:y+'-12',scope:'Calendar year'}))];
  const localEvent=countryEvents(slug).find(e=>e.scope==='Domestic episode') ||
    country.events?.findLast(e=>e.scope.startsWith('IMF')) || country.events?.[0];
  const firstEvent={mexico:'tequila',brazil:'br-recession','united-states':'dotcom'}[slug] || localEvent?.id || 'dotcom';
  const overview=[firstEvent,'financial','pandemic'].map(id=>events.find(e=>e.id===id));
  let episode=episodes.find(e=>e.id===params.get('episode'));
  function benchmarks(){return episode?[episode]:overview;}
  function references(f){
    return benchmarks().map((event,i)=>({event,color:markerColors[i],row:historical(f,event)}));
  }
  const compositeField={key:'composite',rule:'lower',label:'Composite '+title.toLowerCase(),group:investor?scored.length+' macro pressure indicators':'Six economic groups',unit:'/ 100',normal:null,sources:[],
    rationale:investor?'Higher scores mean less pressure from financing conditions, cash flows and market stress. Each event marker shows the lowest complete conditions score in that window.':'Higher health means lower average pressure across the six groups. The historical comparison highlights the lowest complete health reading in the event window.',
    rows:Object.entries(c.history).filter(([,r])=>Number.isFinite(r.score)).map(([p,r])=>{
      const value=displayMonitorScore(r.score,investor);
      return [p,value,100-value,0];
    })};
  let active=[compositeField,...fields].find(f=>f.key===params.get('metric')) || fields[0],range='All';
  function save(){
    const u=new URL(location.href);if(episode)u.searchParams.set('episode',episode.id);else u.searchParams.delete('episode');u.searchParams.set('metric',active.key);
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
  host.replaceChildren(board);
  const header=div('hm-heading'),name=node('h1',country.name+' · '+title+' monitor');
  prependCountryFlag(name,country.name);
  const compare=new URL(ctx.routeURL('/economic-environment/'),location.origin);compare.searchParams.set('econView','health');
  header.append(name,link('Compare economic health ↗',compare));board.append(header);
  const lenses=div('hm-ranges hm-lenses');
  lenses.setAttribute('role','group');lenses.setAttribute('aria-label','Monitor perspective');
  for(const [key,label] of [['economist','Economist · Economic health'],['macro','Investor · Global macro conditions']]){
    const selected=key===(investor?'macro':'economist');
    const button=btn(label,()=>{
      if(selected)return;
      const u=new URL(location.href);
      if(key==='macro')u.searchParams.set('lens',key);else u.searchParams.delete('lens');
      history.replaceState(history.state,'',u);
      renderMonitor(host,ctx,slug,data);
      host.querySelector('.hm-lenses [aria-pressed=true]').focus({preventScroll:true});
    });
    button.setAttribute('aria-pressed',String(selected));
    if(key==='macro' && !country.pressure)button.disabled=true;
    lenses.append(button);
  }
  board.append(lenses);
  const top=div('hm-overview'),scorebox=div('hm-composite');
  const q=c.current;
  const score=currentMonitorScore(displayMonitorScore(c.history[q]?.score,investor),q,data.maxAgeDays);
  const quarter=c.history[q]||{};
  const headline=node('strong',Number.isFinite(score)?String(score):'Insufficient current data');
  const headlineColor=healthDialColor(score,100);
  if(headlineColor)headline.style.color=headlineColor;
  scorebox.append(node('span',investor?'Macro conditions score':'Composite health','hm-kicker'),headline,node('small',q+(investor?' · Higher means less pressure':' · Higher is healthier')));
  scorebox.append(btn('Composite history',()=>select(compositeField)));
  const other=investor?country:country.pressure;
  if(other){
    const otherScore=currentMonitorScore(displayMonitorScore(other.history[other.current]?.score,!investor),other.current,data.maxAgeDays);
    scorebox.append(node('small',(investor?'Economic health':'Global macro conditions')+' · '+fmt(otherScore)+' / 100 · '+other.current));
  }
  const summary=div('hm-summary');
  const ranked=fields.map(f=>({f,...current(f)})).filter(x=>Number.isFinite(x.heat)).sort((a,b)=>b.heat-a.heat);
  const counts=div('hm-counts');
  for(const s of ['Hot','Warm','Cool'])counts.append(node('b',ranked.filter(x=>band(x.heat)===s).length+' '+s,s.toLowerCase()));
  summary.append(counts);
  if(quarter.drivers?.length){
    summary.append(node('small',(investor?'Largest deductions from 100':'Top contributors to pressure')+' · '+q));
    const drivers=div('hm-drivers');
    for(const d of quarter.drivers.slice(0,3))drivers.append(node('span',d.group+(investor?' −':' +')+fmt(d.pressurePoints)+' pts'));
    summary.append(drivers);
  }
  if(investor)summary.append(node('small',(quarter.coverage??0)+' / '+scored.length+' composite inputs · '+q));
  else if(Number.isFinite(quarter.domesticScore))summary.append(node('small','Domestic conditions · '+quarter.domesticScore+' / 100 · '+q));
  summary.append(node('small',ranked.length+' of '+fields.length+' indicators rated · Build '+data.asOf));
  if(!Number.isFinite(score)){
    const missing=scored.filter(f=>!Number.isFinite(quarter.inputs?.[f.key]?.heat));
    if(missing.length)summary.append(node('small','Missing eligible inputs · '+missing.map(f=>f.label).join(', ')));
  }
  const dial=healthDial(score??null,'Composite '+title.toLowerCase(),q,100);dial.classList.add('hm-dial');
  top.append(dial,scorebox,summary);board.append(top);
  const monitor=panel('Indicator pressure','pressure'),toolbar=div('hm-toolbar'),pick=node('select');
  const pickLabel=node('label','Compare with ');pickLabel.append(pick);
  pick.add(new Option('Overview · three events',''));
  for(const [label,es] of [['Economic events',events],['Calendar years',episodes.slice(events.length)]]){
    const group=node('optgroup');group.label=label;for(const e of es)group.append(new Option(e.name,e.id));pick.append(group);
  }
  pick.value=episode?.id||'';
  const context=div('hm-muted');toolbar.append(pickLabel,context);monitor.append(toolbar);
  const legend=div('hm-legend');monitor.append(legend);
  function legendItem(text,cls,color){
    const item=node('span'),mark=node('i',undefined,cls);mark.setAttribute('aria-hidden','true');
    mark.style.color=color;item.append(mark,text);return item;
  }
  const thermo=div('hm-thermo'),tip=chartTooltip(thermo);monitor.append(thermo);board.append(monitor);
  const detail=panel('Metric history','history');detail.tabIndex=-1;board.append(detail);
  const scorecard=panel('Scorecard by group','scorecard');board.append(scorecard);
  function select(f){
    active=f;save();paint();detail.focus({preventScroll:true});detail.scrollIntoView({block:'start',behavior:'instant'});
  }
  function attachReadings(button,f,r,refs,diff){
    bindMark(button,tip,()=>[f.label,[
      ['Latest',r?differenceFormat.format(r[1])+' '+f.unit:'No reading','#72b8d5',r?.[0]],
      ...refs.map(({event,row,color})=>[event.name,row?differenceFormat.format(row[1])+' '+f.unit:'No observation',color,row?.[0]]),
      ...(diff?[['Latest minus reference',diff.amount,{cool:'#54d5ab',hot:'#ff818c',unrated:'#9daebd'}[diff.tone],diff.meaning]]:[])
    ]]);
  }
  function renderThermo(){
    thermo.replaceChildren();
    thermo.classList.toggle('hm-multi',!episode);
    const head=div('hm-line hm-scale');
    for(const text of ['Metric','Cool · Warm · Hot','Latest',...(episode?['Reference event','Difference']:[]),'Pressure'])head.append(node('span',text));
    thermo.append(head);
    const sorted=[...fields].sort((a,b)=>(current(b).heat??-1)-(current(a).heat??-1));
    for(const f of sorted){
      const {r,heat,dated}=current(f),refs=references(f),b=btn('',()=>select(f));b.className='hm-line';
      b.setAttribute('aria-pressed',String(active===f));
      b.append(node('span',f.label),stressTrack(heat,refs),comparisonCell('Latest',figure(r?.[1],f.unit),r?.[0]?.length===4?r[0]+' · latest annual':r?.[0]));
      let diff;
      if(episode){
        const ref=refs[0].row;diff=compareReadings(f,r,ref);
        b.append(comparisonCell('Reference event',figure(ref?.[1],f.unit),ref?.[0]),
          comparisonCell('Difference',diff.amount,r && ref?diff.meaning:null,diff.tone));
      }
      b.append(dated?node('b','Dated','hm-muted'):signal(heat));
      attachReadings(b,f,r,refs,diff);thermo.append(b);
    }
  }
  function renderDetail(){
    detail.replaceChildren(node('h2',active.label));
    const f=active,{r,heat,dated}=current(f),refs=references(f);
    const tools=div('hm-toolbar'),ranges=div('hm-ranges');
    for(const key of (episode?['5Y','10Y','All','Episode']:['5Y','10Y','All'])){
      const b=btn(key,()=>{range=key;renderDetail();});b.setAttribute('aria-pressed',String(range===key));ranges.append(b);
    }
    tools.append(node('span',f.group+' · '+f.unit,'hm-kicker'),ranges);detail.append(tools);
    const body=div('hm-detail'),plot=div('hm-plot'),stats=div('hm-stats');
    historyPlot(plot,f,events,refs,range);
    function stat(name,value,sub,host=stats){
      const item=div('hm-stat');item.append(node('small',name),node('b',value));if(sub)item.append(node('small',sub));host.append(item);return item;
    }
    stat('Latest reading',figure(r?.[1],f.unit),r?.[0]);
    stat(f.key==='composite'?'Underlying pressure':'Pressure',dated?'Dated':band(heat),fmt(heat)+' / 100');
    if(!investor && f.key!=='composite')stat('Historical median',figure(f.normal,f.unit),'Year-end readings · 2004–19');
    if(investor && f.key!=='composite'){
      const weight=f.core?fmt(100*f.weight)+'%':'Supplementary';
      const weightRow=stat('Composite weight',weight);
      const dialog=node('dialog',undefined,'hm-scoring-dialog');
      const heading=node('h2',f.label+' · Scoring details');heading.id='hm-scoring-heading';
      dialog.setAttribute('aria-labelledby',heading.id);
      dialog.append(heading);
      stat('Composite weight',weight,null,dialog);
      if(f.core && Number.isFinite(f.threshold))stat('100 pressure at',figure(f.threshold,f.unit),null,dialog);
      const input=quarter.inputs?.[f.key];
      if(input)stat('Points deducted · '+q,fmt(input.pressurePoints)+' pts',input.period,dialog);
      const quote=f.quotes?.[r?.[0]];
      if(Number.isFinite(quote?.referenceLevel) && (f.quoteUnit || ['policy_change','yield_change'].includes(f.key))){
        const unit=f.quoteUnit||'%';
        stat('Observed level',figure(quote.level,unit),quote.date,dialog);
        stat('Earlier level',figure(quote.referenceLevel,unit),quote.referenceDate,dialog);
      }
      dialog.append(node('p',f.rationale),btn('Close',()=>dialog.close()));
      const open=btn('Scoring details',()=>dialog.showModal());open.className='hm-stat-link';
      open.setAttribute('aria-haspopup','dialog');
      const action=node('small');action.append(open);weightRow.append(action);
      detail.append(dialog);
    }
    if(f.target)stat('Inflation target',pctTarget(f.target), 'At latest observation');
    for(const {event,row:ref} of refs){
      let comparison='No event reading';
      if(ref)comparison=ref[0]+' · '+band(ref[2])+(f.key==='composite'?' pressure':'')+(ref[2]===null?'':' '+ref[2]+'/100');
      else if(investor && f.key==='composite'){
        const coverage=Object.entries(c.history).filter(([q])=>month(q)>=event.start && month(q)<=event.end)
          .map(([,quarter])=>quarter.coverage).filter(Number.isFinite);
        if(coverage.length)comparison='Best coverage: '+Math.max(...coverage)+' of '+scored.length+' inputs';
      }
      stat(event.name,figure(ref?.[1],f.unit),comparison);
    }
    body.append(plot,stats);detail.append(body,node('p',f.summary||f.rationale,'hm-rationale'));
    if(f.key==='composite'){detail.append(link('Index methodology ↓','#method'));return;}
    const source=div('hm-source');source.append('Source · ');
    if(r && f.sources[r[3]]?.[1])source.append(link(f.sources[r[3]][0],f.sources[r[3]][1]));
    if(f.key==='prices' && c.targetUrl)source.append(' · ',link('Inflation target',c.targetUrl));
    for(const [i,[name,url]] of f.sources.entries())if(url && i!==r?.[3])source.append(' · ',link(name,url));
    detail.append(source);
  }
  function renderGroups(){
    scorecard.replaceChildren(node('h2','Scorecard by group'));
    scorecard.classList.toggle('hm-score-overview',!episode);
    const key=node('small',episode?'Latest and event readings · ':'Change from previous period · ','hm-muted');
    key.append(node('span','Green = better','cool'),' · ',node('span','Red = worse','hot'));
    scorecard.append(key);
    const captions=div('hm-score-row hm-muted');
    captions.append(node('span','Indicator'),node('span','Latest reading'));
    if(episode)captions.append(node('span',episode.name));
    captions.append(node('span','Pressure'));
    scorecard.append(captions);
    for(const group of groups){
      scorecard.append(node('h3',group));
      for(const f of fields.filter(f=>f.group===group)){
        const {r,heat}=current(f);
        const b=btn('',()=>select(f));
        b.className='hm-score-row';
        b.append(node('span',f.label));
        if(episode){
          const ref=historical(f,episode);
          b.append(scorecardReading(f,r,ref,'—'),scorecardReading(f,ref,r,'No event reading'));
        }else{
          const prior=f.rows.at(-2);
          const gap=prior && historyBreak(f,prior,r);
          const latest=scorecardReading(f,r,gap?null:prior,'—');
          if(gap)latest.title=gap;
          else if(prior)latest.title+=' · Previous: '+figure(prior[1],f.unit)+' · '+prior[0];
          b.append(latest);
        }
        b.append(signal(heat));
        scorecard.append(b);
      }
    }
  }
  function paint(){
    legend.replaceChildren(legendItem('Current pressure','hm-legend-dot','#b6c5d3'));
    benchmarks().forEach((event,i)=>legend.append(legendItem(event.name,'hm-legend-tick',markerColors[i])));
    legend.append(node('small','Lines mark peak event pressure.'+(episode?' Difference = latest minus reference.':''),'hm-muted'));
    context.replaceChildren(episode?episode.scope+' · '+episode.start+' – '+episode.end:'');
    if(episode?.url)context.append(' · ',link('Event source ↗',episode.url));
    renderThermo();renderDetail();renderGroups();
  }
  pick.onchange=()=>{episode=episodes.find(e=>e.id===pick.value);if(!episode && range==='Episode')range='All';save();paint();};
  const method=panel('Reading the monitor','method');
  method.append(node('p','A dot marks current pressure. The tick marks the highest rated pressure observed in the selected episode. When pressure scores tie, the reference uses the most adverse reading for that indicator. For inflation this is the largest distance from the target in effect at the time. Equally adverse readings use the latest date. An unrated series shows its last observed value in that window. Shading marks event windows on the chart. Annual figures are placed at year end.'),
    ...(investor?[node('p','The global macro conditions score combines '+scored.length+' scored indicators in '+channelCount+' equally weighted channels. Each indicator measures a specific source of stress. Its detail shows the economic rationale, weight and scale. The conditions score equals 100 minus the rounded weighted pressure. A score of 100 means the indicators registered no pressure. A score of 0 means maximum pressure. The thresholds are pilot assumptions.'),
    node('p','Rate changes use quotes within 35 days of each quarter end. Monthly readings must fall in the scoring quarter. Quarterly private leverage, sovereign and external financing readings may lag one quarter. Annual readings may lag up to 15 months. Missing or stale required inputs withhold the score. Historical scores use revised data and may differ from what investors knew at the time.')]:[
    node('p','Cool is 0–33, warm is 34–66 and hot is 67–100. Most readings use their percentile among this country’s last observations in each year from 2004 through 2019, requiring eight reference years. The direction reflects the economic rationale shown for each metric. Readings are retrospective and use revised data.'),
    node('p','Inflation heat increases by 5 points per percentage point of deviation within the target band and 15 beyond it. Inflation is rated only for periods with a documented target. Euro-area members use local HICP relative to the common area objective. Positive credit gaps add 10 points per percentage point and positive debt-service gaps add 20, up to 100. These pilot scales measure pressure.'),
    node('p','Composite health is 100 minus average pressure across six equally weighted groups. Within each group the core indicators have equal weights. Reserves and the debt-service gap are supplementary. The composite uses readings ending by its reference quarter. Output, jobs and prices must be observed in the quarter. Quarterly structural data may lag four months and annual data fifteen months. Missing core inputs withhold the composite. Domestic conditions averages output, employment and price stability with equal weights. The top contributors show pressure points deducted from 100.')]),
    node('p','Current metric dots can include newer releases than the quarterly composite. Monthly, quarterly and annual dots become dated after three, six and eighteen months respectively.'));board.append(method);
  if(quarter.inputs){
    const breakdown=node('details',undefined,'hm-breakdown');
    breakdown.id='score-breakdown';
    breakdown.append(node('summary','How the '+q+' score adds up'));
    const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const label of [investor?'Channel':'Group','Indicator','Observation','Reading','Pressure','Weight','Points deducted']){
      const th=node('th',label);th.scope='col';head.append(th);
    }
    for(const f of scored){
      const input=quarter.inputs[f.key],row=body.insertRow();
      row.insertCell().textContent=f.group;
      row.insertCell().append(btn(f.label,()=>select(f)));
      row.insertCell().textContent=input?.period||'No eligible reading';
      row.insertCell().textContent=figure(input?.value,f.unit);
      row.insertCell().textContent=Number.isFinite(input?.heat)?input.heat+' / 100':'—';
      row.insertCell().textContent=fmt((input?.weight??f.weight)*100)+'%';
      row.insertCell().textContent=fmt(input?.pressurePoints);
    }
    let note;
    if(investor){
      note=Number.isFinite(quarter.score)
        ?'100 minus '+fmt(quarter.score)+' rounded pressure points gives a macro conditions score of '+fmt(displayMonitorScore(quarter.score,true))+' / 100.'
        :'A conditions score requires an eligible reading for every core indicator.';
    }else{
      if(Number.isFinite(quarter.score)){
        const deduction=Object.values(quarter.inputs).reduce((total,input)=>total+input.pressurePoints,0);
        note='Starting from 100, deduct '+fmt(deduction)+' weighted pressure points. Rounded economic health score: '+quarter.score+' / 100.';
      }else{
        note='Economic health starts at 100 and deducts weighted pressure points. A score requires an eligible reading for every core indicator.';
      }
    }
    breakdown.append(table,node('small',note));
    board.append(breakdown);
  }
  paint();
}
