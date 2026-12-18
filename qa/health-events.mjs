import assert from 'node:assert/strict';
import test from 'node:test';
import {historical,historyBreak} from '../web/health-monitor.js';

import {displayMonitorScore} from '../web/economic-period.js';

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

test('history segments depend on coverage, cadence and verified comparable sources',()=>{
  const row=(p,s)=>[p,10,null,s];
  const field={sourceGroups:[0,0,2]};
  assert.equal(historyBreak(field,row('2020-Q4',0),row('2021-Q1',1)),'');
  assert.match(historyBreak(field,row('2020-Q4',0),row('2021-Q1',2)),/Source changes/);
  assert.match(historyBreak(field,row('2015',0),row('2016-Q4',1)),/Quarterly coverage begins at 2016-Q4/);
  assert.match(historyBreak(field,row('2021-01',0),row('2021-03',0)),/Missing monthly readings/);
  assert.match(historyBreak(field,row('2021-Q1',0),row('2021-Q3',1)),/Missing quarterly readings/);
  assert.equal(historyBreak({},row('2020',0),row('2021',0)),'');
});

test('the investor composite shows low pressure as a high score and preserves missing readings',()=>{
  for(const [pressure,conditions] of [[0,100],[13,87],[50,50],[100,0],[null,null],[undefined,null]]){
    assert.equal(displayMonitorScore(pressure,true),conditions);
  }
  assert.equal(displayMonitorScore(75,false),75);
  assert.equal(displayMonitorScore(null,false),null);
});
