import {currentMonitorScore,displayMonitorScore} from './economic-period.js';

function el(tag,text){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  return element;
}

function monitorState(record,maxAgeDays,now){
  if(!record || !/^\d{4}-Q[1-4]$/.test(record.period) || !Array.isArray(record.missing) ||
      (record.score!==null && !Number.isFinite(record.score)) || !Number.isFinite(maxAgeDays))return 'Unavailable';
  return currentMonitorScore(record.score,record.period,maxAgeDays,now)===null?'Insufficient current data':'OK';
}

function monitorCell(row,record,state,url,investor){
  const cell=row.insertCell(), link=el('a',state);
  link.href=url;
  link.dataset.monitorStatus=state;
  cell.append(link);
  if(state==='Unavailable')return;
  cell.append(el('small',record.period+(state==='OK'?' · '+displayMonitorScore(record.score,investor)+'/100':'')));
  if(record.missing.length){
    const details=el('details'), n=record.missing.length;
    details.append(el('summary',n+' missing '+(n===1?'input':'inputs')),el('small',record.missing.join(', ')));
    cell.append(details);
  }else if(state!=='OK'){
    cell.append(el('small','Scoring quarter is outside the freshness window.'));
  }
}

function refreshCell(row,refresh,baseline,notes){
  const cell=row.insertCell();
  if(!refresh){cell.textContent='Unavailable';return;}
  const events=refresh.changes || [];
  const status=!refresh.compared ? (baseline==='Previous build unavailable'?baseline:'Baseline recorded')
    : events.length ? events.length+' changed' : refresh.sourceIssues.length?'Source check incomplete':'No observed change';
  const details=el('details');
  details.append(el('summary',status),el('small',refresh.series+' series with observations'));
  for(const [name,kind,before,after] of events){
    const period=before && after && before!==after ? before+' → '+after : after || before;
    details.append(el('div',name+' · '+kind+(period?' · '+period:'')));
  }
  if(refresh.sourceIssues.length)details.append(el('small','Cached or unavailable inputs: '+refresh.sourceIssues.join(', ')));
  cell.append(details);
  for(const [message,url] of notes || []){
    const note=el('small'),source=el('a','Source');
    source.href=url;
    note.append(document.createTextNode(message+' '),source);
    details.append(note);
  }
}

export function mountMonitorCoverage(host,ctx){
  const coverage=ctx.monitorCoverage, now=Date.now();
  const catalog={...coverage?.countries,...ctx.economy?.countries};
  const countries=Object.entries(catalog).sort(([,a],[,b])=>a.name.localeCompare(b.name));
  host.append(el('h2','Country monitor coverage'));
  if(!countries.length){
    host.append(el('p','Country monitor coverage is unavailable.'));
    return;
  }
  if(!coverage?.countries)host.append(el('p','The monitor coverage snapshot could not be loaded.'));
  const totals=['economist','investor'].map(()=>({OK:0,'Insufficient current data':0,Unavailable:0}));
  const counts={'Both OK':0,'One OK':0,'Neither OK':0,'Unavailable':0};
  const table=el('table');
  table.className='sec-table';
  table.setAttribute('aria-label','Country monitor coverage');
  const header=table.createTHead().insertRow();
  for(const title of ['Country','Economist · Economic health','Investor · Global macro conditions','Latest refresh']){
    const th=el('th',title);th.scope='col';header.append(th);
  }
  const body=table.createTBody();
  for(const [slug,{name}] of countries){
    const row=body.insertRow(), entry=coverage?.countries?.[slug];
    row.dataset.country=name.toLocaleLowerCase();
    const th=el('th',name);th.scope='row';row.append(th);
    const statuses=[];
    for(const [i,lens] of ['economist','investor'].entries()){
      const record=entry?.[lens], state=monitorState(record,coverage?.maxAgeDays,now);
      statuses.push(state);
      totals[i][state]++;
      const url=new URL(ctx.routeURL('/economy-health/'+slug+'/'),location.origin);
      if(lens==='investor')url.searchParams.set('lens','macro');
      monitorCell(row,record,state,url.href,lens==='investor');
    }
    refreshCell(row,entry?.refresh,coverage?.refresh?.baseline,entry?.sourceNotes);
    const ok=statuses.filter(s=>s==='OK').length;
    const group=statuses.includes('Unavailable')?'Unavailable':['Neither OK','One OK','Both OK'][ok];
    counts[group]++;
    row.dataset.group=group;
  }
  const summary=el('div');summary.className='monitor-coverage-totals';
  for(const [i,label] of ['Economic health','Global macro conditions'].entries()){
    const t=totals[i], card=el('div');
    card.append(el('strong',label),el('span',t.OK+' OK · '+t['Insufficient current data']+' insufficient'+(t.Unavailable?' · '+t.Unavailable+' unavailable':'')));
    summary.append(card);
  }
  const controls=el('div');controls.className='monitor-coverage-controls';
  const searchLabel=el('label','Find country '),search=el('input');search.type='search';searchLabel.append(search);
  const filterLabel=el('label','Coverage '),filter=el('select');filterLabel.append(filter);
  filter.add(new Option('All countries ('+countries.length+')',''));
  for(const [group,count] of Object.entries(counts)){
    if(group!=='Unavailable'||count)filter.add(new Option(group+' ('+count+')',group));
  }
  const countLabel=el('small');countLabel.setAttribute('role','status');
  function filterRows(){
    const query=search.value.trim().toLocaleLowerCase();
    let count=0;
    for(const row of body.rows){
      row.hidden=!row.dataset.country.includes(query) || Boolean(filter.value && row.dataset.group!==filter.value);
      if(!row.hidden)count++;
    }
    countLabel.textContent=count?count+' of '+countries.length+' shown':'No matching countries';
  }
  search.oninput=filterRows;filter.onchange=filterRows;filterRows();
  controls.append(searchLabel,filterLabel,countLabel);
  const scroll=el('div');scroll.className='monitor-coverage-scroll';scroll.tabIndex=0;
  scroll.setAttribute('role','region');scroll.setAttribute('aria-label','Monitor coverage by country');
  scroll.append(table);
  if(coverage?.asOf)summary.append(el('small','Build '+coverage.asOf));
  host.append(summary);
  const audit=coverage?.refresh;
  if(audit){
    const previous=audit.previousAt?' · Compared with '+audit.previousAt:' · '+audit.baseline;
    host.append(el('p','Refresh '+audit.checkedAt+previous));
    if(audit.sourceIssues.length){
      const details=el('details');
      details.append(el('summary',audit.sourceIssues.length+' source checks need attention'),el('p',audit.sourceIssues.join(', ')));
      host.append(details);
    }
  }
  host.append(controls,scroll);
}
