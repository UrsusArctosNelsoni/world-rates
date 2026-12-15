import {chartTooltip,bindMark} from './chart-tooltip.js';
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
function healthDial(score,title,label){
  const ns='http://www.w3.org/2000/svg';
  function shape(tag,attrs){
    const node=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  const svg=shape('svg',{viewBox:'0 0 220 112',class:'fx-dial',role:'img',tabindex:0,'aria-label':title+' · '+label});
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
  bindMark(svg,chartTooltip(svg),()=>[title,[[label,score===null?'—':score+' / 5',colors[Math.round(score)-1]||'#a4b1c0']]]);
  return svg;
}

function summarizeHorizon(rows){
  const votes=rows.filter(r=>r.votes && r.tone!=='unavailable');
  const pressure=votes.filter(r=>r.tone==='pressure').length;
  const support=votes.filter(r=>r.tone==='support').length;
  const score=votes.length===2 ? 3+support-pressure : null;
  return {votes,pressure,support,score};
}

function horizonExplanation(period,horizon,subject,contextNote){
  const block=element('section',undefined,'fx-horizon');
  block.append(element('h4',period));
  if(contextNote)block.append(element('p',contextNote));
  const phrases={pressure:'pressure on '+subject,support:'support for '+subject,neutral:'neutral for '+subject};
  for(const driver of horizon.votes){
    block.append(element('p',(driver.summary||driver.label)+' — '+phrases[driver.tone]+'.'));
  }
  if(horizon.score===null && !contextNote){
    block.append(element('small',horizon.votes.length+' of 2 signals available for this horizon.','us-muted'));
  }
  return block;
}

function healthMonitor(evidence,profile){
  const near=summarizeHorizon(evidence.near),medium=summarizeHorizon(evidence.medium);
  const {fundingOnly,code,unknown}=profile;
  const subject=fundingOnly?'external funding':code==='MXN'?'the peso':code||'the currency';
  const subjectLabel=code==='MXN'?'Peso':code||'Currency';
  const title=fundingOnly?'External funding monitor · '+code:subjectLabel+' FX health monitor';
  let score=null;
  if(!unknown){
    if(fundingOnly)score=medium.score;
    else if(near.score!==null && medium.score!==null)score=(near.score+medium.score)/2;
  }
  let label=unknown?'Currency coverage unavailable':'Limited evidence',tone='neutral';
  if(score!==null){
    if(score===3)label=(fundingOnly?medium.pressure:near.pressure+medium.pressure)?'Mixed signals':'Balanced';
    else if(score<3){label=fundingOnly?'Funding pressure':score===1?'Strong depreciation pressure':'Depreciation pressure';tone='pressure';}
    else{label=fundingOnly?'Stronger external buffers':(score===5?'Strong ':'')+subjectLabel+' support';tone='support';}
  }
  const summary=element('section',undefined,'fx-summary');
  const card=element('div',undefined,'fx-outlook');
  const reading=element('div',undefined,'fx-reading');
  reading.append(element('strong',label,'fx-'+tone));
  if(score!==null)reading.append(element('span',score+' / 5'));
  card.append(healthDial(score,title,label),reading);
  summary.append(element('h3',title),card);
  if(profile.note)summary.append(element('p',profile.note,'us-muted'));
  const spotContext=evidence.near.find(row=>!row.votes && row.summary);
  const shortNote=fundingOnly?(spotContext?spotContext.summary+'.':'A recent four-week change in the published reference rate is unavailable.'):unknown?'A single verified currency is needed to assess exchange-rate direction.':'';
  summary.append(horizonExplanation('Short term · 1–4 weeks',near,subject,shortNote),
    horizonExplanation('Medium term · 3–6 months',medium,subject,unknown?'Country financing and credit observations are listed under the drivers below.':''));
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

const issuers={
  USD:'united-states',EUR:'euro-area',GBP:'united-kingdom',AUD:'australia',NZD:'new-zealand',
  CHF:'switzerland',DKK:'denmark',NOK:'norway',ILS:'israel',INR:'india',ZAR:'south-africa',
  MAD:'morocco',CAD:'canada',TRY:'turkey',RUB:'russia',XCD:null,XOF:null,XAF:null,XPF:null
};

function currencyProfile(ctx,slug){
  const entry=ctx.fxIndex?.countries?.[slug] || (slug==='mexico'?{code:'MXN',regime:'other'}:{});
  const code=entry.code;
  const peg=['usd-peg','peg'].includes(entry.regime);
  const unknown=!code || entry.regime==='unmapped';
  const fundingOnly=peg || entry.regime==='multiple' || entry.restrictedMarket===true;
  const basket=code==='USD';
  const shared=!fundingOnly && issuers[code]!==slug && (entry.shared || entry.regime==='shared' || Object.hasOwn(issuers,code));
  const issuer=shared?issuers[code]:slug;
  const country=ctx.names[slug];
  const note=unknown?'The profile has no verified single-currency mapping.':peg?
    'The currency is linked to '+(entry.anchor || (entry.regime==='usd-peg'?'USD':'another currency'))+'. The gauge measures local external funding pressure. A change in the peg requires a separate assessment.':
    fundingOnly?'The chart follows the published '+code+' reference rate. '+(entry.restrictedMarket?'Official rates may differ from rates available in local markets. ':'More than one currency is used ('+entry.tenders+'). ')+'The gauge assesses local external funding conditions.':
    basket?'USD is assessed against the Federal Reserve’s broad trade-weighted basket. U.S. currency signals apply across dollar users.':
    shared?'The exchange rate and directional signals refer to '+code+' across its monetary area. Financing flows and credit ratings below refer to '+country+'.':'';
  return {...entry,country,code,peg,fundingOnly,unknown,shared,issuer,policyCountry:ctx.names[issuer],restricted:fundingOnly||unknown,
    reference:basket?'basket':'USD',note};
}

async function readJson(path){
  const response=await fetch(path);
  if(!response.ok)throw Error('Snapshot unavailable');
  return response.json();
}

async function readMarket(slug,profile){
  if(slug==='mexico')return readJson('/mexico-fx.json');
  if(profile.unknown)return {series:{}};
  const broad=readJson('/fx/broad-dollar.json');
  const spot=profile.reference==='basket'?broad:readJson('/fx/'+encodeURIComponent(profile.code)+'.json');
  const [d,s]=await Promise.allSettled([broad,spot]);
  return {series:{dollar:d.value,spot:s.value},partial:d.status==='rejected'||s.status==='rejected'};
}

function stableReference(spot,today){
  if(spot?.status!=='ok' || spot.frequency!=='daily' || !spot.rows?.length)return false;
  const end=Date.parse(spot.rows.at(-1)[0]),day=86400000;
  if(Date.parse(today)-end>14*day)return false;
  const recent=spot.rows.filter(([d,v])=>Date.parse(d)>=end-180*day && Number.isFinite(v) && v>0);
  if(recent.length<40 || end-Date.parse(recent[0][0])<150*day)return false;
  const values=recent.map(([,v])=>v);
  return Math.max(...values)/Math.min(...values)-1<0.001;
}

const quoteFormat = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:6});
const periodNames = {'1d':'Past day','1w':'Past week','5y':'Past 5 years','10y':'Past 10 years','1m':'Past month','3m':'Past 3 months','6m':'Past 6 months',YTD:'Year to date','1y':'Past year',All:'All time'};

