import {renderGlobal} from './global.js';
import {renderDetail} from './detail.js';
import {renderSecondary} from './secondary.js';

const app = document.querySelector('#app');
const navigation = [
  ['Inverted Curves','inverted-yield-curves'], ['Spread','spread-historical-data'],
  ['Credit Ratings','world-credit-ratings'], ['Central Bank Rates','central-bank-rates'],
  ['Sovereign CDS','sovereign-cds'], ['News','latest-news']
];

function makeLink(text, href) {
  const link = document.createElement('a');
  link.textContent = text;
  link.href = href;
  return link;
}

const nav = document.querySelector('#nav');
if (nav && !nav.querySelector('a')) {
  navigation.forEach(([name, slug]) => nav.append(makeLink(name, '/' + slug + '/')));
}
const footer = document.querySelector('#pages');
if (footer && !footer.querySelector('a')) {
  const title = document.createElement('strong');
  title.textContent = 'Pages';
  footer.append(title);
  navigation.forEach(([name, slug]) => footer.append(makeLink(name, '/' + slug + '/')));
  footer.append(makeLink('Glossary', '/glossary/'), makeLink('Data connections', '/connections/'));
}
const menu = document.querySelector('#menu');
if (menu && nav) {
  function toggleMenu(open) {
    nav.classList.toggle('open', open);
    menu.setAttribute('aria-expanded', String(open));
  }
  menu.addEventListener('click', () => toggleMenu(!nav.classList.contains('open')));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('open')) {
      toggleMenu(false);
      menu.focus();
    }
  });
}

async function readData(file, fallback) {
  try {
    const response = await fetch('/' + file + '.json');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } catch (error) {
    console.warn(file + ' data unavailable', error.message);
    return fallback;
  }
}

const aliases = {
  'Czechia':'czech-republic','Czech Republic':'czech-republic',
  'Türkiye':'turkey','Korea':'south-korea','Korea, Republic of':'south-korea',
  'United States of America':'united-states','Russian Federation':'russia'
};
function slug(name) {
  return aliases[name] || name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
}

async function main() {
  const terminal=document.body.dataset.workspace==='rates';
  const path=terminal ? new URLSearchParams(location.search).get('view') || '/' : location.pathname;
  if(terminal && path.split('/')[1]==='economic-environment'){
    const economy=await readData('economy/index',{countries:{}});
    const names=Object.fromEntries(Object.entries(economy.countries).map(([key,entry])=>[key,entry.name]));
    if(!Object.keys(names).length){
      for(const name of await readData('inventory',[]))names[slug(name)]=name;
    }
    const {openWorkspace}=await import('./world-rates.js');
    openWorkspace({app,names,economy});
    return;
  }
  const [section, subject]=path.split('/').filter(Boolean);
  const countryScope=terminal && (section==='country-detail' || (subject && [
    'country','credit-rating','cds-historical-data','bond-forecast','bond-historical-data','country-comparison','spread'
  ].includes(section)));
  const includeEconomicCountries = countryScope || section === 'country' || section === 'country-comparison';
  const [yields, rates, geography, credit, inventory, economy, mexicoFx, fxIndex, peerMarkets] = await Promise.all([
    readData('yields',{}), readData('policy',{}), readData('map',[]),
    readData('credit',{ratings:{},cds:{},status:{}}), readData('inventory',[]),
    (includeEconomicCountries || path==='/connections/') ? readData('economy/index',{feeds:{},countries:{}}) : null,
    section==='connections' ? readData('mexico-fx',null) : null,
    section==='connections' || (countryScope && section==='country') ? readData('fx/index',null) : null,
    section==='country' ? readData('peer-markets',{}) : {}
  ]);
  const names = Object.fromEntries(inventory.map(name => [slug(name),name]));
  // Prefer the identifier used by the primary yield adapter when labels differ.
  for (const records of [credit.cds,credit.ratings,rates,yields]) {
    for (const label of Object.keys(records || {})) {
      const key = slug(label);
      if (label === key && names[key]) continue;
      names[key] = label;
    }
  }
  if(includeEconomicCountries){
    for(const [key,entry] of Object.entries(economy?.countries || {}))names[key] ??= entry.name;
  }
  function normalize(records) {
    return Object.fromEntries(Object.entries(records || {}).map(([key,value]) => [names[slug(key)] || key,value]));
  }
  const ctx = {app,names,peerMarkets,economy,mexicoFx,fxIndex,yields:normalize(yields),rates:normalize(rates),geography,
    credit:{...credit,ratings:normalize(credit.ratings),cds:normalize(credit.cds)}};
  if (document.body.dataset.workspace === 'rates') {
    const {openWorkspace} = await import('./world-rates.js');
    if(section==='country' && subject)ctx.countrySnapshot=(await import('./country-profile.js')).renderCountryProfile;
    openWorkspace(ctx);
    return;
  }

  if (renderSecondary(ctx,path) || renderDetail(ctx,path) || renderGlobal(ctx,section || '')) return;
  app.replaceChildren();
  const title = document.createElement('h1');
  title.textContent = 'Page unavailable';
  app.append(title,makeLink('World Government Bonds','/'));
}
main().catch(error => {
  app.textContent = 'This view could not load. ';
  app.append(makeLink('Return to the overview','/'));
  console.error(error);
});
