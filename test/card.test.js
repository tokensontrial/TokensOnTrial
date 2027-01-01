'use strict';
const test = require('node:test'), assert = require('node:assert'), { cardOf } = require('../src/core/page/card');
const d = (startup, more = {}) => ({ project: 'secret-shop', split: { total: 1000000, startup, reread: 1000 }, repeats: { count: 1, list: [{ path: 'secret.js' }] }, small: { count: 0 }, trims: [], ...more });
test('card: the verdict follows the share of startup content', () => {
  for (const [n, want] of [[500000, 'Guilty of bloat'], [499999, 'Guilty on a lesser charge'], [250000, 'Guilty on a lesser charge'], [249999, 'Not guilty'], [0, 'Not guilty']]) assert.equal(cardOf(d(n)).verdict, want, n);
  assert.equal(cardOf(d(400)).share, 'under 1'); assert.equal(cardOf({ split: { total: 0 } }), null); assert.equal(cardOf(null), null, 'pressed before the numbers are in');
  assert.equal(cardOf(d(496000)).share, '49', 'never rounded up to the next verdict'); assert.equal(cardOf({ split: { total: 999999999, startup: 1, reread: 1 } }).total, '1.0 billion');
});
test('card: holds numbers and no file or project name', () => {
  const v = cardOf(d(600000)); assert.ok(!/secret/.test(JSON.stringify(v))); assert.ok(v.charges.some(c => c[1] === '1 time')); assert.ok(!v.charges.some(c => /big model/.test(c[0])));
  assert.match(cardOf(d(600000, { trims: [{ savedAtEveryStep: 2500000, savedSoFar: 9 }, { savedAtEveryStep: -5 }] })).sentence, /2\.5 million/);
});
test('page: no two scripts of a page define the same name, because the last one would win without a word', () => {
  const fs = require('fs'), path = require('path'), at = f => path.join(__dirname, '../src/core/page', f), files = [...fs.readFileSync(at('index.html'), 'utf8').matchAll(/<script src="([\w.]+)"/g)].map(m => m[1]), seen = new Map(); assert.ok(files.length > 6);
  for (const f of files) for (const [, n] of fs.readFileSync(at(f), 'utf8').matchAll(/^(?:async )?(?:function|const|let|var) (\w+)/gm)) { assert.ok(!seen.has(n), `${n} is in ${f} and ${seen.get(n)}`); seen.set(n, f); }
});