function fxPerformance(node, {period, start, end}, changeUnit) {
  const label = periodNames[period] || 'Selected range';
  node.className = 'fx-performance';
  node.removeAttribute('title');
  if (!start || !end || start[0] === end[0] || !(start[1] > 0)) {
    node.textContent = '— · ' + label;
    node.title = 'A starting and ending observation are needed for this comparison.';
    return;
  }
  const points = end[1] - start[1];
  const percent = points / start[1] * 100;
  const sign = points > 0 ? '+' : points < 0 ? '−' : '';
  const arrow = points > 0 ? '↑ ' : points < 0 ? '↓ ' : '';
  if (points) node.classList.add(points > 0 ? 'pos' : 'neg');
  node.textContent = arrow + sign + Math.abs(percent).toFixed(2) + '% (' + sign +
    quoteFormat.format(Math.abs(points)) + ' ' + changeUnit + ') · ' + label;
  node.title = start[0] + ' (' + quoteFormat.format(start[1]) + ') → ' +
    end[0] + ' (' + quoteFormat.format(end[1]) + ')';
}

export async function mountFx(host,ctx,slug,economicData,readEconomy){
  host.textContent='Loading currency observations…';
  if(!ctx.fxIndex && slug!=='mexico'){
    try{ctx.fxIndex=await readJson('/fx/index.json');}catch{ /* Other profile sections still have independent data. */ }
  }
  const directoryMissing=!ctx.fxIndex && slug!=='mexico';
  const profile=currencyProfile(ctx,slug);
  const issuerData=profile.shared && profile.issuer && profile.issuer!==slug ? readEconomy(profile.issuer) : null;
  const [marketResult,econResult,issuerResult]=await Promise.allSettled([readMarket(slug,profile),economicData,issuerData]);
  const market=marketResult.value || {series:{}},economy=econResult.value || {series:{},feeds:{}};
  profile.currencyEconomy=issuerResult.value || (profile.issuer===slug?economy:null);
  const today=new Date().toISOString().slice(0,10);
  if(!profile.fundingOnly && !profile.unknown && !profile.shared && profile.reference==='USD' && stableReference(market.series.spot,today)){
    profile.fundingOnly=true;
    profile.restricted=true;
    profile.note='The published reference rate varied by less than 0.1% over the past six months. The gauge tracks local funding conditions while the observed range is this narrow.';
  }
  const evidence=assessFx(market,economy,ctx.rates,ctx.credit,today,profile);
  const spot=market.series.spot,rows=spot?.rows||[],last=rows.at(-1);
  const basket=profile.reference==='basket',unit=basket?'Index points':(profile.code||'Local currency')+' per USD';
  const priceTitle=basket?'Broad U.S. dollar index':profile.unknown?'Exchange rate':unit+(spot?.frequency?' · '+spot.frequency:'')+' exchange rate';
  const top=element('div',undefined,'fx-top');
  const marketPanel=element('div',undefined,'fx-market');
  marketPanel.id='fx-exchange-rate';marketPanel.dataset.fxTopic='Exchange rate';
  marketPanel.append(element('h3',priceTitle));
  let onRangeChange;
  if(last){
    const obs=element('p',undefined,'fx-quote');
    const quote=element('strong',quoteFormat.format(last[1]));
    obs.append(quote,element('span',unit));
    const date=element('time',last[0]);
    date.dateTime=last[0];
    const dated=element('small',undefined,'us-muted');
    dated.append(date,' · ',sourceLink(spot.source,spot.url));
    const performance=element('span');
    performance.setAttribute('role','status');
    obs.append(performance);
    onRangeChange=range=>{
      const end=range.end;
      quote.textContent=end?quoteFormat.format(end[1]):'—';
      date.textContent=end?end[0]:'No observation';
      date.dateTime=end?.[0] || '';
      fxPerformance(performance,range,basket?'pts':unit);
    };
    if(spot.status!=='ok')dated.append(' · '+(spot.status==='down'?'Feed down':'Stale'));
    if(spot.status==='ok' && Date.parse(today)-Date.parse(last[0])>({annual:730,monthly:62}[spot.frequency]||14)*86400000)dated.append(' · Older observation');
    marketPanel.append(obs,dated);
  }else marketPanel.append(element('p','No published exchange-rate observations are available for this profile.','us-muted'));
  top.append(healthMonitor(evidence,profile),marketPanel);host.replaceChildren(top);
  if(last){
    const chart=element('div');
    marketPanel.append(chart,element('small',basket?'A higher index means a stronger U.S. dollar.':'A higher value means a weaker '+profile.code+' against USD.','us-muted'));
    setupHistory(chart,priceTitle,rows,'',unit,onRangeChange,spot.frequency || 'daily');
    if(spot.note)marketPanel.append(element('p',spot.note,'us-muted'));
  }
  const evidenceDetails=element('details',undefined,'us-disclosure');
  evidenceDetails.id='fx-drivers';evidenceDetails.dataset.fxTopic='Pressure drivers';
  evidenceDetails.append(element('summary','Pressure drivers and counterevidence'));
  const groups=element('div',undefined,'fx-evidence');
  groups.append(evidenceGroup('Market conditions · 1–4 weeks',evidence.near),evidenceGroup('External financing · 3–6 months',evidence.medium));
  evidenceDetails.append(groups);
  const method=profile.fundingOnly?'The external funding gauge averages the two medium-term signals. Both must be available to show a needle.':'The gauge gives equal weight to the short and medium term. Each uses two signals, scored 1 for pressure, 3 for neutral and 5 for support. The needle appears when all four signals are available.';
  if(!profile.unknown)host.append(element('p',method,'us-muted'));
  host.append(evidenceDetails);
  if(!profile.unknown){
    const history=renderFxHistory(rows,market,profile);
    history.id='fx-history';history.dataset.fxTopic='Historical comparisons';host.append(history);
  }
  host.dispatchEvent(new Event('fx-topics-ready',{bubbles:true}));
  if(directoryMissing||market.partial||[marketResult,econResult,issuerResult].some(result=>result.status==='rejected')){
    const warning=element('p',directoryMissing?'Currency directory could not load. ':marketResult.status==='rejected'||market.partial?'Market data could not load. ':'Economic data could not load. ','us-muted');
    const retry=element('button','Retry');retry.type='button';
    retry.onclick=()=>mountFx(host,ctx,slug,readEconomy(slug),readEconomy);
    warning.append(retry);host.prepend(warning);
  }
}
