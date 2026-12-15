import assert from 'node:assert/strict';
import test from 'node:test';
import {gradeBand, latestRatings, ratingRows, actionCell} from '../web/sovereign-ratings.js';

test('classifies the boundary on each agency scale', () => {
  for(const [agency,low,high] of [['S&P','BB+','BBB-'],['Fitch','BB+','BBB-'],["Moody's",'Ba1','Baa3'],['DBRS','BB (high)','BBB (low)']]){
    assert.equal(gradeBand(agency,low).tone,'neg');
    assert.equal(gradeBand(agency,high).tone,'pos');
    assert.equal(gradeBand(agency,'NR').tone,'');
  }
  assert.equal(gradeBand('Fitch','RD').tone,'neg');
  assert.equal(gradeBand('DBRS','unknown').tone,'');
});

test('latest agency status includes withdrawals and retains missing fields', () => {
  const rows=[{agency:'Fitch',date:'2026-09-18',grade:'NR'}, {agency:'Fitch',date:'2025-04-10',grade:'BBB-',action:'Rating upgraded'}];
  assert.equal(latestRatings(rows).get('Fitch').grade,'NR');
  const table=ratingRows(rows);
  assert.equal(table.length,4);
  assert.match(table[2][1],/Not rated/);
  assert.equal(table[2][4],'Not reported');
  assert.equal(table[0][1],'No data');
});

test('action direction is independent of the rating and its outlook', () => {
  assert.match(actionCell('Rating downgraded from Baa2'),/class="neg"/);
  assert.match(actionCell('Outlook upgrade'),/class="pos"/);
  assert.match(actionCell('Rating affirmed'),/class=""/);
  assert.match(actionCell('On watch for possible downgrade'),/class=""/);
});
