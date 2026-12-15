import assert from 'node:assert/strict';
import test from 'node:test';
import {spreadChange} from '../web/detail.js';
import {peerFit} from '../web/peer-ranking.js';

test('monthly changes match the target calendar month across different month lengths',()=>{
  const feb=[['2023-02-28',-30],['2023-08-31',0],['2024-01-31',-10],['2024-02-29',-20]];
  assert.deepEqual([1,6,12].map(m=>spreadChange(feb,m,true)),[-10,-20,10]);
  assert.equal(spreadChange(feb,2,true),undefined);
});

test('daily lookbacks only use a recent common date on or before the target',()=>{
  const points=[['2023-12-20',2],['2024-01-26',0],['2024-01-30',40],['2024-02-29',8]];
  assert.equal(spreadChange(points,1,false),8);
  assert.equal(spreadChange(points,2,false),undefined);
});

test('peer ranking uses common-year GDP and known structural matches',()=>{
  const base={gdp:{2024:100,2025:200},region:'LCN',income:'UMC',currency:'MXN'};
  const other={...base,gdp:{2024:50}};
  assert.equal(peerFit(base,other,'BBB','BBB+').score,12.5);
  assert.equal(peerFit({},{},null,null).score,0);
  assert.ok(peerFit(base,other,'BBB','BBB+').reasons.some(x=>x.includes('2024')));
});
