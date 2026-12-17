const countrySections=[
  ['Summary','summary'],['Rates & credit','rates'],['GDP & inflation','growth'],
  ['Economy health','monitor'],['FX pressure','fx'],['Economic indicators','economy'],['News','news']
];
const economicPages=[
  ['Country table','table'],['Indicator charts','charts'],['Current-account breakdown','waterfall'],
  ['External financing mix','financing']
];
const globalCharts=[['Fragility heatmap','heatmap'],['Yield vs vulnerability','scatter'],['Economy health','health']];
const markets=[
  ['Markets','/markets/'],['Inversions','/inverted-yield-curves/'],['Spreads','/spread-historical-data/'],
  ['Policy rates','/central-bank-rates/'],['Ratings','/world-credit-ratings/'],['Sovereign CDS','/sovereign-cds/']
];
const ratePages=['bond-historical-data','bond-forecast','credit-rating','cds-historical-data'];
export const globalEconomyView=mode=>globalCharts.some(([,id])=>id===mode);

function navLink(label,href,active){
  const a=document.createElement('a');
  a.textContent=label;a.href=href;
  if(active)a.setAttribute('aria-current','page');
  return a;
}

export function renderRateNavigation(ctx,path,url,countryOption){
  const [route='',slug,term]=path.split('/').filter(Boolean);
  const requested=new URLSearchParams(location.search);
  const economic=route==='economic-environment';
  const rawMode=requested.get('econView') || (requested.has('econIndicator')?'charts':'table');
  const mode=[...economicPages,...globalCharts].some(([,id])=>id===rawMode)?rawMode:'table';
  const global=economic && globalEconomyView(mode);
  const profile=route==='country' && !!slug;
  const ratePage=ratePages.includes(route) && !!slug;
  const monitor=route==='economy-health';
  const news=route==='country-news';
  const local=news || monitor || profile || ratePage || (economic && !global);
  const directory={...Object.fromEntries(Object.entries(ctx.economy?.countries || {}).map(([id,c])=>[id,c.name])),...ctx.names};
  let country=local && Object.hasOwn(directory,slug)?slug:null;
  try{
    if(country)sessionStorage.setItem('rates-country',country);
    else {
      const previous=sessionStorage.getItem('rates-country');
      if(Object.hasOwn(directory,previous))country=previous;
    }
  }catch{}
  country??='united-states';
  function economicURL(id,selected=country){
    const next=new URL(url('/economic-environment/'+(globalEconomyView(id)?'':selected+'/')),location.origin);
    if(economic)for(const [key,value] of new URLSearchParams(location.search)){
      if(key.startsWith('econ') && key!=='econView' && !(key==='econPeer' && value===selected))next.searchParams.set(key,value);
    }
    next.searchParams.set('econView',id);
    return next.href;
  }
  function profileURL(section,selected=country){
    if(section==='news')return new URL(url('/country-news/'+selected+'/'),location.origin).href;
    if(section==='monitor'){
      const next=new URL(url('/economy-health/'+selected+'/'),location.origin);
      if(new URLSearchParams(location.search).get('lens')==='macro')next.searchParams.set('lens','macro');
      return next.href;
    }
    if(section==='economy')return economicURL('table',selected);
    const next=new URL(url('/country/'+selected+'/'),location.origin);
    if(section!=='summary')next.searchParams.set('countrySection',section);
    return next.href;
  }
  const primary=document.querySelector('.rate-tabs'),sections=document.querySelector('.rate-subnav'),topics=document.querySelector('.rate-topics');
  primary.append(navLink('Global data',url('/'),!local),navLink('Country workspace',profileURL('summary'),local));
  const feeds=document.querySelector('#feeds');
  feeds.href=url('/connections/');
  if(route==='connections')feeds.setAttribute('aria-current','page');
  // Keep comparison period and peer selections made after the initial render.
  function economicLink(label,id){
    const a=navLink(label,economicURL(id),economic && id===mode);
    for(const event of ['focus','pointerdown','click','contextmenu'])a.addEventListener(event,()=>{a.href=economicURL(id);});
    return a;
  }
  function showTopics(links){
    topics.replaceChildren(...links);
    topics.hidden=!links.length;
  }
  let section=news?'news':monitor?'monitor':economic?'economy':ratePage?'rates':requested.get('countrySection');
  if((profile && section==='economy') || !countrySections.some(([,id])=>id===section))section='summary';
  function countryMenu(group,links){
    section=group;
    sections.replaceChildren(...countrySections.map(([label,id])=>{
      const a=navLink(label,profileURL(id),id===group);
      if(profile && !['economy','monitor','news'].includes(id))a.dataset.profileSection=id;
      return a;
    }));
    sections.setAttribute('aria-label',ctx.names[country]+' sections');
    topics.setAttribute('aria-label',ctx.names[country]+' · '+countrySections.find(([,id])=>id===group)[0]);
    showTopics(links);
  }
  function rateLinks(){
    const name=ctx.names[country];
    const rows=ctx.yields?.[name]?.rows || [];
    const tenors=Object.entries(rows.findLast(r=>Object.values(r.yields || {}).some(Number.isFinite))?.yields || {})
      .filter(([,v])=>Number.isFinite(v)).map(([t])=>Number(t)).sort((a,b)=>a-b);
    const years=tenors.includes(10)?10:tenors.at(-1);
    const n=years<1?Math.round(years*12):years;
    const tenor=ratePage && term && route!=='cds-historical-data'?term:n+'-'+(years<1?'month':'year')+(n===1?'':'s');
    const pages=[];
    if(years || route==='bond-historical-data' || route==='bond-forecast'){
      pages.push(['Bond history','bond-historical-data',tenor],['Yield forecast','bond-forecast',tenor]);
    }
    if(ctx.credit?.ratings?.[name]?.length || route==='credit-rating')pages.push(['Rating history','credit-rating']);
    if(ctx.credit?.cds?.[name]?.length || route==='cds-historical-data')pages.push(['CDS history','cds-historical-data','5-years']);
    return pages.map(([label,page,t])=>navLink(label,url('/'+[page,country,t].filter(Boolean).join('/')+'/'),route===page));
  }
  if(local){
    countryMenu(section,monitor?[['Pressure monitor','pressure'],['Metric history','history'],['Scorecard','scorecard'],['Method','method']].map(([name,id])=>navLink(name,'#'+id,false)):economic?economicPages.map(([label,id])=>economicLink(label,id)):ratePage?[navLink('Rates overview',profileURL('rates')),...rateLinks()]:[]);
  }else{
    const isMarket=markets.some(([,p])=>p==='/'+route+'/') || route==='spread' || ratePages.includes(route);
    sections.setAttribute('aria-label','Global pages');
    sections.append(navLink('Overview',url('/'),!route),navLink('Bond markets',url('/markets/'),isMarket),
      navLink('Economic dashboards',economicURL('heatmap'),global),navLink('Compare countries',url('/country-comparison/'),route==='country-comparison'),
      navLink('Country directory',url('/country-detail/'),route==='country-detail'),navLink('News',url('/latest-news/'),route==='latest-news'));
    if(global)showTopics(globalCharts.map(([label,id])=>economicLink(label,id)));
    if(isMarket)showTopics(markets.map(([label,p])=>navLink(label,url(p),p==='/'+route+'/' || (route==='spread' && label==='Spreads'))));
  }
  const picker=document.querySelector('#market');
  picker.closest('.country-strip').hidden=false;
  if(!local)picker.add(new Option('Search countries…',''));
  for(const [id,name] of Object.entries(directory).sort((a,b)=>a[1].localeCompare(b[1]))){
    const iso=ctx.economy?.countries?.[id]?.iso2;
    const label=/^[A-Z]{2}$/.test(iso) && iso!=='JG'
      ?Array.from(iso,c=>String.fromCodePoint(127397+c.charCodeAt(0))).join('')+' '+name
      :countryOption(name);
    picker.add(new Option(label,id));
  }
  picker.value=local?country:'';
  picker.onchange=()=>{
    if(!picker.value)return;
    if(local && economic)location.href=economicURL(mode,picker.value);
    else if(ratePage)location.href=url('/'+[route,picker.value,term].filter(Boolean).join('/')+'/');
    else {
      const next=new URL(profileURL(local?section:'summary',picker.value));
      if(profile)next.hash=location.hash;
      location.href=next.href;
    }
  };
  return {news,monitor,economic,country,mode,global,countryMenu,rateLinks};
}
