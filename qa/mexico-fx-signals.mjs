import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
// This static web app ships ES modules without a Node package manifest.
const file=await readFile(new URL('../web/mexico-fx-signals.js',import.meta.url));
const {assessFx}=await import('data:text/javascript;base64,'+file.toString('base64'));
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
