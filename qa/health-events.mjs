import assert from 'node:assert/strict';
import test from 'node:test';
import {historical} from '../web/health-monitor.js';

const event={start:'2020-01',end:'2020-12'};
const peak=(rule,rows,extra={})=>historical({rule,rows,...extra},event);

test('peak heat takes priority, then the worst reading within the event',()=>{
  const growth=[['2019-Q4',-28,100],['2020-Q1',-2,94],['2020-Q2',-20.47,100],
    ['2020-Q3',-8.116,100],['2020-Q4',-3.448,100]];
  assert.equal(peak('lower',growth)[0],'2020-Q2');
  for(const rule of ['higher','credit','service']){
    assert.equal(peak(rule,[['2020-Q1',15,99],['2020-Q2',14,100],['2020-Q3',12,100]])[0],'2020-Q2');
  }
});

test('inflation measures overshoots and undershoots against each observation’s own target',()=>{
  const field={rule:'target',targetCenters:{2019:4,2020:2},
    rows:[['2019-12',-6,100],['2020-01',11,100]]};
  assert.equal(historical(field,{start:'2019-12',end:'2020-01'})[0],'2019-12');
});

test('equally adverse or entirely unrated observations use the last date',()=>{
  assert.equal(peak('credit',[['2020-Q1',-1,0],['2020-Q2',-2,0]])[0],'2020-Q2');
  assert.equal(peak('lower',[['2020-Q1',-4,100],['2020-Q2',-4,100]])[0],'2020-Q2');
  assert.equal(peak('lower',[['2020-Q1',-4,100],['2020-Q2',-8,null]])[0],'2020-Q1');
  assert.equal(peak('target',[['2020-01',9,null],['2020-02',7,null]])[0],'2020-02');
  assert.equal(peak('higher',[]),undefined);
});
