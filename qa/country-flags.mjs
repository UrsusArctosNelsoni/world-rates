import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {countryCode, flag} from '../web/country-flags.js';

const read = path => readFileSync(new URL(path, import.meta.url));
const catalog = JSON.parse(read('../data/economies.json'));
const css = read('../web/style.css').toString();
const atlas = read('../web/country-flags.png');

test('each country flag points to its own complete tile in the directory atlas', () => {
  const offsets = new Set();
  const height = atlas.readUInt32BE(20);
  assert.equal(atlas.readUInt32BE(16), 32);
  for (const [code, name] of Object.values(catalog)) {
    if (code === 'JG') {
      // The Channel Islands entry groups multiple territories.
      assert.equal(flag(name), '');
      continue;
    }
    assert.equal(countryCode(name), code, name);
    const rule = css.match(new RegExp('\\.flag-' + code + '\\{background-position:0 (-?\\d+)px\\}'));
    assert.ok(rule, name);
    const top = -2 * Number(rule[1]);
    assert.ok(top >= 0 && top + 24 <= height && top % 24 === 0, name);
    assert.ok(!offsets.has(top), name);
    offsets.add(top);
  }
});

test('alternate market names retain the same flag as the directory', () => {
  for (const [alias, name] of [['Türkiye','Turkey'], ['Czechia','Czech Republic'], ['Republic of Korea','South Korea']]) {
    assert.equal(flag(alias), flag(name));
  }
});
