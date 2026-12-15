import assert from 'node:assert/strict';
import test from 'node:test';
import {quarterProjection,upcomingQuarter} from '../web/quarterly-macro.js';
import {domesticRates,gdpGrowth} from '../web/macro-comparisons.js';

test('quarterly real rate uses the last nominal quote and inflation for the same quarter',()=>{
  const rows=[
    {date:'2025-06-30',yields:{10:3}},
    {date:'2025-06-14',yields:{10:8}},
    {date:'2025-09-30',yields:{10:-0.1}},
    {date:'2025-12-01',yields:{10:1}}
  ];
  const cpi={values:{'2025-Q2':[1,5]}};
  const {values}=domesticRates({rows},cpi,new Date('2025-12-15'));
  assert.ok(Math.abs(values['2025-Q2'][1]-(1.03/1.05-1)*100)<1e-10);
  assert.deepEqual(values['2025-Q3'],[-0.1,null,null]);
  assert.equal(values['2025-Q2'][2],5);
  assert.equal(values['2025-Q4'],undefined);
});

test('GDP growth uses exact periods and reconciles the deflator across quarter and year boundaries',()=>{
  const s={values:{'2024-Q1':[100,100],'2024-Q4':[110,105],'2025-Q1':[121,110]}};
  for(const lag of [1,4]){
    const growth=gdpGrowth(s,lag).values;
    assert.deepEqual(Object.keys(growth),['2025-Q1']);
    const [nominal,real,inflation]=growth['2025-Q1'];
    assert.ok(Math.abs((1+nominal/100)/(1+inflation/100)-(1+real/100))<1e-12);
    assert.ok(Math.abs(nominal-(lag===1?10:21))<1e-10);
  }
});

test('quarter estimate follows the current quarter and advances when its actual is reported',()=>{
  const today=new Date('2026-12-15T12:00:00Z');
  assert.equal(upcomingQuarter('2026-Q3',today),'2026-Q4');
  assert.equal(upcomingQuarter('2026-Q4',today),'2027-Q1');
  assert.equal(upcomingQuarter('2024-Q2',today),'2026-Q4');
});

test('quarter estimates prefer published values, then a same-quarter seasonal estimate with sufficient history',()=>{
  const series={values:{'2026-Q3':[1,2],'2025-Q4':[8,1],'2024-Q4':[-3,2],'2023-Q4':[0,3]}};
  assert.equal(quarterProjection(series,'2026-Q4').growth,0);
  delete series.values['2025-Q4'];
  assert.equal(quarterProjection(series,'2026-Q4'),null);
  series.forecast={values:{'2026-Q4':[1,'2026-Q3']}};
  assert.equal(quarterProjection(series,'2026-Q4').growth,1);
  series.outlook={period:'2026-Q4',growth:2,yoy:3};
  assert.equal(quarterProjection(series,'2026-Q4'),series.outlook);
  assert.equal(quarterProjection(series,'2027-Q1'),null);
});
