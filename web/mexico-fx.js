import {setupHistory} from './detail.js';
import {assessFx} from './mexico-fx-signals.js';
import {renderFxHistory} from './mexico-fx-history.js';

const toneNames={pressure:'Pressure',support:'Support',neutral:'Context',unavailable:'Unavailable'};

function element(tag,text,cls){
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}

function sourceLink(label,url){
  if(!/^https?:\/\//i.test(url||''))return document.createTextNode(label||'');
  const a=element('a',label||'Source');
  a.href=url;return a;
}

// Five equal sectors. Scores of 1 and 5 point into the first and last sectors.
function healthDial(score){
  const ns='http://www.w3.org/2000/svg';
  function shape(tag,attrs){
    const node=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  const svg=shape('svg',{viewBox:'0 0 220 112',class:'fx-dial','aria-hidden':'true'});
  function point(angle,r){
    const rad=angle*Math.PI/180;
    return [110+r*Math.cos(rad),105-r*Math.sin(rad)];
  }
  const colors=['#e9616e','#dd975b','#c6ae67','#74be94','#35cb91'];
  colors.forEach((color,i)=>{
    const start=180-i*36;
    const path='M '+point(start-1,88).join(' ')+' A 88 88 0 0 1 '+point(start-35,88).join(' ');
    const active=score!==null && i===Math.round(score)-1;
    svg.append(shape('path',{d:path,fill:'none',stroke:color,'stroke-width':14,opacity:active?1:0.42}));
    const [x,y]=point(start-18,67);
    const tick=shape('text',{x,y,'text-anchor':'middle','dominant-baseline':'middle'});
    tick.textContent=i+1;svg.append(tick);
  });
  if(score!==null){
    const [x,y]=point(162-(score-1)*36,85);
    svg.append(shape('line',{x1:110,y1:105,x2:x,y2:y,stroke:'currentColor','stroke-width':2.5,'stroke-linecap':'round'}),shape('circle',{cx:110,cy:105,r:4,fill:'currentColor'}));
  }
  return svg;
}

function summarizeHorizon(rows){
  const votes=rows.filter(r=>r.votes && r.tone!=='unavailable');
  const pressure=votes.filter(r=>r.tone==='pressure').length;
  const support=votes.filter(r=>r.tone==='support').length;
  const score=votes.length===2 ? 3+support-pressure : null;
  return {votes,pressure,support,score};
}

function horizonExplanation(period,horizon){
  const block=element('section',undefined,'fx-horizon');
  block.append(element('h4',period));
  const phrases={pressure:'pressure on the peso',support:'support for the peso',neutral:'neutral for the peso'};
  for(const driver of horizon.votes){
    block.append(element('p',(driver.summary||driver.label)+' — '+phrases[driver.tone]+'.'));
  }
  if(horizon.score===null){
    block.append(element('small',horizon.votes.length+' of 2 signals available for this horizon.','us-muted'));
  }
  return block;
}

function healthMonitor(evidence){
  const near=summarizeHorizon(evidence.near),medium=summarizeHorizon(evidence.medium);
  const score=near.score!==null && medium.score!==null ? (near.score+medium.score)/2 : null;
  let label='Limited evidence',tone='neutral';
  if(score!==null){
    if(score===3)label=near.pressure+medium.pressure?'Mixed signals':'Balanced';
    else if(score<3){label=score===1?'Strong depreciation pressure':'Depreciation pressure';tone='pressure';}
    else{label=score===5?'Strong peso support':'Peso support';tone='support';}
  }
  const summary=element('section',undefined,'fx-summary');
  const card=element('div',undefined,'fx-outlook');
  const reading=element('div',undefined,'fx-reading');
  reading.append(element('strong',label,'fx-'+tone));
  if(score!==null)reading.append(element('span',score+' / 5'));
  card.append(healthDial(score),reading);
  summary.append(element('h3','Peso FX health monitor'),card,
    horizonExplanation('Short term · 1–4 weeks',near),
    horizonExplanation('Medium term · 3–6 months',medium));
  return summary;
}

function evidenceGroup(title,rows){
  const group=element('div',undefined,'fx-evidence-group');
  group.append(element('h3',title));
  for(const row of rows){
    const line=element('article',undefined,'fx-evidence-row');
    const h=element('h4',row.label);
    const tone=row.votes && row.tone==='neutral'?'Neutral':toneNames[row.tone];
    h.append(element('span',tone,'fx-badge fx-'+row.tone));
    line.append(h,element('p',row.detail));
    const meta=element('small',row.date||'','us-muted');
    const sources=row.sources?.length?row.sources:[row];
    for(const source of sources){
      if(!source.source && !source.url)continue;
      if(meta.textContent)meta.append(' · ');
      meta.append(sourceLink(source.source,source.url));
    }
    line.append(meta);group.append(line);
  }
  return group;
}

async function readMarket(){
  const response=await fetch('/mexico-fx.json');
  if(!response.ok)throw Error('Market snapshot unavailable');
  const data=await response.json();
  if(!data?.series)throw Error('Market series missing');
  return data;
}

export async function mountFx(host,ctx,economicData,reloadEconomy){
  host.textContent='Loading currency observations…';
  const [marketResult,econResult]=await Promise.allSettled([readMarket(),economicData]);
  const market=marketResult.value || {series:{}},economy=econResult.value || {series:{},feeds:{}};
  const today=new Date().toISOString().slice(0,10);
  const evidence=assessFx(market,economy,ctx.rates,ctx.credit,today);
  const spot=market.series.spot,rows=spot?.rows||[],last=rows.at(-1);
  const top=element('div',undefined,'fx-top');
  const marketPanel=element('div',undefined,'fx-market');
  marketPanel.append(element('h3','Peso spot · MXN per U.S. dollar'));
  if(last){
    const obs=element('p',undefined,'fx-quote');
    obs.append(element('strong',last[1].toFixed(4)),element('span','MXN per USD'));
    const dated=element('small',last[0]+' · ','us-muted');
    dated.append(sourceLink(spot.source,spot.url));
    if(spot.status!=='ok')dated.append(' · '+(spot.status==='down'?'Feed down':'Stale'));
    if(spot.status==='ok' && Date.parse(today)-Date.parse(last[0])>14*86400000)dated.append(' · Older observation');
    marketPanel.append(obs,dated);
  }else marketPanel.append(element('p','No validated peso spot observations.','us-muted'));
  top.append(healthMonitor(evidence),marketPanel);host.replaceChildren(top);
  if(last){
    const chart=element('div');
    marketPanel.append(chart,element('small','A higher chart value means a weaker peso.','us-muted'));
    setupHistory(chart,'Peso spot',rows,'','MXN per USD');
  }
  const evidenceDetails=element('details',undefined,'us-disclosure');
  evidenceDetails.append(element('summary','Pressure drivers and counterevidence'));
  const groups=element('div',undefined,'fx-evidence');
  groups.append(evidenceGroup('Market conditions · 1–4 weeks',evidence.near),evidenceGroup('External financing · 3–6 months',evidence.medium));
  evidenceDetails.append(groups);
  host.append(element('p','The gauge gives equal weight to the short and medium term. Each uses two signals, scored 1 for pressure, 3 for neutral and 5 for support. The needle appears when all four signals are available.','us-muted'),evidenceDetails,renderFxHistory(rows,market));
  if(marketResult.status==='rejected'||econResult.status==='rejected'){
    const warning=element('p',marketResult.status==='rejected'?'Market data could not load. ':'Economic data could not load. ','us-muted');
    const retry=element('button','Retry');retry.type='button';
    retry.onclick=()=>mountFx(host,ctx,reloadEconomy(),reloadEconomy);
    warning.append(retry);host.prepend(warning);
  }
}
