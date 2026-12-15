import {bindAxis} from './chart-tooltip.js';
const instruments = [
  ['direct', 'Direct investment', '#76c4f3', ''],
  ['portfolio_equity', 'Portfolio equity', '#ffab62', '6 3'],
  ['portfolio_debt', 'Portfolio debt', '#59d1ab', '2 3'],
  ['other', 'Other investment', '#bf9ce9', '8 3 2 3']
];
const sides = [['liabilities', 'Inflows · liabilities'], ['assets', 'Outflows · assets']];
const svgNS = 'http://www.w3.org/2000/svg';

function element(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function svgElement(tag, attrs, text) {
  const el = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

function recentQuarters(end) {
  const match = /^(\d{4})-Q([1-4])$/.exec(end);
  if (!match) return [];
  const last = Number(match[1]) * 4 + Number(match[2]) - 1;
  return Array.from({length: 8}, (_, i) => {
    const q = last - 7 + i;
    return Math.floor(q / 4) + '-Q' + (q % 4 + 1);
  });
}

function observation(country, instrument, side, q) {
  const v = country.series?.[instrument + '_' + side + '_flow']?.values?.[q];
  return Number.isFinite(v) ? v : null;
}

function chart(country, side, title, quarters, limit, prior) {
  const figure = element('figure');
  figure.style.cssText = 'margin:0;min-width:0';
  figure.append(element('figcaption', title));
  const svg = svgElement('svg', {viewBox:'0 0 424 182', role:'img',
    'aria-label':country.name + ' ' + title + ', in USD billions. See the exact quarterly values below.'});
  svg.style.cssText = 'display:block;width:100%;font:11px system-ui,sans-serif';
  const x = i => 48 + i * 51;
  const y = v => 81 - 63 * v / limit;
  for (const tick of [-limit, 0, limit]) {
    svg.append(svgElement('line', {x1:48, x2:405, y1:y(tick), y2:y(tick), stroke:tick===0?'#6e7c86':'#293745'}));
    svg.append(svgElement('text',{x:44,y:y(tick)+4,'text-anchor':'end',fill:'#abb9c9'},
      new Intl.NumberFormat('en-US',{notation:'compact',maximumSignificantDigits:3}).format(tick)));
  }
  const p = quarters.indexOf(prior);
  if (p >= 0) svg.append(svgElement('line',{x1:x(p),x2:x(p),y1:14,y2:148,stroke:'#829199','stroke-dasharray':'3 4'}));
  [0,3,7].forEach(i => svg.append(svgElement('text',{x:x(i),y:166,'text-anchor':i===7?'end':'middle',fill:'#abb9c9'},quarters[i])));
  const observations=quarters.map((q,i)=>({x:x(i),y:81,title:q,rows:[]}));
  let count = 0;
  for (const [key,label,color,dash] of instruments) {
    const points = quarters.map(q => observation(country,key,side,q));
    const path = points.map((v,i) => v===null?'':((i===0 || points[i-1]===null)?'M':'L')+x(i)+' '+y(v)).join(' ');
    if (path.trim()) svg.append(svgElement('path',{d:path,fill:'none',stroke:color,'stroke-width':2,'stroke-dasharray':dash}));
    points.forEach((v,i)=>{
      if(v===null) return;
      count++;
      const dot = svgElement('circle',{cx:x(i),cy:y(v),r:3,fill:color});
      observations[i].rows.push([label,v+' USD bn',color]);
      svg.append(dot);
    });
  }
  if (!count) svg.append(svgElement('text',{x:225,y:58,'text-anchor':'middle',fill:'#abb9c9'},'No reported observations'));
  bindAxis(svg,observations);
  figure.append(svg);
  return figure;
}

function valuesTable(country, quarters) {
  const detail = element('details');
  detail.append(element('summary','Exact quarterly values · '+country.name));
  const scroll = element('div');
  scroll.className = 'dashboard-scroll';
  scroll.style.overflowX='auto';
  const table=element('table');
  table.append(element('caption',country.name+' · USD billions'));
  const head=table.createTHead().insertRow();
  for(const label of ['Direction','Instrument', ...quarters]) {
    const cell=element('th',label);
    cell.scope='col';
    head.append(cell);
  }
  const body=table.createTBody();
  for(const [side,title] of sides) {
    for(const [key,label] of instruments) {
      const row=body.insertRow();
      row.insertCell().textContent=title;
      const cell=element('th',label);
      cell.scope='row';
      row.append(cell);
      quarters.forEach(q=>{
        const v=observation(country,key,side,q);
        const cell=row.insertCell();
        cell.className='neutral';
        cell.textContent=v===null?'Missing':String(v);
      });
    }
  }
  scroll.append(table);
  detail.append(scroll);
  return detail;
}

export function renderFinancing(host,{countries,period,prior}) {
  const quarters=recentQuarters(period);
  const panel=element('section');
  panel.className='dashboard-panel';
  host.replaceChildren(panel);
  if(!quarters.length || !countries?.length) {
    panel.append(element('p','Select an economy and a quarter to compare financing flows.'));
    return;
  }
  let peak=0;
  for(const country of countries) for(const [side] of sides) for(const [key] of instruments) {
    for(const q of quarters) peak=Math.max(peak,Math.abs(observation(country,key,side,q) ?? 0));
  }
  const step=peak?10**Math.floor(Math.log10(peak)):1;
  const limit=peak?Math.ceil(peak/step)*step:1;
  const bounds=quarters[0]+' through '+period;
  const compare=quarters.includes(prior)?' The vertical marker shows '+prior+'.':'';
  panel.append(element('p',bounds+' · USD billions. Positive values show net purchases of assets or net increases in liabilities. Negative values show net sales or repayments. Flow values use neutral text because their economic effect depends on what was financed. Gaps indicate missing observations.'+compare));
  const legend=element('div');
  legend.style.cssText='display:flex;gap:.4rem 1rem;flex-wrap:wrap';
  for(const [,label,color,dash] of instruments) {
    const item=element('span');
    const marker=svgElement('svg',{width:25,height:12,'aria-hidden':'true'});
    marker.append(svgElement('line',{x1:1,x2:22,y1:7,y2:7,stroke:color,'stroke-width':3,'stroke-dasharray':dash}));
    item.append(marker,document.createTextNode(' '+label));
    legend.append(item);
  }
  panel.append(legend);
  for(const country of countries) {
    panel.append(element('h3',country.name));
    const grid=element('div');
    grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:0 1rem';
    for(const [side,title] of sides) grid.append(chart(country,side,title,quarters,limit,prior));
    panel.append(grid,valuesTable(country,quarters));
    const source=country.series?.direct_liabilities_flow;
    if(source?.sourceUrl && /^https?:\/\//i.test(source.sourceUrl)) {
      const credit=element('p','Source · '), link=element('a',source.source);
      link.href=source.sourceUrl;credit.append(link);panel.append(credit);
    }
  }
}
