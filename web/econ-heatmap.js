import {countryFilter} from './country-picker.js';
import {latestPeriod,periodSource} from './economic-period.js';
import {mountPeerEditor} from './peer-editor.js';
import {chartTooltip} from './chart-tooltip.js';
import {addFieldHelp} from './field-help.js';
import {reviewReason} from './economy-accounts.js';
import {yearChange} from './economy-statement.js';

const keys = ['ca_gdp','niip_gdp','reserves_gdp','short_debt_reserves_wdi','budget_balance',
  'government_debt','capb','fx_debt_share','nonresident_debt_share','projected_r_g',
  'gross_financing_need','nominal_gdp_usd_bn','cpi_3y_avg','credit_gap','dsr_gap'];
const fmt = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
function el(tag, text) {
  const element=document.createElement(tag);
  if (text !== undefined) element.textContent=text;
  return element;
}
function select(options) {
  const control=el('select');
  for (const [key,name] of options) control.add(new Option(name,key));
  return control;
}
function snapshot(key,country) {
  const s=country.series?.[key], values=s?.values || {};
  const p=latestPeriod(values);
  const meta=periodSource(s,p && p.length>4);
  const status=country.feeds?.[meta.feed]?.status;
  const flag=status && status!=='ok' ? status : '';
  if (!p) return {s,flag};
  const y=+p.slice(0,4), q=+p.at(-1);
  const previous=p.length===4?String(y-1):q===1?(y-1)+'-Q4':y+'-Q'+(q-1);
  return {s:{...s,...meta},p,value:values[p],previous,change:yearChange(key,values[p],values[previous]),
    reason:p.length===4?reviewReason(key,country.series,y):null,flag};
}

