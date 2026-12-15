import {prependCountryFlag} from './global.js';

function button(text, label) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = text;
  if (label) control.setAttribute('aria-label', label);
  return control;
}

export function mountPeerEditor(panel, {country, markets, recommended, render, mode = 'peers'}) {
  const benchmarkColumns = mode === 'columns';
  const heatmap = mode === 'heatmap';
  const maximum = benchmarkColumns ? 8 : 10;
  const storageKey = heatmap ? 'world-rates:heatmap-countries:v1' : benchmarkColumns ? 'world-rates:spread-columns:v1' : 'world-rates:spread-peers:v1:' + country;
  const byKey = new Map(markets.map(market => [market.key, market]));
  let saved = null;
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stored)) saved = [...new Set(stored.filter(key => byKey.has(key)))].slice(0, maximum);
  } catch { /* Use the recommended list when storage is unavailable. */ }

  if ((benchmarkColumns || heatmap) && !saved?.length) saved = null;

  const open = panel.querySelector('[data-edit-peers]');
  const output = panel.querySelector('[data-peer-table]');
  function refresh() {
    render(output, saved ?? recommended, saved !== null);
  }
  refresh();
  open.onclick = () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'peer-editor';
    dialog.setAttribute('aria-labelledby','peer-editor-title');
    dialog.innerHTML = '<header><h2 id="peer-editor-title">Modify comparable countries</h2><p></p></header>'+
      '<div class="peer-columns"><section><label for="peer-search">Find a country</label><input id="peer-search" type="search" placeholder="Search countries" autocomplete="off" autofocus><ul class="peer-options"></ul></section>'+
      '<section><h3>Comparison order <span class="peer-count"></span></h3><p>Drag a country or use the arrows to change its priority.</p><ol class="peer-order"></ol></section></div>'+
      '<footer><button type="button" data-reset>Use recommended</button><button type="button" data-cancel>Cancel</button><button type="button" data-save>Save peers</button></footer>';
    panel.append(dialog);
    if (heatmap) {
      dialog.querySelector('h2').textContent = 'Choose heatmap countries';
      dialog.querySelector('header p').textContent = 'Choose up to ten countries. An empty list shows all countries.';
      dialog.querySelector('section p').textContent = 'Drag a country or use the arrows to change the row order.';
      dialog.querySelector('[data-reset]').textContent = 'Clear selection';
    } else if (benchmarkColumns) {
      dialog.querySelector('h2').textContent = 'Choose comparison countries';
      dialog.querySelector('header p').textContent = 'Choose up to eight countries for the spread columns.';
      dialog.querySelector('section p').textContent = 'Drag a country or use the arrows to change the column order.';
      dialog.querySelector('[data-reset]').textContent = 'Restore defaults';
      dialog.querySelector('[data-save]').textContent = 'Apply countries';
    } else {
      dialog.querySelector('header p').textContent = '10-year sovereign spreads · ' + panel.dataset.countryName;
    }
    const search = dialog.querySelector('input');
    const options = dialog.querySelector('.peer-options');
    const order = dialog.querySelector('.peer-order');
    const count = dialog.querySelector('.peer-count');
    count.setAttribute('aria-live','polite');
    let draft = [...(saved ?? recommended)];
    let automatic = saved === null;
    let dragging;
    function updateOptions() {
      options.replaceChildren();
      const term = search.value.trim().toLocaleLowerCase();
      for (const {key,label,iso2,reason} of markets) {
        if (draft.includes(key) || !label.toLocaleLowerCase().includes(term)) continue;
        const item = document.createElement('li');
        const add = button(label, 'Add ' + label);
        prependCountryFlag(add,label,iso2);
        add.disabled = draft.length >= maximum;
        if (reason) {
          const note = document.createElement('small');
          note.textContent = reason;
          add.append(note);
        }
        add.onclick = () => {
          draft.push(key);
          automatic = false;
          draw();
          search.focus();
        };
        item.append(add);
        options.append(item);
      }
      if (!options.childElementCount) options.textContent = 'No matching countries.';
    }
    function move(key, position) {
      const from = draft.indexOf(key);
      if (from < 0 || position < 0 || position >= draft.length || position === from) return;
      draft.splice(from,1);
      draft.splice(position,0,key);
      automatic = false;
      draw();
      order.children[position].focus();
    }
    function draw() {
      order.replaceChildren();
      count.textContent = draft.length + ' / ' + maximum;
      if (heatmap) dialog.querySelector('[data-save]').textContent = draft.length ? 'Apply countries' : 'Show all countries';
      dialog.querySelector('[data-save]').disabled = benchmarkColumns && !draft.length;
      search.placeholder = draft.length === maximum ? 'Remove a country to add another' : 'Search countries';
      draft.forEach((key, index) => {
        const {label, iso2} = byKey.get(key);
        const row = document.createElement('li');
        row.tabIndex = -1;
        row.draggable = true;
        const name = document.createElement('span');
        name.textContent = label;
        prependCountryFlag(name,label,iso2);
        name.prepend((index + 1) + '. ');
        const up = button('↑','Move ' + label + ' up');
        const down = button('↓','Move ' + label + ' down');
        const remove = button('×','Remove ' + label);
        up.disabled = index === 0;
        down.disabled = index === draft.length - 1;
        up.onclick = () => move(key,index-1);
        down.onclick = () => move(key,index+1);
        remove.onclick = () => {
          draft.splice(index,1);
          automatic = false;
          draw();
          (order.children[Math.min(index,draft.length-1)] || search).focus();
        };
        row.ondragstart = e => {
          dragging = key;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', label);
        };
        row.ondragover = e => {
          if (!dragging) return;
          e.preventDefault();
          row.classList.add('peer-drop');
        };
        row.ondragleave = () => row.classList.remove('peer-drop');
        row.ondrop = e => {
          e.preventDefault();
          row.classList.remove('peer-drop');
          move(dragging,index);
          dragging = undefined;
        };
        row.ondragend = () => {
          dragging = undefined;
          order.querySelectorAll('.peer-drop').forEach(el => el.classList.remove('peer-drop'));
        };
        row.append(name, up, down, remove);
        order.append(row);
      });
      if (!draft.length) order.textContent = 'Choose a country to start your list.';
      updateOptions();
    }
    search.oninput = updateOptions;
    dialog.querySelector('[data-reset]').onclick = () => {
      draft = [...recommended];
      automatic = true;
      draw();
    };
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('[data-save]').onclick = () => {
      saved = automatic || (heatmap && !draft.length) ? null : [...draft];
      const notice = panel.querySelector('[data-peer-notice]');
      try {
        if (saved === null) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, JSON.stringify(saved));
        notice.textContent = '';
      } catch {
        notice.textContent = 'Browser storage is unavailable. This order applies for this visit.';
      }
      refresh();
      dialog.close();
    };
    dialog.onclose = () => { dialog.remove(); open.focus(); };
    draw();
    dialog.showModal();
  };
}
