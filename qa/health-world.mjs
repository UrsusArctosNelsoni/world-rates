import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {countryEvents} from '../web/health-events.js';

const read = async path => JSON.parse(await readFile(new URL('../dist/'+path, import.meta.url)));
const catalog = (await read('economy/index.json')).countries;
const coverage = (await read('monitor-coverage.json')).countries;
assert.deepEqual(Object.keys(coverage).sort(),Object.keys(catalog).sort());
const index = (await read('economy-health.json')).countries;
assert.deepEqual(Object.keys(index).sort(),Object.keys(catalog).sort());
let economist = 0, investor = 0;
for (const [slug, entry] of Object.entries(catalog)) {
  const country = await read('economy-health/'+slug+'.json');
  assert.equal(country.name,entry.name);
  const events = [...countryEvents(slug), ...country.events];
  const ids = new Set(events.map(e => e.id));
  assert.equal(ids.size,events.length,slug+' duplicate event');
  assert(ids.has('financial') && ids.has('pandemic'));
  assert(events.some(e => !e.scope.startsWith('Global')),slug+' lacks a domestic window');
  for (const e of events) assert(e.url.startsWith('https://') && e.start<=e.end, slug+' '+e.name);
  for (const [lens, count] of [[country,9],[country.pressure,12]]) {
    assert.equal(lens.fields.filter(f=>f.core).length,count);
    const q = lens.history[lens.current];
    const record = coverage[slug][lens===country?'economist':'investor'];
    assert.equal(record.period,lens.current);
    assert.equal(record.score,q.score);
    assert.deepEqual(record.missing,lens.fields.filter(f=>f.core && !Number.isFinite(q.inputs[f.key]?.heat)).map(f=>f.label));
    const eligible = Object.values(q.inputs).filter(i=>Number.isFinite(i?.heat));
    assert.equal(q.score!==null,eligible.length===count,slug+' incomplete composite');
    if(q.score!==null) {
      assert(q.score>=0 && q.score<=100);
      if(lens===country)economist++;else investor++;
    }
    for(const f of lens.fields)for(const [,value,heat,source] of f.rows){
      assert(Number.isFinite(value) && (heat===null || Number.isFinite(heat) && heat>=0 && heat<=100));
      assert(f.sources[source]?.[1],slug+' missing source for '+f.key);
    }
  }
}
console.log(Object.keys(catalog).length+' economies verified. Complete current composites: '+economist+' economist, '+investor+' investor.');
