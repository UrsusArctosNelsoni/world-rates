import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const file = await readFile(new URL('../web/mexico-fx-history.js',import.meta.url));
const {matchFxWindows,historicalRange,renderFxHistory} = await import('data:text/javascript;base64,' + file.toString('base64'));
const date = time => new Date(time).toISOString().slice(0,10);
const daily = Array.from({length:365*7},(_,i) => [date(Date.UTC(2018,0,1+i)), 10+i/1000 + Math.sin(i/40)]);
const dollar = daily.map(([d],i) => [d,100+Math.cos(i/20)]);
const source = rows => ({rows,status:'ok',frequency:'daily'});
const market = {series:{spot:source(daily),dollar:source(dollar)}};
const today = '2024-01-08';

test('daily analogues use no future information and have disjoint inputs and outcomes', () => {
  const {latest,selected} = matchFxWindows(daily,market,today);
  assert.equal(latest.date,today);
  assert.equal(selected.length,3);
  for (const [i,item] of selected.entries()) {
    assert.ok(item.end < latest.from);
    assert.ok(item.outcomes.every(o => o.date <= item.end && o.date>item.date));
    assert.ok(selected.slice(i+1).every(other => other.from>item.end || item.from>other.end));
  }
  const throughToday = daily.filter(([d]) => d<=today);
  assert.deepEqual(matchFxWindows(throughToday,market,today).selected,selected);
});

test('thin, stale and lower-frequency series do not produce daily analogues', () => {
  assert.equal(matchFxWindows(daily.slice(0,10),market,today),null);
  assert.equal(matchFxWindows(daily,market,'2028-01-01'),null);
  assert.equal(matchFxWindows(daily,{series:{...market.series,spot:{status:'ok',frequency:'monthly'}}},today),null);
});

const monthly = [['2020-12-01',10],['2021-03-01',20],['2021-06-01',10],['2021-09-01',10],['2021-12-01',10],['2022-03-01',500]];
test('extremes respect quote direction and omit an unfinished quarter', () => {
  const fx = historicalRange(monthly,'monthly',false,'2022-03-15');
  assert.equal(fx.count,4);
  assert.deepEqual([fx.low.move,fx.high.move],[-0.5,1]);
  assert.equal(fx.low.end.period,'2021 Q1');
  const usd = historicalRange(monthly,'monthly',true,'2022-03-15');
  assert.equal(usd.high.end.period,'2021 Q1');
  assert.equal(usd.high.move,1);
});

test('quarterly range requires complete endpoint coverage and never bridges a missing quarter', () => {
  assert.equal(historicalRange(monthly.slice(1),'monthly',false,'2022-03-15'),null);
  assert.equal(historicalRange(monthly,'daily',false,'2022-05-15'),null);
  const series = [...monthly,['2022-09-01',0.01]];
  const range = historicalRange(series,'monthly',false,'2023-01-01');
  assert.equal(range.count,5);
  assert.equal(range.low.end.period,'2022 Q1');
});

class Node {
  constructor(tag) { this.tag=tag; this.textContent=''; this.children=[]; }
  append(...nodes) { this.children.push(...nodes); }
  child(tag) { const node=new Node(tag); this.append(node); return node; }
  createTHead() { return this.child('thead'); }
  createTBody() { return this.child('tbody'); }
  insertCell() { return this.child('td'); }
  insertRow() { return this.child('tr'); }
  toString() { return this.textContent+' '+this.children.join(' '); }
}
globalThis.document={createElement:tag => new Node(tag)};
test('only the Mexico profile receives the peso case studies; the dollar index avoids a self-comparison', () => {
  assert.match(String(renderFxHistory([],null)), /December 1994/);
  const usa=String(renderFxHistory(daily,market,{country:'United States',code:'USD',reference:'basket'}));
  assert.match(usa,/broad US dollar index/);
  assert.doesNotMatch(usa,/peso|Past month-ends|Mexico/i);
  const other=String(renderFxHistory([],null,{country:'Bahamas',code:'BSD',regime:'peg'}));
  assert.match(other,/Insufficient history/);
  assert.match(other,/exchange-rate arrangement/);
  assert.doesNotMatch(other,/peso|Mexico/i);
});
