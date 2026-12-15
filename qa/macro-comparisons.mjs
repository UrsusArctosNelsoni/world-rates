import assert from 'node:assert/strict';
import test from 'node:test';
import {latestMacroReading,nominalGdpReading,surveyProjection,upcomingQuarter} from '../web/quarterly-macro.js';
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

test('only an attributed consensus can populate an expected period, including a zero forecast',()=>{
  const series={values:{'2026-Q3':[1,2],'2025-Q4':[8,1],'2024-Q4':[-3,2],'2023-Q4':[0,3]},
    outlook:{period:'2026-Q4',growth:2},forecast:{values:{'2026-Q4':[1,'2026-Q3']}}};
  assert.equal(surveyProjection(series,'2026-Q4'),null);
  series.consensus={source:'Survey',url:'https://example.com/survey',values:{'2026-Q4':[0,'November 2026']}};
  assert.equal(surveyProjection(series,'2026-Q4').growth,0);
  assert.equal(surveyProjection(series,'2027-Q1'),null);
});

test('snapshot uses the most recent observed period, with the published growth basis',()=>{
  const series={annual:{values:{'2024':2},consensus:{values:{'2027':[5]}}},
    monthly:{values:{'2025-11':[0.2,3]},calendar:{rows:{
      jan:{period:'Jan',time:'2026-02-10T12:00:00Z',actual:null,forecast:2},
      dec:{period:'Dec',time:'2026-01-10T12:00:00Z',actual:0},
      revision:{period:'Nov',time:'2026-01-12T12:00:00Z',actual:0.5}
    }}}};
  const actual=latestMacroReading(series,'mexico');
  assert.deepEqual([actual.value,actual.basis,actual.period],[0,'MoM','Dec 2025']);
  series.monthly.values['2025-12']=[0,2.9];
  assert.equal(latestMacroReading(series,'mexico').basis,'YoY');
  assert.equal(latestMacroReading({annual:series.annual},'mexico').period,'2024');
  assert.equal(latestMacroReading({},'mexico'),undefined);
});

test('nominal GDP snapshot matches chart growth across missing quarters and annual-only countries',()=>{
  const data={quarterly:{source:'National accounts',values:{
    '2025-Q3':[100,100],'2026-Q2':[110,101],'2026-Q3':[120,104]
  }}};
  let reading=nominalGdpReading(data);
  assert.equal(reading.period,'Q3 2026');
  assert.equal(reading.basis,'YoY');
  assert.ok(Math.abs(reading.value-20)<1e-10);
  delete data.quarterly.values['2025-Q3'];
  reading=nominalGdpReading(data);
  assert.equal(reading.basis,'QoQ');
  assert.ok(Math.abs(reading.value-100*(120/110-1))<1e-10);
  data.annual={values:{'2025':[100,90],'2026':[100,95]}};
  assert.equal(nominalGdpReading(data).value,0);
  assert.equal(nominalGdpReading({}),undefined);
});

test('U.S. headline GDP compounds domestic quarter growth once and preserves published release rates',()=>{
  const records={quarterly:{feed:'us_gdp',source:'BEA via FRED',values:{'2026-Q3':[1.053711,2.290199]}}};
  const headline=latestMacroReading(records,'united-states','gdp');
  assert.equal(headline.value.toFixed(1),'4.3');
  assert.equal(headline.basis,'QoQ ann.');
  assert.equal(latestMacroReading(records,'mexico','gdp').basis,'YoY');
  assert.equal(latestMacroReading(records,'united-states','cpi').value,2.290199);
  records.quarterly.calendar={title:'U.S. GDP',rows:{newer:{time:'2027-01-28T13:30:00Z',period:'Q4',actual:2.2}}};
  assert.equal(latestMacroReading(records,'united-states','gdp').value,2.2);
});
