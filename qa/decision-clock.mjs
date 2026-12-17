import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nextDecision} from '../web/decision-clock.js';

const {authorities}=JSON.parse(readFileSync(new URL('../data/decision-calendars.json',import.meta.url)));
const next=(bank,instant)=>nextDecision({decisionCalendar:authorities[bank]},new Date(instant));
const midnight='2026-12-18T00:30:00Z';
for(const zone of ['America/Los_Angeles','America/Mexico_City','UTC','Asia/Tokyo']){
  process.env.TZ=zone;
  for(const [bank,day] of Object.entries({
    Mexico:'2027-02-11',Sweden:'2027-02-03','Czech Republic':'2027-02-04',Colombia:'2026-12-18',Russia:'2026-12-18'
  })){
    assert.equal(next(bank,midnight).day,day,bank+' in '+zone);
  }
}
assert.equal(next('Mexico','2026-12-17T18:59:59Z').day,'2026-12-17');
assert.equal(next('Mexico','2026-12-17T19:00:00Z').day,'2027-02-11');
assert.equal(next('Russia','2026-12-18T10:30:00Z').day,'2027-02-12');
assert.equal(next('Colombia','2026-12-19T05:00:00Z').day,'2027-01-29');
assert.deepEqual(authorities.Mexico.dates.filter(d=>d.startsWith('2027')),
  ['02-11','03-18','05-06','06-24','08-12','09-23','11-04','12-16'].map(d=>'2027-'+d));
assert.equal(next('Mexico',midnight).timeLabel,'13:00 Mexico City');
console.log('Verified five decision calendars and release boundaries across four viewer time zones.');
