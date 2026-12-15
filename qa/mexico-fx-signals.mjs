import assert from 'node:assert/strict';
import {assessFx} from '../web/mexico-fx-signals.js';
import {latestPeriod} from '../web/economic-period.js';
import test from 'node:test';
const today='2026-12-14';
const src=rows=>({rows,source:'Fixture',url:'https://example.org',status:'ok'});
test('rates matched as of Mexican observations, percentage points converted to basis points',()=>{
 const m={series:{mx_bill:src([['2026-11-12',7],['2026-12-10',6.5]]),us_bill:src([['2026-11-12',4],['2026-12-09',4],['2026-12-11',3]])}};
 const row=assessFx(m,null,{},null,today).near[0];
 assert.equal(row.tone,'pressure');assert.ok(row.votes);assert.match(row.detail,/-50.00 bp/);assert.match(row.detail,/2026-12-09/);
});
test('when bills fail, use a labeled and time-matched policy rate proxy including Fed midpoint',()=>{
 const policy={Mexico:src([['2026-11-12',7,7],['2026-12-10',7,7]]),'United States':src([['2026-11-12',4,4.5],['2026-12-10',3.5,4]])};
 const row=assessFx({},null,policy,null,today).near[0];
 assert.match(row.label,/proxy/);assert.equal(row.tone,'support');assert.match(row.detail,/\+3.25 percentage points/);
});
test('spot quote inversion and stale/missing-window protection',()=>{
 const market={series:{spot:src([['2026-11-12',20],['2026-12-10',25]]),dollar:src([['2026-10-12',100],['2026-11-09',102]])}};
 const {near}=assessFx(market,null,null,null,today);
 assert.match(near[2].detail,/-20.00%/);assert.equal(near[2].votes,false);assert.equal(near[1].tone,'unavailable');
});
test('macro inputs exclude incomplete years and use the same quarter for financing context',()=>{
 const entry=(values)=>({values,feed:'bal'});
 const e={series:{ca_gdp:entry({'2024':-2,'2025':-1,'2026':-9}),short_debt_reserves_wdi:entry({'2024':130,'2025':120}),
   direct_liabilities_flow:entry({'2026-Q2':9,'2026-Q3':6}),portfolio_liabilities_flow:entry({'2026-Q2':-5,'2026-Q4':16})},feeds:{bal:{status:'ok'}}};
 let {medium}=assessFx({},e,null,null,today);
 assert.equal(medium[0].tone,'support');assert.equal(medium[0].date,'2025');
 assert.equal(medium[1].tone,'pressure');assert.equal(medium[2].date,'2026-Q2');
 e.feeds.bal.status='down';assert.ok(assessFx({},e,null,null,today).medium.every(row=>!row.votes));
});
const us=src([['2026-11-12',4,4.25],['2026-12-10',4,4.25]]);
const ecb={...src([['2026-11-12',2.5],['2026-12-10',2]]),authority:'Euro area'};
const entry=values=>({values,feed:'annual'});
const local={series:{ca_gdp:entry({'2024':-1,'2025':-2}),short_debt_reserves_wdi:entry({'2025':110})}};
const area={series:{niip_gdp:entry({'2024':10,'2025':18}),current_account:{...entry({'2024':200,'2025':-250,'2026-Q1':100}),unit:'USD billions'},
 nominal_gdp_usd_bn:{...entry({'2024':10000,'2025':10000}),unit:'USD bn'}}};
