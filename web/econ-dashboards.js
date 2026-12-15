import {addFieldHelp} from './field-help.js';
import {renderWaterfall} from './econ-waterfall.js';
import {renderFinancing} from './econ-financing.js';
import {renderHeatmap} from './econ-heatmap.js';
import {renderScatter} from './econ-scatter.js';

export const dashboardViews=[
  ['waterfall','Current-account breakdown'],['heatmap','Fragility heatmap'],
  ['financing','External financing mix'],['scatter','Yield vs vulnerability']
];

function previous(period, lag) {
  const index=Number(period.slice(0,4))*4+Number(period.at(-1))-1-lag;
  return Math.floor(index/4)+'-Q'+(index%4+1);
}

function quarters(country, view) {
  const keys=view==='waterfall'?['current_account']:
    ['direct','portfolio_equity','portfolio_debt','other'].flatMap(type=>['assets','liabilities'].map(side=>type+'_'+side+'_flow'));
  const available=new Set();
  for(const key of keys){
    for(const [p,v] of Object.entries(country.series[key]?.values || {})){
      if(/^\d{4}-Q[1-4]$/.test(p) && Number.isFinite(v))available.add(p);
    }
  }
  return [...available].sort().reverse();
}

async function loadWorld() {
  const response=await fetch('/economy/dashboard.json');
  if(!response.ok)throw new Error('Dashboard data unavailable');
  const world=await response.json();
  if(!world.catalog || !world.countries)throw new Error('Invalid dashboard data');
  for(const country of Object.values(world.countries)){
    country.series=Object.fromEntries(Object.entries(country.series).map(([key,values])=>
      [key,{...world.catalog[key],key,values,quarterly:world.catalog[key]?.quarterlySources?.[country.quarterlyFeeds?.[key]]}]));
  }
  return world;
}

export function mountDashboards(host,{country,slug,node,routeURL}) {
  const buttons=new Map(dashboardViews);
  let view,peer,worldTask,revision=0;
  const address=()=>new URL(location.href);
  function save(key,value){
    const u=address();
    if(value)u.searchParams.set(key,value);else u.searchParams.delete(key);
    history.replaceState(history.state,'',u);
  }
  function select(host,label,options,selected,onchange){
    const wrap=node('label',label),pick=node('select');
    pick.setAttribute('aria-label',label);
    for(const [v,text] of options)pick.add(new Option(text,v));
    pick.value=selected;pick.onchange=()=>onchange(pick.value);
    wrap.append(pick);host.append(wrap);
  }
  function localCharts() {
    const countries=peer?[country,peer]:[country];
    const params=address().searchParams;
    const yoy=view==='waterfall' && params.get('econBasis')==='yoy';
    const lists=countries.map(c=>quarters(c,view));
    const all=[...new Set(lists.flat())].sort().reverse();
    const shared=lists[0].filter(p=>lists.every(list=>list.includes(p)));
    const preferred=view==='waterfall'?shared.find(p=>lists.every(list=>list.includes(previous(p,yoy?4:1)))):shared[0];
    const saved=params.get('econDashboardQuarter');
    const period=all.includes(saved)?saved:preferred || shared[0] || all[0];
    const controls=node('div',undefined,'statement-controls'),out=node('div');
    host.append(controls);
    if(view==='waterfall')select(controls,'Compare against',[['qoq','Previous quarter'],['yoy','Same quarter last year']],yoy?'yoy':'qoq',v=>{save('econBasis',v);draw();});
    if(!period){host.append(node('p','No quarterly observations for this selection.'));return;}
    select(controls,'Quarter',all.map(p=>[p,p.replace('-',' ')]),period,p=>{save('econDashboardQuarter',p);draw();});
    host.append(node('p',countries.map((c,i)=>c.name+' latest · '+(lists[i][0]?.replace('-',' ') || 'unavailable')).join('  |  '),'econ-muted'));
    if(peer && !shared.length)host.append(node('p','These economies have no common reported quarter.','econ-warning'));
    for(const c of countries)if(c.feeds?.bop?.status==='down')host.append(node('p',c.name+' · balance-of-payments refresh failed. Available figures may be cached.','econ-warning'));
    host.append(out);
    const render=view==='waterfall'?renderWaterfall:renderFinancing;
    render(out,{countries,period,prior:previous(period,yoy?4:1)});
  }
  async function draw() {
    const request=++revision;
    host.replaceChildren();
    if(!buttons.has(view))return;
    const heading=node(country?'h2':'h1',buttons.get(view));
    addFieldHelp(heading,view,buttons.get(view));host.append(heading);
    if(view==='financing'||view==='waterfall'){localCharts();return;}
    const out=node('div','Loading cross-country observations…');host.append(out);
    try{
      worldTask ??= loadWorld().catch(error=>{worldTask=null;throw error;});
      const world=await worldTask;
      if(request!==revision)return;
      const render=view==='heatmap'?renderHeatmap:renderScatter;
      out.replaceChildren();render(out,{world,slug,routeURL});
    }catch{
      if(request!==revision)return;
      const retry=node('button','Retry');retry.type='button';retry.onclick=draw;
      out.replaceChildren('Cross-country observations could not be loaded. ',retry);
    }
  }
  return {
    view(mode){view=mode;draw();},
    peer(value){peer=value;if(view==='financing'||view==='waterfall')draw();}
  };
}
