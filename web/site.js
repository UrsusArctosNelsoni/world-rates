import {openWorkspace} from './world-rates.js';

const app = document.querySelector('#app');
function makeLink(text, href) {
  const link = document.createElement('a');
  link.textContent = text;
  link.href = href;
  return link;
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
  const path = new URLSearchParams(location.search).get('view') ||
    (location.pathname.endsWith('.html') || /^\/world-rates\/?$/.test(location.pathname) ? '/' : location.pathname);
  if(['economic-environment','economy-health','country-news'].includes(path.split('/')[1])){
    const economy=await readData('economy/index',{countries:{}});
    const names=Object.fromEntries(Object.entries(economy.countries).map(([key,entry])=>[key,entry.name]));
    if(!Object.keys(names).length){
      for(const name of await readData('inventory',[]))names[slug(name)]=name;
    }
    openWorkspace({app,names,economy},path);
    return;
  }
  const [section, subject]=path.split('/').filter(Boolean);
  const countryScope=(section==='country-detail' || (subject && [
    'country','credit-rating','cds-historical-data','bond-forecast','bond-historical-data','country-comparison','spread'
  ].includes(section)));
  const [yields, rates, geography, credit, inventory, economy, mexicoFx, fxIndex, peerMarkets, newsSnapshot, monitorCoverage, bondMarkets] = await Promise.all([
    readData('yields',{}), readData('policy',{}), readData('map',[]),
    readData('credit',{ratings:{},cds:{},status:{}}), readData('inventory',[]),
    readData('economy/index',{feeds:{},countries:{}}),
    section==='connections' ? readData('mexico-fx',null) : null,
    section==='connections' || (countryScope && section==='country') ? readData('fx/index',null) : null,
    section==='country' ? readData('peer-markets',{}) : {},
    ['latest-news','connections'].includes(section) ? readData('news',null) : null,
    section==='connections' ? readData('monitor-coverage',null) : null,
    ['markets','country'].includes(section) ? readData('bond-market-snapshot',{markets:{}}) : {markets:{}}
  ]);
  const names = Object.fromEntries(inventory.map(name => [slug(name),name]));
  for(const [key,market] of Object.entries(bondMarkets.markets))names[key] ??= market.name;
  // Prefer the identifier used by the primary yield adapter when labels differ.
  for (const records of [credit.cds,credit.ratings,rates,yields]) {
    for (const label of Object.keys(records || {})) {
      const key = slug(label);
      if (label === key && names[key]) continue;
      names[key] = label;
    }
  }
  if(countryScope || section==='country' || section==='country-comparison'){
    for(const [key,entry] of Object.entries(economy?.countries || {}))names[key] ??= entry.name;
  }
  function normalize(records) {
    return Object.fromEntries(Object.entries(records || {}).map(([key,value]) => [names[slug(key)] || key,value]));
  }
  const ctx = {app,names,bondMarkets,newsSnapshot,monitorCoverage,peerMarkets,economy,mexicoFx,fxIndex,yields:normalize(yields),rates:normalize(rates),geography,
    credit:{...credit,ratings:normalize(credit.ratings),cds:normalize(credit.cds)}};
  if(section==='country' && subject)ctx.countrySnapshot=(await import('./country-profile.js')).renderCountryProfile;
  openWorkspace(ctx,path);
}
main().catch(error => {
  app.textContent = 'This view could not load. ';
  app.append(makeLink('Return to the overview','/'));
  console.error(error);
});
