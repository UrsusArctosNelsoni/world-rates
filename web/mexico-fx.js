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

function outlook(period,rows){
  const votes=rows.filter(r=>r.votes && r.tone!=='unavailable');
  const pressure=votes.filter(r=>r.tone==='pressure').length;
  const support=votes.filter(r=>r.tone==='support').length;
  const score=votes.length>=2 ? 3+2*(support-pressure)/votes.length : null;
  const levels=['Strong pressure','Depreciation pressure','Balanced','Peso support','Strong peso support'];
  let label=score===null?'Limited evidence':levels[Math.round(score)-1];
  if(score===3 && pressure && support)label='Mixed signals';
  const tone=score===null || score===3?'neutral':score<3?'pressure':'support';
  const block=element('div',undefined,'fx-outlook');
  block.append(element('h4',period),healthDial(score));
  const reading=element('div',undefined,'fx-reading');
  reading.append(element('strong',label,'fx-'+tone));
  if(score!==null)reading.append(element('span',score.toFixed(0)+' / 5'));
  block.append(reading);
  const relevant=rows.filter(r=>r.votes && (r.tone==='pressure'||r.tone==='support'));
  if(relevant.length)block.append(element('p',relevant.map(r=>r.label+' ('+toneNames[r.tone].toLowerCase()+')').join(' · ')));
  block.append(element('small',pressure+' pressure · '+support+' support · '+votes.length+' of 2 inputs available','us-muted'));
  return block;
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
  const summary=element('div',undefined,'fx-summary');
  summary.append(element('h3','Peso FX health monitor'));
  const dials=element('div',undefined,'fx-dials');
  dials.append(outlook('Next 1–4 weeks',evidence.near),outlook('Next 3–6 months',evidence.medium));
  summary.append(dials);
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
  top.append(summary,marketPanel);host.replaceChildren(top);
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
  host.append(element('p','Each gauge averages two signals. Pressure scores 1, neutral scores 3 and support scores 5. A 3 can mean two neutral signals or two opposing signals. Both inputs must be available to show a needle.','us-muted'),evidenceDetails,renderFxHistory(rows,market));
  if(marketResult.status==='rejected'||econResult.status==='rejected'){
    const warning=element('p',marketResult.status==='rejected'?'Market data could not load. ':'Economic data could not load. ','us-muted');
    const retry=element('button','Retry');retry.type='button';
    retry.onclick=()=>mountFx(host,ctx,reloadEconomy(),reloadEconomy);
    warning.append(retry);host.prepend(warning);
  }
}
