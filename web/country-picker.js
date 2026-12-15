import {prependCountryFlag} from './country-flags.js';

// One suggestion list for country selectors, table filters and multi-country editors.
let opened;
let sequence = 0;
const widgets = new WeakMap();
const selector = 'select[data-country-picker]';

function countryName(text) {
  return text.replace(/^\s*[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, '').trim();
}

function normalize(text) {
  return countryName(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/[-_]/g, ' ').trim().toLowerCase();
}

function matching(options, text) {
  const query = normalize(text);
  if (!query) return options;
  const prefix = [], other = [];
  for (const option of options) {
    const name = normalize(option.label);
    if (option.value === '' || !name.includes(query)) continue;
    (name.startsWith(query) ? prefix : other).push(option);
  }
  return prefix.concat(other);
}

export function countrySearch(input, {options, choose, onOpen, onClose, inline, renderOption}) {
  const id = 'country-search-' + (++sequence);
  const list = inline || document.createElement('div');
  list.classList.add(inline ? 'country-results-inline' : 'country-results');
  list.id = id + '-list';
  list.setAttribute('role', 'listbox');
  const name = input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim() || 'Country';
  list.setAttribute('aria-label', name);
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  let matches = [], active = -1;

  function position() {
    if (inline) return;
    const r = input.getBoundingClientRect(), view = window.visualViewport;
    const top = view?.offsetTop || 0, bottom = top + (view?.height || innerHeight);
    const left = view?.offsetLeft || 0, right = left + (view?.width || innerWidth);
    if (r.bottom <= top || r.top >= bottom) { close(); return; }
    const below = bottom - r.bottom - 8, above = r.top - top - 8;
    const upward = below < 140 && above > below;
    const width = Math.min(Math.max(r.width, 190), right - left - 12);
    list.style.width = width + 'px';
    list.style.left = Math.max(left + 6, Math.min(r.left, right - width - 6)) + 'px';
    list.style.maxHeight = Math.max(0, Math.min(280, upward ? above : below)) + 'px';
    list.style.top = (upward ? r.top - list.offsetHeight - 3 : r.bottom + 3) + 'px';
  }
  function highlight(index, scroll) {
    if (active >= 0) list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const item = list.children[index];
    if (!item) { input.removeAttribute('aria-activedescendant'); return; }
    item.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', item.id);
    if (scroll) item.scrollIntoView({block:'nearest'});
  }
  function refresh() {
    if (!inline && opened !== widget) return;
    matches = matching(options(), input.value);
    list.replaceChildren();
    active = -1;
    for (const [i, option] of matches.entries()) {
      const item = document.createElement(inline ? 'li' : 'div');
      item.id = id + '-option-' + i;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      if (option.disabled) item.setAttribute('aria-disabled', 'true');
      const name = countryName(option.label);
      item.textContent = name;
      prependCountryFlag(item, name, option.iso2);
      renderOption?.(item, option);
      list.append(item);
    }
    if (!matches.length) {
      const empty = document.createElement(inline ? 'li' : 'div');
      empty.setAttribute('role', 'status');
      empty.textContent = 'No matching countries';
      list.append(empty);
    }
    const index = input.value.trim() ? matches.findIndex(o => !o.disabled) : matches.findIndex(o => o.selected);
    highlight(index, false);
    list.scrollTop = 0;
    position();
    if (!input.value && index > 0) list.children[index].scrollIntoView({block:'nearest'});
  }
  function open(typing = false) {
    if (opened === widget || input.disabled) return;
    opened?.close();
    opened = widget;
    if (!typing) onOpen?.();
    if (!inline) (input.closest('dialog[open]') || document.body).append(list);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    refresh();
  }
  function close() {
    if (opened !== widget) return;
    opened = null;
    if (!inline) list.remove();
    else list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    onClose?.();
  }
  function commit(index) {
    const option = matches[index];
    if (!option || option.disabled) return;
    if (!inline) close();
    choose(option);
  }
  const widget = {input, list, close, position, refresh};
  input.addEventListener('focus', () => open());
  input.addEventListener('click', () => open());
  input.addEventListener('input', () => opened === widget ? refresh() : open(true));
  input.addEventListener('blur', () => { if (!inline) close(); });
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let i = active < 0 ? (step > 0 ? 0 : matches.length - 1) : active + step;
      while (matches[i]?.disabled) i += step;
      if (matches[i]) highlight(i, true);
    } else if (e.key === 'Enter' && opened === widget) {
      e.preventDefault();
      commit(active);
    } else if (e.key === 'Escape' && opened === widget) {
      e.preventDefault(); e.stopPropagation(); close();
    }
  });
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const item = e.target.closest('[role=option]');
    if (item) commit(Array.prototype.indexOf.call(list.children, item));
  });
  return widget;
}

