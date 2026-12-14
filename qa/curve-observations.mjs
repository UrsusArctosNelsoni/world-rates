import assert from 'node:assert/strict';
import test from 'node:test';
import {curveSnapshot} from '../web/detail.js';

test('daily curve keeps dated quotes inside the window and excludes future observations', () => {
  const rows = [
    {date: '2026-12-02', yields: {30: 5}},
    {date: '2026-12-09', yields: {1: 0, 2: -0.1}},
    {date: '2026-12-11', yields: {2: 1.1}},
    {date: '2026-12-14', yields: {10: 4}}
  ];
  assert.deepEqual(curveSnapshot(rows, '2026-12-11', 'daily'), {
    date: '2026-12-11', yields: {1: 0, 2: 1.1}, dates: {1: '2026-12-09', 2: '2026-12-11'}
  });
});

test('monthly overlays match calendar months and leave gaps when a period is missing', () => {
  const rows = [{date: '2024-01-31', yields: {10: 2}}];
  assert.equal(curveSnapshot(rows, '2024-02-29', 'monthly', 1).date, '2024-01-31');
  assert.equal(curveSnapshot(rows, '2024-03-31', 'monthly', 1), undefined);
});

test('sparse Brazilian history uses a single dated snapshot before the target', () => {
  const rows = [{date:'2026-10-30',yields:{2:10,10:12}},{date:'2026-11-30',yields:{2:8,10:9}}];
  const prior=curveSnapshot(rows,'2026-12-11','daily',1,35);
  assert.equal(prior.date,'2026-10-30');
  assert.equal(prior.yields[10],12);
  assert.equal(curveSnapshot(rows,'2026-12-11','daily',6,35),undefined);
});
