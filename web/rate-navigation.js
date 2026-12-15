const economyPath='/economic-environment/';
const marketPath='/markets/';
const marketGroups=[
  ['Global',[['Markets',marketPath],['Inversions','/inverted-yield-curves/'],['Spreads','/spread-historical-data/'],
    ['Policy rates','/central-bank-rates/'],['Ratings','/world-credit-ratings/'],['Sovereign CDS','/sovereign-cds/']]],
  ['Country',[['Country profiles','/country-detail/'],['Compare countries','/country-comparison/']]]
];
const economyGroups=[
  ['Global',[['Fragility heatmap','heatmap'],['Yield vs vulnerability','scatter']]],
  ['Country',[['Country table','table'],['Indicator charts','charts'],['Current-account breakdown','waterfall'],['External financing mix','financing']]]
];
export const globalEconomyView=mode=>economyGroups[0][1].some(([,id])=>id===mode);

function navLink(label,href,active) {
  const link=document.createElement('a');
  link.textContent=label;
  link.href=href;
  if(active)link.setAttribute('aria-current','page');
  return link;
}

function marketParent(route) {
  if(['country','country-detail','bond-forecast','bond-historical-data'].includes(route))return '/country-detail/';
  if(route==='spread')return '/spread-historical-data/';
  if(route==='credit-rating')return '/world-credit-ratings/';
  if(route==='cds-historical-data')return '/sovereign-cds/';
  return '/'+route+'/';
}

function preferences(key,value) {
  try {
    if(value)sessionStorage.setItem(key,value);
    return sessionStorage.getItem(key);
  } catch {return null;}
}

export function renderRateNavigation(ctx,path,url,countryOption) {
  const [route='',slug,term]=path.split('/').filter(Boolean);
  const economic=route==='economic-environment';
  const countryRoute=!!slug && ['country','bond-historical-data','bond-forecast','credit-rating','cds-historical-data'].includes(route);
  const remembered=preferences('rates-country',(economic || countryRoute) && slug && Object.hasOwn(ctx.names,slug)?slug:null);
  const requested=new URLSearchParams(location.search);
  const rawMode=requested.get('econView') || (requested.has('econIndicator')?'charts':'table');
  const mode=economyGroups.some(([,items])=>items.some(([,id])=>id===rawMode))?rawMode:'table';
  const country=slug || (Object.hasOwn(ctx.names,remembered)?remembered:'united-states');
  const global=economic && globalEconomyView(mode);
  function economicURL(id,selected) {
    const next=new URL(location.href);
    next.hash='';
    next.searchParams.set('view',globalEconomyView(id)?economyPath:economyPath+selected+'/');
    next.searchParams.set('econView',id);
    if(selected===next.searchParams.get('econPeer'))next.searchParams.delete('econPeer');
    return next.href;
  }

  const parent=marketParent(route);
  const markets=marketGroups.some(([,items])=>items.some(([,p])=>p===parent));
  const primary=document.querySelector('.rate-tabs');
  primary.append(navLink('Overview',url('/'),!route),navLink('Bond markets',url(marketPath),markets),
    navLink('Economic Environment',economicURL('heatmap',country),economic),
    navLink('News',url('/latest-news/'),route==='latest-news'));
  const feeds=document.querySelector('#feeds');
  feeds.href=url('/connections/');
  if(route==='connections')feeds.setAttribute('aria-current','page');

  const sub=document.querySelector('.rate-subnav');
  if(markets || economic){
    sub.hidden=false;
    sub.setAttribute('aria-label',economic?'Economic Environment pages':'Bond market pages');
    for(const [label,items] of economic?economyGroups:marketGroups){
      const group=document.createElement('div'),caption=document.createElement('span');
      group.setAttribute('role','group');group.setAttribute('aria-label',label);
      caption.className='scope-label';caption.textContent=label;group.append(caption);
      for(const [name,id] of items){
        const anchor=navLink(name,economic?economicURL(id,country):url(id),economic?id===mode:id===parent);
        if(economic){
          // Period and peer controls edit the URL while this page stays open.
          const sync=()=>{anchor.href=economicURL(id,country);};
          for(const event of ['focus','pointerdown','click','contextmenu'])anchor.addEventListener(event,sync);
        }
        group.append(anchor);
      }
      sub.append(group);
    }
  }
  if(countryRoute || (economic && !global)){
    const strip=document.querySelector('.country-strip'), picker=strip.querySelector('select');
    strip.hidden=false;
    for(const [id,name] of Object.entries(ctx.names).sort((a,b)=>a[1].localeCompare(b[1]))){
      const iso=ctx.economy?.countries?.[id]?.iso2;
      const label=iso && iso!=='JG'?Array.from(iso,c=>String.fromCodePoint(127397+c.charCodeAt(0))).join('')+' '+name:countryOption(name);
      picker.add(new Option(label,id));
    }
    picker.value=country;
    picker.onchange=()=>{
      const selected=picker.value;
      if(selected)location.href=economic?economicURL(mode,selected):url('/'+[route,selected,term].filter(Boolean).join('/')+'/');
    };
  }
  return {economic,country,mode,global};
}
