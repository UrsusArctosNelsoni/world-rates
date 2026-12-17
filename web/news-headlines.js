export function mountHeadlines(panel, snapshot) {
  const sources = Object.entries(snapshot?.sources || {}).sort(([a], [b]) => a.localeCompare(b));
  panel.innerHTML = '<div class="panel-title"><h2>Public headlines</h2></div>';
  if (!sources.length) {
    panel.insertAdjacentHTML('beforeend', '<p>Public news feeds could not be loaded.</p>');
    return;
  }
  panel.insertAdjacentHTML('beforeend',
    '<div class="news-filters"><label>Topic <select aria-label="Topic" data-topic></select></label>' +
    '<label>Source <select aria-label="Source" data-source></select></label></div>' +
    '<p class="news-meta"></p><p class="news-status" role="status"></p>' +
    '<ul class="headline-list"></ul><button type="button" data-more>Show more headlines</button>');
  const topic = panel.querySelector('[data-topic]');
  const source = panel.querySelector('[data-source]');
  const list = panel.querySelector('ul');
  const more = panel.querySelector('[data-more]');
  const status = panel.querySelector('.news-status');
  const format = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium', timeStyle:'short', timeZone:'UTC'});
  const checked = format.format(new Date(snapshot.checkedAt));
  panel.querySelector('.news-meta').textContent = 'Past 30 days · ' + (snapshot.country ? '' : 'Up to 30 headlines per source · ') + 'Checked ' + checked + ' UTC';
  topic.add(new Option('All topics', ''));
  for (const label of [...new Set(sources.map(([, feed]) => feed.topic))].sort()) {
    topic.add(new Option(label, label));
  }
  let limit = 12;
  function setSources() {
    source.replaceChildren(new Option('All sources', ''));
    for (const [name, feed] of sources) {
      if (!topic.value || topic.value === feed.topic) source.add(new Option(name, name));
    }
  }
  function draw() {
    const matching = sources.filter(([name, feed]) =>
      (!topic.value || feed.topic === topic.value) && (!source.value || name === source.value));
    const results = matching.flatMap(([name, feed]) => feed.items.map(item => ({name, feed, item})))
      .sort((a, b) => b.item.published.localeCompare(a.item.published) || a.name.localeCompare(b.name));
    list.replaceChildren();
    for (const {name, feed, item} of results.slice(0, limit)) {
      const li = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = item.published;
      time.textContent = format.format(new Date(item.published)) + ' UTC';
      const content = document.createElement('div');
      const a = document.createElement('a');
      a.href = item.url;
      a.textContent = item.title;
      const byline = document.createElement('small');
      byline.textContent = name + ' · ' + feed.market + (feed.status === 'ok' ? '' : ' · Cached');
      content.append(a, byline);
      li.append(time, content);
      list.append(li);
    }
    const failed = matching.filter(([, feed]) => feed.status !== 'ok').map(([name]) => name);
    status.textContent = (results.length ? 'Showing ' + Math.min(limit, results.length) + ' of ' +
      results.length + ' headlines.' : 'No headlines in this period.') +
      (failed.length ? ' Latest refresh unavailable for ' + failed.join(', ') + '.' : '');
    more.hidden = results.length <= limit;
  }
  topic.onchange = () => { setSources(); limit = 12; draw(); };
  source.onchange = () => { limit = 12; draw(); };
  more.onclick = () => { limit += 12; draw(); };
  setSources();
  draw();
}