// The icon sits outside the editable value so typing and accessible names stay plain text.
function selectedFlag(box) {
  const icon = document.createElement('span');
  icon.className = 'country-input-flag';
  icon.setAttribute('aria-hidden', 'true');
  box.prepend(icon);
  return name => {
    icon.replaceChildren();
    if (name) prependCountryFlag(icon, name);
  };
}

// Keep live filtering while typing. Selecting a suggestion narrows to that exact country.
export function countryFilter(input, names, draw) {
  const box = document.createElement('span');
  box.className = 'country-filter-value';
  input.before(box);
  box.append(input);
  const showFlag = selectedFlag(box);
  let picked = '';
  const refresh = () => {
    const term = normalize(input.value);
    draw(name => picked ? name === picked : normalize(name).includes(term));
  };
  input.addEventListener('input', () => { picked = ''; showFlag(''); refresh(); });
  countrySearch(input, {
    options: () => names().map(label => ({label})),
    choose({label}) { input.value = picked = label; showFlag(label); refresh(); input.select(); }
  });
  return refresh;
}

function install(select) {
  if (widgets.has(select)) return;
  const box = document.createElement('span'), input = document.createElement('input');
  box.className = 'country-search';
  input.id = 'country-select-' + (sequence + 1);
  const labels = Array.from(select.labels || []);
  const name = select.getAttribute('aria-label') || labels.map(label =>
    Array.from(label.childNodes).filter(n => n !== select).map(n => n.textContent).join(' ').trim()).join(' ') || 'Country';
  input.setAttribute('aria-label', name);
  for (const label of labels) label.htmlFor = input.id;
  select.after(box);
  box.append(input);
  select.hidden = true;
  const showFlag = selectedFlag(box);
  input.addEventListener('input', () => showFlag(''));
  function sync() {
    input.disabled = select.disabled;
    if (opened === widget) { widget.refresh(); return; }
    const selected = select.selectedOptions[0];
    input.value = selected?.value ? countryName(selected.label) : '';
    showFlag(input.value);
    input.placeholder = selected?.value ? 'Type a country…' : selected?.label || 'Type a country…';
  }
  const widget = countrySearch(input, {
    options: () => Array.from(select.options).filter(o => !o.hidden && !o.disabled),
    onOpen() { input.placeholder = input.value || input.placeholder; input.value = ''; },
    onClose() { sync(); if (document.activeElement === input) input.select(); },
    choose(option) {
      const changed = select.selectedIndex !== option.index;
      select.selectedIndex = option.index;
      sync();
      if (document.activeElement === input) input.select();
      if (changed) {
        select.dispatchEvent(new Event('input', {bubbles:true}));
        select.dispatchEvent(new Event('change', {bubbles:true}));
      }
    }
  });
  widgets.set(select, sync);
  select.addEventListener('change', sync);
  sync();
}

function initialize() {
  function scan(node) {
    if (!(node instanceof HTMLElement)) return;
    if (node.matches(selector)) install(node);
    else if (node.firstElementChild) node.querySelectorAll(selector).forEach(install);
  }
  scan(document.documentElement);
  new MutationObserver(records => {
    for (const record of records) {
      const source = record.target.closest?.(selector);
      if (source) widgets.get(source)?.();
      for (const node of record.addedNodes) scan(node);
    }
    if (opened && !opened.input.isConnected) opened.close();
  }).observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['disabled']});
  document.addEventListener('pointerdown', e => {
    if (opened && !opened.list.classList.contains('country-results-inline') && e.target !== opened.input && !opened.list.contains(e.target)) opened.close();
  }, true);
  const reposition = () => opened?.position();
  window.addEventListener('resize', reposition);
  window.visualViewport?.addEventListener('resize', reposition);
  window.visualViewport?.addEventListener('scroll', reposition);
  document.addEventListener('scroll', e => { if (e.target !== opened?.list) reposition(); }, true);
  window.addEventListener('pageshow', () => document.querySelectorAll(selector).forEach(s => widgets.get(s)?.()));
}
if (typeof document !== 'undefined') initialize();
