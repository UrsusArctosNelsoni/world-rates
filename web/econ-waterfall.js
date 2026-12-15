import {yearChange} from './economy-statement.js';
import {chartTooltip,bindMark} from './chart-tooltip.js';
const components = [['goods', 'Goods'], ['services', 'Services'], ['primary_income', 'Primary income'], ['secondary_income', 'Secondary income']];
const format = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});

function element(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function row(country, key, label, prior, period) {
  const values = country.series?.[key]?.values || {};
  const previous = Number.isFinite(values[prior]) ? values[prior] : null;
  const current = Number.isFinite(values[period]) ? values[period] : null;
  return {key, label, previous, current, delta: previous !== null && current !== null ? current - previous : null};
}

function table(rows, prior, period) {
  const wrapper = element('div');
  wrapper.className = 'dashboard-scroll';
  const grid = element('table');
  const head = grid.createTHead().insertRow();
  for (const label of ['USD billions', prior, period, 'Change']) {
    const cell = element('th', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = grid.createTBody();
  for (const item of rows) {
    const tr = body.insertRow(), name = element('th', item.label);
    name.scope = 'row';
    tr.append(name);
    const signal=yearChange(item.key,item.current,item.previous);
    for (const field of ['previous','current','delta']) {
      const value=item[field], cell=tr.insertCell();
      cell.textContent=value===null?'Unavailable':format.format(value);
      if(field!=='previous'){
        cell.className=signal?.tone || 'neutral';
        if(signal)cell.title=signal.tone+' vs '+prior+'. '+signal.reason;
      }
    }
  }
  wrapper.append(grid);
  return wrapper;
}

function svg(tag, attrs, text) {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key,value] of Object.entries(attrs)) shape.setAttribute(key,value);
  if (text !== undefined) shape.textContent = text;
  return shape;
}

function plot(steps, country, drilldowns) {
  const height = steps.length * 34 + 34;
  const chart = svg('svg', {viewBox:'0 0 680 '+height, role:'group', 'aria-label':country+' current-account bridge in USD billions. Exact observations follow in the table.'});
  chart.style.cssText = 'width:100%;min-width:510px;display:block;font:13px monospace;color:inherit';
  const low = Math.min(0,...steps.flatMap(s=>[s.start,s.end]));
  const high = Math.max(0,...steps.flatMap(s=>[s.start,s.end]));
  const x = v => 155 + 410 * (v-low) / (high-low || 1);
  chart.append(svg('line',{x1:x(0),x2:x(0),y1:14,y2:height-14,stroke:'currentColor',opacity:.45}));
  const tip=chartTooltip(chart);
  steps.forEach((step,index) => {
    const y = 18 + index * 34;
    const change = step.end-step.start;
    const bar = svg('rect',{x:Math.min(x(step.start),x(step.end)),y,width:Math.max(1,Math.abs(x(step.end)-x(step.start))),height:17,fill:step.total?'#eab671':step.tone==='favorable'?'#4adaab':step.tone==='adverse'?'#ff858d':'#aab5c4'});

    const group=svg('g',{});
    const details=drilldowns.get(step.key);
    if(details) {
      group.setAttribute('role','button');
      group.setAttribute('tabindex','0');
      group.setAttribute('aria-label','Open '+step.label+' exports and imports');
      group.style.cursor='pointer';
      group.append(svg('rect',{x:0,y,width:680,height:24,fill:'transparent'}));
      const open=()=>{
        details.open=true;
        details.querySelector('summary').focus({preventScroll:true});
        details.scrollIntoView({block:'nearest'});
      };
      group.addEventListener('click',open);
      group.addEventListener('keydown',event=>{
        if(event.key==='Enter' || event.key===' ') {event.preventDefault();open();}
      });
    }
    group.append(svg('text',{x:4,y:y+14,fill:'currentColor'},step.label),bar,
      svg('text',{x:675,y:y+14,'text-anchor':'end',fill:'currentColor'},format.format(change)));
    group.setAttribute('tabindex','0');
    group.setAttribute('aria-label',step.label+' · '+format.format(change)+' USD billions');
    bindMark(group,tip,()=>[step.label,[[step.total?'Total':'Change',format.format(change)+' USD bn',bar.getAttribute('fill')]]]);
    chart.append(group);
    if(index < steps.length-1) chart.append(svg('line',{x1:x(step.end),x2:x(step.end),y1:y+17,y2:y+34,stroke:'currentColor','stroke-dasharray':'2 3',opacity:.5}));
  });
  const scroll=element('div');scroll.className='dashboard-scroll';scroll.style.overflowX='auto';scroll.append(chart);
  return scroll;
}

export function renderWaterfall(host,{countries,period,prior}) {
  host.replaceChildren();
  for (const country of countries) {
    const panel=element('section');panel.className='dashboard-panel';host.append(panel);
    const total=row(country,'current_account','Current account',prior,period);
    const drilldowns=new Map(['goods','services'].map(key=>[key,element('details')]));
    const parts=components.map(([key,label])=>row(country,key,label,prior,period));
    panel.append(element('h3',country.name+' · Current-account bridge'),element('p',prior+' → '+period+' · USD billions'));
    const residual={label:'Reconciliation residual',previous:null,current:null,delta:null};
    for(const field of ['previous','current','delta']) {
      if(total[field]!==null && parts.every(part=>part[field]!==null)) {
        residual[field]=total[field]-parts.reduce((sum,part)=>sum+part[field],0);
        if(Math.abs(residual[field])<1e-10) residual[field]=0;
      }
    }
    if(total.previous!==null && total.current!==null) {
      const steps=[{label:prior,start:0,end:total.previous,total:true}];
      let running=total.previous;
      for(const part of parts) {
        if(part.delta===null)continue;
        steps.push({key:part.key,label:part.label,start:running,end:running+part.delta,tone:yearChange(part.key,part.current,part.previous)?.tone});
        running+=part.delta;
      }
      const incomplete=residual.delta===null;
      steps.push({label:incomplete?'Unallocated change':'Residual',start:running,end:total.current},
        {label:period,start:0,end:total.current,total:true});
      panel.append(plot(steps,country.name,drilldowns));
      if(incomplete)panel.append(element('p','Unallocated change includes components missing from either quarter and any reconciliation difference.'));
    } else {
      panel.append(element('p','The bridge requires a reported current-account balance in both quarters. Available components appear below.'));
    }
    const legend=element('p','Green indicates easing financing pressure, red indicates rising pressure. Gray indicates an unchanged or context-dependent movement.');
    legend.className='statement-legend';
    panel.append(legend,table([...parts,residual,total],prior,period));
    for(const [key,label] of components.slice(0,2)) {
      const details=drilldowns.get(key);
      details.append(element('summary',label+' · exports and imports'));
      const exports=row(country,key+'_exports','Exports (credits)',prior,period);
      const imports=row(country,key+'_imports','Imports (debits)',prior,period);
      details.append(element('p','The trade balance equals exports less imports. A rise in imports reduces the balance.'),table([exports,imports,parts.find(p=>p.key===key)],prior,period));
      panel.append(details);
    }
    const feed=country.series?.current_account;
    if(feed?.source || feed?.sourceUrl) {
      const credit=element('p','Source · ');
      const link=element('a',feed.source || 'IMF Balance of Payments');
      link.href=/^https?:\/\//i.test(feed.sourceUrl || '') ? feed.sourceUrl : 'https://data.imf.org/en/datasets/IMF.STA:BOP';
      credit.append(link);
      panel.append(credit);
    }
  }
}