test('EUR uses a shared ECB series and annual region fundamentals, preserving country context',()=>{
 const opts={country:'Ireland',code:'EUR',regime:'shared',shared:true,currencyEconomy:area};
 const result=assessFx({},local,{France:ecb,'United States':us},{ratings:{Mexico:[{grade:'BBB',date:'2025-01-01'}],Ireland:[{agency:'Fitch',grade:'AA',date:'2026-10-02'}]}},today,opts);
 assert.match(result.near[0].detail,/ECB policy/);assert.equal(result.near[0].tone,'pressure');
 assert.deepEqual(result.medium.filter(r=>r.votes).map(r=>r.tone),['pressure','support']);
 assert.match(result.medium[0].detail,/-2.50% of GDP/);assert.match(result.medium[0].label,/Euro area/);
 assert.match(result.medium.at(-1).detail,/Fitch reported AA/);assert.equal(result.medium.at(-1).votes,false);
 const noRegion=assessFx({},local,{},null,today,{...opts,currencyEconomy:null});
 assert.equal(noRegion.medium.filter(r=>r.votes).length,0);
});
test('USD basket strength and US-minus-ECB relative rates support USD; US-area capital account data are distinct from territorial data',()=>{
 const opts={country:'Ecuador',code:'USD',reference:'basket',currencyEconomy:area};
 const result=assessFx({series:{dollar:src([['2026-11-12',100],['2026-12-10',102]])}},local,{France:ecb,'United States':us},null,today,opts);
 assert.deepEqual(result.near.map(r=>r.tone),['support','support']);
 assert.match(result.near[0].detail,/US target midpoint minus/);
 assert.equal(result.medium[0].tone,'pressure');assert.match(result.medium[1].label,/United States.*Net external/);
});
test('missing policy data permits relative spot strength once, after accounting for broad dollar movement',()=>{
 const m={series:{spot:src([['2026-11-12',100],['2026-12-10',102]]),dollar:src([['2026-11-12',100],['2026-12-10',102]])}};
 const {near}=assessFx(m,{},null,null,today,{country:'Japan',code:'JPY',regime:'other'});
 assert.deepEqual(near.map(r=>r.tone),['unavailable','pressure','neutral']);assert.equal(near[2].votes,true);assert.match(near[2].label,/Relative FX/);
});
test('pegged currency local financing resilience is separate from FX direction; unmapped economies have no votes',()=>{
 const m={series:{spot:src([['2026-11-12',1],['2026-12-10',1]]),dollar:src([['2026-11-12',100],['2026-12-10',104]])}};
 const result=assessFx(m,local,null,null,today,{country:'Bahamas',code:'BSD',regime:'usd-peg',restricted:true});
 assert.equal(result.near.some(r=>r.votes),false);assert.deepEqual(result.medium.filter(r=>r.votes).map(r=>r.tone),['pressure','pressure']);
 const empty=assessFx(m,local,null,null,today,{country:'Unknown',code:null,regime:'unmapped',restricted:true});
 assert.ok([...empty.near,...empty.medium].every(r=>!r.votes));
});
test('reserves/GDP is a single alternative buffer and future or mismatched years cannot generate a CA vote',()=>{
 const econ={series:{niip_gdp:entry({'2018':10,'2019':12}),reserves_gdp:entry({'2024':8,'2025':10}),
 current_account:{...entry({'2025':10,'2026':20}),unit:'USD billions'},nominal_gdp_usd_bn:{...entry({'2024':100,'2026':100}),unit:'USD bn'}}};
 const {medium}=assessFx({},econ,{},null,today,{country:'Japan',code:'JPY'});
 assert.equal(medium[0].votes,false);assert.equal(medium[1].tone,'support');assert.match(medium[1].label,/Reserves relative to GDP/);
});

test('relative momentum uses a recent common window when FX publishes ahead of the broad dollar',()=>{
 const spot=src([['2026-11-06',100],['2026-11-13',102],['2026-12-04',102],['2026-12-11',110]]);
 const dollar=src([['2026-11-06',100],['2026-12-04',102]]);
 const row=assessFx({series:{spot,dollar}},null,null,null,today,{country:'India',code:'INR'}).near[2];
 assert.equal(row.votes,true);assert.equal(row.date,'2026-12-04');assert.equal(row.tone,'neutral');
});

test('newer quarters beat prior annual levels while annual wins a Q4 tie',()=>{
 const values={'2026-Q3':null,'2026-Q2':0,'2025-Q4':1,'2025':2};
 assert.equal(latestPeriod(values),'2026-Q2');
 assert.equal(latestPeriod(values,'2025-Q4'),'2025');
 const economy={series:{ca_gdp:{values:{'2025':-3,'2025-Q2':-2,'2026-Q2':-1}}}};
 const row=assessFx(null,economy,{},null,today).medium[0];
 assert.equal(row.date,'2026-Q2');
 assert.match(row.detail,/2025-Q2/);
});
