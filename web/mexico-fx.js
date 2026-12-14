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

function outlook(period,rows){
  const votes=rows.filter(r=>r.votes && r.tone!=='unavailable');
  const pressure=votes.filter(r=>r.tone==='pressure').length;
  const support=votes.filter(r=>r.tone==='support').length;
  let label='Limited evidence',tone='neutral';
  if(votes.length>=2){
    if(pressure && support)label='Mixed signals';
    else if(pressure){label='Depreciation pressure';tone='pressure';}
    else if(support){label='Support for the peso';tone='support';}
    else label='Little directional change';
  }
  const block=element('div',undefined,'fx-outlook');
  block.append(element('h3',period),element('strong',label,'fx-'+tone));
  const relevant=rows.filter(r=>r.votes && (r.tone==='pressure'||r.tone==='support'));
  if(relevant.length)block.append(element('p',relevant.map(r=>r.label+' ('+toneNames[r.tone].toLowerCase()+')').join(' · ')));
  block.append(element('small',pressure+' pressure · '+support+' support · '+votes.length+' usable directional inputs','us-muted'));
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
  summary.append(outlook('Next 1–4 weeks',evidence.near),outlook('Next 3–6 months',evidence.medium));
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
  host.append(element('p','The outlook summarizes observed signals. A direction needs at least two usable inputs. Opposing signals are shown as mixed. The counts show how many signals point each way. Forecast probabilities require separate testing.','us-muted'),evidenceDetails,renderFxHistory(rows,market));
  if(marketResult.status==='rejected'||econResult.status==='rejected'){
    const warning=element('p',marketResult.status==='rejected'?'Market data could not load. ':'Economic data could not load. ','us-muted');
    const retry=element('button','Retry');retry.type='button';
    retry.onclick=()=>mountFx(host,ctx,reloadEconomy(),reloadEconomy);
    warning.append(retry);host.prepend(warning);
  }
}