export function renderHeatmap(host,{world,slug}) {
  const countries=Object.entries(world.countries || {}).map(([id,country])=>({
    id,name:country.name || id, cells:Object.fromEntries(keys.map(k=>[k,snapshot(k,country)]))
  })).sort((a,b)=>a.name.localeCompare(b.name));
  const labels=Object.fromEntries(keys.map(k=>[k,countries.find(c=>c.cells[k].s?.label)?.cells[k].s.label || k.replaceAll('_',' ')]));
  const root=el('section');root.className='econ-heatmap';
  const style=el('style',`
.econ-heatmap .hm-controls{display:flex;gap:.7rem;flex-wrap:wrap;align-items:end;margin:.6rem 0}
.econ-heatmap label{display:grid;gap:.25rem}.econ-heatmap .hm-scroll{max-height:65vh;overflow:auto}
.econ-heatmap table{border-collapse:separate;border-spacing:2px;font-size:.85rem;width:100%}
.econ-heatmap th,.econ-heatmap td{padding:.4rem;min-width:6.2rem}.econ-heatmap th{background:#172330;color:#d4dfeb;white-space:normal;max-width:13rem}
@media (min-width: 900px){
  #app .hm-scroll .hm-all-indicators{table-layout:fixed;font-size:clamp(10px,.78vw,12px)}
  #app .hm-all-indicators :is(th,td){min-width:0;padding-inline:clamp(2px,.28vw,5px);white-space:normal;overflow-wrap:anywhere}
  #app .hm-all-indicators th{font-size:clamp(10px,.72vw,11px)}
}
.econ-heatmap thead th{position:sticky;top:0;z-index:2}
.econ-heatmap tr>th:first-child{position:sticky;left:0;z-index:1}.econ-heatmap thead tr>th:first-child{z-index:3}
#app .econ-heatmap table td{background:#15202e;color:#e2e9f2;text-align:right}#app .econ-heatmap table td.hm-favorable{background:#193c32}
#app .econ-heatmap table td.hm-adverse{background:#4b2a32}#app .econ-heatmap table td.hm-review{background:#651e2c;color:#fff2f4;box-shadow:inset 3px 0 #f16b7d}
.econ-heatmap small{display:block}.econ-heatmap [tabindex]:focus-visible{outline:3px solid #ffb552;outline-offset:-3px}
`);
  const controls=el('div');controls.className='hm-controls';
  function field(name,input){input.setAttribute('aria-label',name);const l=el('label',name);l.append(input);controls.append(l);return input;}
  const query=field('Find country',el('input'));query.type='search';
  const indicator=field('Indicator',select([['','All indicators'],...keys.map(k=>[k,labels[k]])]));
  const filter=field('Countries with',select([['','Any observation or gap'],['review','Review threshold'],['adverse','Rising pressure'],['favorable','Easing pressure'],['flag','Source warning'],['missing','Missing observations']]));
  const customize=el('button','Choose countries');
  customize.type='button';customize.dataset.editPeers='';customize.setAttribute('aria-haspopup','dialog');
  controls.append(customize);
  const notice=el('small');notice.dataset.peerNotice='';notice.setAttribute('role','status');
  const summary=el('p');summary.setAttribute('aria-live','polite');
  const scroll=el('div');scroll.className='hm-scroll';scroll.dataset.peerTable='';
  const tip=chartTooltip(root);
  const legend=el('p','Green · easing pressure. Red · rising pressure. Gray · unchanged, context-dependent, or insufficient data. Deep red · annual review threshold. Select a cell for its source and explanation.');
  const details=el('p');details.setAttribute('aria-live','polite');
  root.append(style,controls,notice,legend,summary,scroll,details);host.replaceChildren(root);
  let viewCountries=countries, custom=false, active;
  function close(){active=null;tip.hide();}
  function show(cell,event){
    active=cell;
    const {country,metric,value,context}=cell.dataset;
    tip.show(country,[[metric,value,getComputedStyle(cell).backgroundColor,context]],event,cell);
  }
  const target=e=>e.target.closest?.('td[data-info]');
  scroll.onpointermove=e=>{const c=target(e);if(c)show(c,e);};
  scroll.onpointerout=e=>{const c=target(e);if(c && c!==document.activeElement && !c.contains(e.relatedTarget))close();};
  scroll.addEventListener('focusin',e=>{
    const c=target(e);
    if(!c)return;
    show(c);
    requestAnimationFrame(()=>{if(c.isConnected && document.activeElement===c)show(c);});
  });
  scroll.addEventListener('focusout',close);scroll.onscroll=()=>{
    if (active && active===document.activeElement) {
      show(active);return;
    }
    close();
  };
  function inspect(cell){
    details.textContent=cell.dataset.info;
    if(/^https?:\/\//.test(cell.dataset.url || '')){
      const a=el('a','Open source');a.href=cell.dataset.url;a.target='_blank';a.rel='noopener noreferrer';details.append(' ',a);
    }
    show(cell);
  }
  scroll.onclick=e=>{const c=target(e);if(c)inspect(c);};
  scroll.onkeydown=e=>{if(e.key==='Escape'){close();return;}const c=target(e);if(c && ['Enter',' '].includes(e.key)){e.preventDefault();inspect(c);}};
  function match(cell){
    switch(filter.value){
      case 'review':return !!cell.reason;
      case 'flag':return !!cell.flag;
      case 'missing':return !cell.p;
      case 'adverse':case 'favorable':return cell.change?.tone===filter.value;
      default:return true;
    }
  }
  function eligible(){
    return viewCountries.filter(c=>(indicator.value?[indicator.value]:keys).some(k=>match(c.cells[k])));
  }
  const draw=countryFilter(query,()=>eligible().map(c=>c.name),matches=>{
    close();details.replaceChildren();
    const visible=indicator.value?[indicator.value]:keys;
    const rows=eligible().filter(c=>matches(c.name));
    summary.textContent=rows.length+' of '+viewCountries.length+(custom?' selected countries':' countries');
    const table=el('table');table.setAttribute('aria-label','Latest fragility indicators by country');
    if(!indicator.value)table.className='hm-all-indicators';
    const header=table.createTHead().insertRow();
    for(const key of [null,...visible]){
      const th=el('th',key?labels[key]:'Country');th.scope='col';header.append(th);
      if(key)addFieldHelp(th,key,labels[key]);
    }
    const body=table.createTBody();
    for(const country of rows){
      const tr=body.insertRow(), th=el('th',country.name);th.scope='row';tr.append(th);
      if(country.id===slug) th.setAttribute('aria-current','true');
      for(const key of visible){
        const c=country.cells[key], td=tr.insertCell(), unit=c.s?.unit || '';
        const deltaUnit=unit.includes('%')?'pp':unit;
        const trend=c.change?c.change.symbol+' '+fmt.format(Math.abs(c.change.delta))+' '+deltaUnit:'';
        td.tabIndex=0;td.className='hm-'+(c.reason?'review':c.change?.tone || 'neutral');
        td.append(el('strong',c.p?fmt.format(c.value):'—'));
        if(c.p) td.append(el('small',c.p),el('small',trend || 'No prior period'));
        if(c.reason)td.append(el('small','! Review'));
        if(c.flag)td.append(el('small','⚑ '+c.flag));
        const value=c.p?fmt.format(c.value)+' '+unit:'No reported observation';
        const context=[c.p,c.change?trend+' vs '+c.previous+'. '+c.change.reason:'',c.reason,c.s?.source || c.s?.feed,c.flag,c.s?.note].filter(Boolean).join(' · ');
        Object.assign(td.dataset,{country:country.name,metric:labels[key],value,context});
        const info=[country.name,labels[key],value,context].filter(Boolean).join(' · ');
        td.dataset.info=info;td.dataset.url=c.s?.sourceUrl || '';td.setAttribute('aria-label',info);
      }
    }
    scroll.replaceChildren(table);
  });
  indicator.onchange=filter.onchange=draw;
  const byId=new Map(countries.map(country=>[country.id,country]));
  mountPeerEditor(root,{
    mode:'heatmap',markets:countries.map(c=>({key:c.id,label:c.name})),recommended:[],
    render(_output,ids,isCustom){
      custom=isCustom;
      viewCountries=custom?ids.map(id=>byId.get(id)):countries;
      customize.textContent=custom?'Edit countries ('+ids.length+')':'Choose countries';
      draw();
    }
  });
}
