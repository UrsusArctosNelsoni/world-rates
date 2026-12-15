// Every published measure appears once. Headings without a series carry no value.
const children = {
  current_account: ['goods_services','primary_income','secondary_income'],
  goods_services: ['goods_exports','goods_imports','services_exports','services_imports','goods','services'],
  primary_income: ['primary_income_credit','primary_income_debit'],
  primary_income_credit: ['investment_income_credit'],
  primary_income_debit: ['investment_income_debit'],
  secondary_income: ['secondary_income_credit','secondary_income_debit'],
  financial_account_ex_reserves: ['direct_investment','portfolio_investment','other_investment','derivatives'],
  other_investment: ['other_assets_flow','other_liabilities_flow'],
  memo: ['financial_account','growth_flows','yield_flows'],
  growth_flows: ['growth_seeking_inflows','growth_seeking_outflows'],
  yield_flows: ['yield_seeking_inflows','yield_seeking_outflows'],
  niip: ['assets','liabilities'],
  external: ['ca_gdp','niip_gdp','reserves_gdp','short_debt_reserves_wdi'],
  fiscal: ['budget_balance','government_debt','capb','fx_debt_share','nonresident_debt_share','projected_r_g','gross_financing_need'],
  domestic: ['nominal_gdp_usd_bn','cpi_3y_avg','credit_gap','dsr_gap']
};
for (const side of ['assets','liabilities']) {
  children[side] = ['direct','portfolio','other','derivative'].map(type=>type+'_'+side);
  if (side==='assets') children[side].push('reserves');
  for (const type of ['direct','portfolio']) {
    children[type+'_investment'] = [type+'_assets_flow',type+'_liabilities_flow'];
    for (const suffix of ['', '_flow']) {
      children[type+'_'+side+suffix] = ['equity','debt'].map(instrument=>[type,instrument,side].join('_')+suffix);
    }
  }
}
const top = {
  'Balance of payments': ['current_account','capital_account','financial_account_ex_reserves','errors_omissions','reserves_flow','memo'],
  'International investment position': ['niip'],
  'Fragility indicators': ['external','fiscal','domestic']
};
const labels = {
  goods_exports:'Goods exports (credit)',goods_imports:'Goods imports (debit)',
  services_exports:'Services exports (credit)',services_imports:'Services imports (debit)',
  financial_account:'Reported financial account including reserves',
  memo:'Memo items',growth_flows:'Growth-seeking flows',yield_flows:'Yield-seeking flows',external:'External balances and liquidity',
  fiscal:'Public finances and debt',domestic:'Domestic economy and credit'
};
export function accountOutline(group, series, expanded) {
  const listed = new Set(), visible=[];
  function visit(key,depth,show) {
    if (listed.has(key)) return;
    listed.add(key);
    const item=series[key], branches=children[key] || [];
    if (show && (item || branches.length)) {
      visible.push({key,depth,series:item,label:labels[key] || item.label,branch:branches.length>0});
    }
    for (const child of branches) visit(child,depth+1,show && expanded.has(key));
  }
  for (const key of top[group] || []) visit(key,0,true);
  for (const item of Object.values(series)) if (item.group===group && !listed.has(item.key)) visit(item.key,0,true);
  return visible;
}

const fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
export function reviewReason(key,series,year) {
  function at(id,y) {return series[id]?.values?.[y];}
  if (key==='current_account' || key==='ca_gdp') {
    const window=[year-2,year-1,year].map(y=>at('ca_gdp',y));
    if (!window.every(Number.isFinite)) return;
    const avg=window.reduce((a,b)=>a+b,0)/3;
    if (avg < -4) return 'The current-account balance averaged '+fmt.format(avg)+'% of GDP over '+(year-2)+'–'+year+', below the −4% review threshold. A persistent deficit requires external financing. Review how it is funded and when that funding comes due.';
  }
  if (key==='niip' || key==='niip_gdp') {
    const position=at('niip_gdp',year);
    if (Number.isFinite(position) && position < -35) return 'The net international investment position was '+fmt.format(position)+'% of GDP, below the −35% review threshold. External liabilities exceeded external assets. Check how much is debt, its currency, and when it matures.';
  }
  if (key==='short_debt_reserves_wdi') {
    const ratio=at(key,year);
    if (Number.isFinite(ratio) && ratio>100) return 'Reported short-term external debt was '+fmt.format(ratio)+'% of reserves, above the 100% review threshold. Reserves alone would not cover that stock. Check refinancing access and the remaining-maturity debt schedule. This World Bank measure uses original maturity and includes interest arrears.';
  }
}
