import assert from 'node:assert/strict';
import test from 'node:test';
import {domesticRates} from '../web/macro-comparisons.js';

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
  assert.deepEqual(values['2025-Q3'],[-0.1,null]);
  assert.equal(values['2025-Q4'],undefined);
});
