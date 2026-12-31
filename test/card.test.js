'use strict';
const test = require('node:test'), assert = require('node:assert'), { verdictOf } = require('../src/core/page/card');
const d = (startup, more = {}) => ({ project: 'secret-shop', split: { total: 1000000, startup, reread: 1000 }, repeats: { count: 1, list: [{ path: 'secret.js' }] }, small: { count: 0 }, trims: [], ...more });
test('card: the verdict follows the share of startup content', () => {
  for (const [n, want] of [[500000, 'Guilty of bloat'], [499999, 'Guilty on a lesser charge'], [250000, 'Guilty on a lesser charge'], [249999, 'Not guilty'], [0, 'Not guilty']]) assert.equal(verdictOf(d(n)).verdict, want, n);
  assert.equal(verdictOf(d(400)).share, 'under 1'); assert.equal(verdictOf({ split: { total: 0 } }), null);
});
test('card: holds numbers and no file or project name', () => {
  const v = verdictOf(d(600000)); assert.ok(!/secret/.test(JSON.stringify(v))); assert.ok(v.charges.some(c => c[1] === '1 time')); assert.ok(!v.charges.some(c => /big model/.test(c[0])));
  assert.match(verdictOf(d(600000, { trims: [{ savedSoFar: 2500000 }, { savedSoFar: -5 }] })).sentence, /2\.5 million/);
});
