import {latestPeriod,periodSource} from './economic-period.js';
import {chartTooltip,bindMark} from './chart-tooltip.js';
import {attachExplanation} from './field-help.js';
import {countryCode} from './global.js';

const metrics = {
  ca_gdp: 'Current account balance / GDP',
  niip_gdp: 'Net international investment position / GDP'
};
const format = new Intl.NumberFormat('en', {maximumFractionDigits: 2});
const svgNS = 'http://www.w3.org/2000/svg';

function el(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function svg(tag, attrs, text) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function axis(values) {
  const low = Math.min(...values), high = Math.max(...values);
  const span = high - low || Math.max(1, Math.abs(low) / 10);
  const raw = span / 5;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find(n => n * magnitude >= raw) * magnitude;
  const min = Math.floor((low - span * .025) / step) * step;
  const max = Math.ceil((high + span * .025) / step) * step;
  const ticks = Array.from({length: Math.round((max - min) / step) + 1}, (_, i) => min + i * step);
  return {min, max, ticks};
}

function quadrants(metric) {
  const flow=metric==='ca_gdp';
  const negative=flow?'The country runs a current-account deficit.':'The country owes nonresidents more than its residents hold abroad.';
  const positive=flow?'The current account is balanced or in surplus.':'External assets equal or exceed external liabilities.';
  return [
    {label:'Higher pressure',fill:'#6b2934',ink:'#ffced1',explanation:[negative+' Its 10-year yield is above the plotted median.',
      flow?'A deficit needs financing, and new sovereign borrowing is relatively expensive. Check how the deficit is funded and when debt comes due.':'A net debtor position coincides with relatively expensive sovereign borrowing. Check the currency and maturity of debt before judging refinancing risk.']},
    {label:'Yield pressure',fill:'#533037',ink:'#ffd5cd',explanation:[positive+' Its 10-year yield is above the plotted median.',
      'The external position offers some support, but borrowing still costs more than for the median peer. Inflation, monetary policy or fiscal concerns may help explain the yield.']},
    {label:'External exposure',fill:'#344b36',ink:'#d8edc0',explanation:[negative+' Its 10-year yield is at or below the plotted median.',
      flow?'Borrowing conditions are relatively favorable today. A persistent deficit can still leave the economy exposed if foreign funding becomes harder to obtain.':'Relatively low yields ease current borrowing costs. A large stock of external liabilities can still leave borrowers exposed to currency or refinancing shocks.']},
    {label:'Lower pressure',fill:'#153f32',ink:'#a8f0c6',explanation:[positive+' Its 10-year yield is at or below the plotted median.',
      'This is the most favorable combination on these two measures. Check debt maturities, currency and inflation separately when assessing a specific bond.']}
  ];
}

function quadrantIndex(point,median) {
  return (point.y>median?0:2)+(point.x<0?0:1);
}

export function renderScatter(host, {world, slug, routeURL}) {
  host.replaceChildren();
  for (const [key, name] of Object.entries(metrics)) {
    const panel = el('section');
    panel.className = 'dashboard-panel';
    const title = '10-year sovereign yield vs ' + name;
    const heading = el('h2', name);
    heading.id = 'yield-vulnerability-' + key;
    panel.setAttribute('aria-labelledby', heading.id);
    panel.append(heading);
    host.append(panel);
    const data = [], missing = [];
    for (const [id, country] of Object.entries(world?.countries || {})) {
      const metric = country.series?.[key];
      const period = latestPeriod(metric?.values), yield10 = country.yield10;
      const validYield = yield10?.available !== false && Number.isFinite(yield10?.value) && yield10?.date;
      if (!period || !validYield) {
        const gaps = [];
        if (!period) gaps.push('indicator');
        if (!validYield) gaps.push('dated 10-year yield');
        missing.push(country.name + ' — missing ' + gaps.join(' and '));
        continue;
      }
      const source=periodSource(metric,period.length>4);
      const cached=country.feeds?.[source.feed]?.status==='down';
      const periodLabel=period+(period.length===4?' · annual':' · quarterly')+(cached?' · cached':'');
      data.push({id, name: country.name, period:periodLabel, x: metric.values[period], y: yield10.value,
        date: yield10.date, source: yield10.source, freq: yield10.frequency, metricSource: source.source});
    }
    data.sort((a,b) => a.name.localeCompare(b.name));
    panel.append(el('p', data.length + ' economies with both observations. Each point pairs the latest available quarterly or annual indicator with the latest dated 10-year yield.'));
    if (data.length) {
      const chart = svg('svg', {class:'yield-scatter', viewBox: '0 0 720 392', role:'group', 'aria-label': title});
      const yields=data.map(d=>d.y).sort((a,b)=>a-b);
      const middle=Math.floor(yields.length/2);
      const median=yields.length%2?yields[middle]:(yields[middle-1]+yields[middle])/2;
      const zones=quadrants(key);
      const xs=data.map(d=>d.x);
      // Leave room for both headers even when most external balances have the same sign.
      const side=Math.max(1,...xs.map(Math.abs))/3;
      const X=axis([...xs,-side,side]), Y=axis(yields);
      const px = v => 70 + (v-X.min)/(X.max-X.min)*625;
      const py = v => 310 - (v-Y.min)/(Y.max-Y.min)*285;
      const splitX=px(0), splitY=py(median);
      for(const [index,zone] of zones.entries()){
        const left=index%2===0?70:splitX, right=index%2===0?splitX:695;
        const top=index<2?4:splitY, bottom=index<2?splitY:332;
        chart.append(svg('rect',{class:'quadrant-fill',x:left,y:top,width:right-left,height:bottom-top,fill:zone.fill}));
        const holder=svg('foreignObject',{x:left+3,y:index<2?4:312,width:right-left-6,height:20});
        const button=el('button',zone.label);
        button.type='button';button.className='quadrant-title';
        button.style.color=zone.ink;
        attachExplanation(button,zone.label,zone.explanation);
        holder.append(button);chart.append(holder);
      }
      for (const v of X.ticks) {
        chart.append(svg('line',{x1:px(v),x2:px(v),y1:25,y2:310,stroke:v===0?'#687782':'#293745'}),
          svg('text',{x:px(v),y:349,'text-anchor':'middle'},format.format(v)));
      }
      for (const v of Y.ticks) {
        chart.append(svg('line',{x1:70,x2:695,y1:py(v),y2:py(v),stroke:v===0?'#687782':'#293745'}),
          svg('text',{x:62,y:py(v)+4,'text-anchor':'end'},format.format(v)));
      }
      chart.append(svg('line',{x1:70,x2:695,y1:splitY,y2:splitY,stroke:'#dcceaa','stroke-dasharray':'4 3'}),
        svg('line',{x1:splitX,x2:splitX,y1:4,y2:332,stroke:'#a8b4c2','stroke-width':1}));
      chart.append(svg('text',{x:382,y:377,'text-anchor':'middle'},metrics[key] + ' (%)'),
        svg('text',{transform:'translate(18 167) rotate(-90)','text-anchor':'middle'},'10-year sovereign yield (%)'));
      const status = el('p');
      status.setAttribute('aria-live','polite');
      const describe = d => d.name + ' · ' + zones[quadrantIndex(d,median)].label + ' · ' + metrics[key] + ' ' + format.format(d.x) + '% (' + d.period +
        ') · 10-year yield ' + format.format(d.y) + '% (' + [d.date,d.freq,d.source].filter(Boolean).join(', ') + ')';
      const tip=chartTooltip(chart);
      let active;
      function highlight(point, d) {
        if (active) active.classList.remove('highlighted');
        active = point;
        point.classList.add('highlighted');
        status.textContent = describe(d);
      }
      const dots = data.slice().sort((a,b) => Number(a.id === slug) - Number(b.id === slug));
      for (const d of dots) {
        const current = d.id === slug;
        const point = svg('a',{href:routeURL('/country/'+d.id+'/'),transform:`translate(${px(d.x)} ${py(d.y)})`,
          class:'country-marker',tabindex:'0','data-current':current,'aria-label':'Open '+d.name+' country profile. '+describe(d)});
        point.append(svg('circle',{r:6.4,class:'marker-rim'}));
        const code=countryCode(d.name);
        if(code){
          // Share the atlas used by the market tables. Center a circular crop of its 16 × 12 tile.
          const holder=svg('foreignObject',{x:-6,y:-6,width:12,height:12,'aria-hidden':'true'});
          const flag=el('span');
          flag.className='flag flag-'+code;
          holder.append(flag);point.append(holder);
        }else{
          const initials=d.name.split(/\s+/).map(part=>part[0]).join('').slice(0,2);
          point.append(svg('text',{'text-anchor':'middle',y:2.2,'font-size':6.5},initials));
        }
        for (const event of ['focus','pointerenter']) point.addEventListener(event,() => highlight(point,d));
        const zone=zones[quadrantIndex(d,median)];
        bindMark(point,tip,()=>[d.name+' · '+zone.label,[
          [metrics[key],format.format(d.x)+'%',zone.fill,String(d.period)],
          ['10-year yield',format.format(d.y)+'%',zone.fill,[d.date,d.freq].filter(Boolean).join(' · ')]
        ]]);
        chart.append(point);
        if (current) highlight(point,d);
      }
      if (!active) status.textContent = 'Hover or focus a flag for values and dates. Click, tap or press Enter to open its country profile.';
      const tableDetails = el('details');
      tableDetails.append(el('summary','View plotted observations (' + data.length + ')'));
      const table = el('table');
      const header = table.createTHead().insertRow();
      for (const s of ['Economy','Quadrant',metrics[key] + ' (%)','Indicator period','Indicator source','Yield (%)','Yield date','Yield frequency','Yield source']) {
        const th = el('th',s); th.scope='col'; header.append(th);
      }
      const body = table.createTBody();
      for (const d of data) {
        const row = body.insertRow();
        for (const s of [d.name,zones[quadrantIndex(d,median)].label,format.format(d.x),d.period,d.metricSource,format.format(d.y),d.date,d.freq,d.source])
          row.insertCell().textContent = s || 'Unavailable';
      }
      const wrap = el('div'); wrap.className='dashboard-scroll'; wrap.style.overflowX='auto'; wrap.append(table);
      tableDetails.append(wrap);
      const basis=el('p','Financing pressure · Vertical split: 0% of GDP. Dashed line: median 10-year yield ('+format.format(median)+'%) across the '+data.length+' plotted economies. Yields on the median join the lower-yield group. Colors reflect the borrower’s perspective.');
      panel.append(chart,status,basis,tableDetails);
    } else panel.append(el('p','No economy has both observations for this indicator.'));
    if (missing.length) {
      const details = el('details');
      details.append(el('summary','Missing observations (' + missing.length + ')'));
      const list = el('ul');
      for (const reason of missing.sort()) list.append(el('li',reason));
      details.append(list); panel.append(details);
    }
  }
}
