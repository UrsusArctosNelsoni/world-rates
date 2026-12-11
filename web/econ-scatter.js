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

function annual(series) {
  return Object.entries(series?.values || {})
    .filter(([period, value]) => /^\d{4}$/.test(period) && Number.isFinite(value))
    .sort(([a], [b]) => b.localeCompare(a))[0];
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

export function renderScatter(host, {world, slug}) {
  const panel = el('section');
  panel.className = 'dashboard-panel';
  const title = '10-year sovereign yield and external vulnerability';
  const label = el('label', 'Annual indicator ');
  const select = el('select');
  select.setAttribute('aria-label', 'Annual indicator');
  for (const [key, name] of Object.entries(metrics)) {
    const option = el('option', name);
    option.value = key;
    select.append(option);
  }
  label.append(select);
  const content = el('div');
  panel.append(label, content);
  host.replaceChildren(panel);

  function draw() {
    const key = select.value;
    const data = [], missing = [];
    for (const [id, country] of Object.entries(world?.countries || {})) {
      const metric = country.series?.[key];
      const obs = annual(metric), yield10 = country.yield10;
      const validYield = yield10?.available !== false && Number.isFinite(yield10?.value) && yield10?.date;
      if (!obs || !validYield) {
        const gaps = [];
        if (!obs) gaps.push('annual indicator');
        if (!validYield) gaps.push('dated 10-year yield');
        missing.push(country.name + ' — missing ' + gaps.join(' and '));
        continue;
      }
      data.push({id, name: country.name, year: obs[0], x: obs[1], y: yield10.value,
        date: yield10.date, source: yield10.source, freq: yield10.frequency, metricSource: metric.source});
    }
    data.sort((a,b) => a.name.localeCompare(b.name));
    content.replaceChildren(el('p', data.length + ' economies with both observations. Each point pairs the latest reported annual indicator with the latest dated 10-year yield.'));
    if (data.length) {
      const scroll = el('div');
      scroll.className = 'dashboard-scroll';
      scroll.style.overflowX = 'auto';
      const chart = svg('svg', {viewBox: '0 0 720 375', role:'group', 'aria-label': title});
      chart.style.cssText = 'display:block;width:100%;min-width:460px;font:12px system-ui';
      const X = axis(data.map(d => d.x)), Y = axis(data.map(d => d.y));
      const px = v => 70 + (v-X.min)/(X.max-X.min)*625;
      const py = v => 310 - (v-Y.min)/(Y.max-Y.min)*285;
      for (const v of X.ticks) {
        chart.append(svg('line',{x1:px(v),x2:px(v),y1:25,y2:310,stroke:v===0?'#687782':'#293745'}),
          svg('text',{x:px(v),y:332,'text-anchor':'middle'},format.format(v)));
      }
      for (const v of Y.ticks) {
        chart.append(svg('line',{x1:70,x2:695,y1:py(v),y2:py(v),stroke:v===0?'#687782':'#293745'}),
          svg('text',{x:62,y:py(v)+4,'text-anchor':'end'},format.format(v)));
      }
      chart.append(svg('text',{x:382,y:360,'text-anchor':'middle'},metrics[key] + ' (%)'),
        svg('text',{transform:'translate(18 167) rotate(-90)','text-anchor':'middle'},'10-year sovereign yield (%)'));
      const status = el('p');
      status.setAttribute('aria-live','polite');
      const describe = d => d.name + ' · ' + metrics[key] + ' ' + format.format(d.x) + '% (' + d.year +
        ') · 10-year yield ' + format.format(d.y) + '% (' + [d.date,d.freq,d.source].filter(Boolean).join(', ') + ')';
      let active;
      function highlight(point, d) {
        if (active) active.setAttribute('r',active.dataset.current === 'true' ? '6' : '4.5');
        active = point;
        point.setAttribute('r','7');
        status.textContent = describe(d);
      }
      const dots = data.slice().sort((a,b) => Number(a.id === slug) - Number(b.id === slug));
      for (const d of dots) {
        const current = d.id === slug;
        const point = svg('circle',{cx:px(d.x),cy:py(d.y),r:current?6:4.5,
          fill:current?'#ffab35':'#69b9de',stroke:'#162434','stroke-width':1,tabindex:'0',
          'data-current':current,role:'img','aria-label':describe(d)});
        point.append(svg('title',{},describe(d)));
        for (const event of ['focus','pointerenter','click']) point.addEventListener(event,() => highlight(point,d));
        chart.append(point);
        if (current) highlight(point,d);
      }
      if (!active) status.textContent = 'Hover, tap or focus a country point to inspect its values and dates.';
      scroll.append(chart);
      const tableDetails = el('details');
      tableDetails.append(el('summary','View plotted observations (' + data.length + ')'));
      const table = el('table');
      const header = table.createTHead().insertRow();
      for (const s of ['Economy',metrics[key] + ' (%)','Indicator year','Indicator source','Yield (%)','Yield date','Yield frequency','Yield source']) {
        const th = el('th',s); th.scope='col'; header.append(th);
      }
      const body = table.createTBody();
      for (const d of data) {
        const row = body.insertRow();
        for (const s of [d.name,format.format(d.x),d.year,d.metricSource,format.format(d.y),d.date,d.freq,d.source])
          row.insertCell().textContent = s || 'Unavailable';
      }
      const wrap = el('div'); wrap.className='dashboard-scroll'; wrap.style.overflowX='auto'; wrap.append(table);
      tableDetails.append(wrap);
      content.append(scroll,status,tableDetails);
    } else content.append(el('p','No economy has both observations for this indicator.'));
    if (missing.length) {
      const details = el('details');
      details.append(el('summary','Missing observations (' + missing.length + ')'));
      const list = el('ul');
      for (const reason of missing.sort()) list.append(el('li',reason));
      details.append(list); content.append(details);
    }
  }
  select.addEventListener('change',draw);
  draw();
}
