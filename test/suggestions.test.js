'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'), doc = read('docs/suggestions.md'), part = h => doc.split(/^## /m).find(s => s.startsWith(h)), ids = h => [...part(h).matchAll(/^\| `([\w-]+)` \|/gm)].map(m => m[1]).sort();
const { HABITS } = require('../src/core/habits'), { LIMITS } = require('../src/core/limits');

test('the list names every trim, habit and limit there is, and nothing else', () => {
  const kinds = [...new Set([...(read('src/core/trims.js') + read('src/core/suggest.js')).matchAll(/\bkind: '(\w+)', group\b/g)].map(m => m[1]))].sort(); assert.ok(kinds.length >= 5); assert.deepEqual(ids('Trims'), kinds);
  assert.deepEqual(ids('Habits'), HABITS.map(h => h.id).sort()); assert.deepEqual(ids('Limits'), LIMITS.map(l => l.id).sort());
  for (const h of HABITS) { const row = part('Habits').split('\n').find(l => l.startsWith(`| \`${h.id}\``)); assert.equal(/\| Yes \|$/.test(row), !!h.rule, h.id); }
  for (const l of LIMITS) for (const n of l.choices) assert.ok(part('Limits').split('\n').find(x => x.startsWith(`| \`${l.id}\``)).includes(n.toLocaleString('en-US')), `${l.id} ${n}`);
});
test('every command an audit can name is on the list', () => { for (const [, c] of read('src/core/report.js').matchAll(/'(\/(?:tokens-on-trial:[\w-]+|plugin))'/g)) assert.ok(part('Next step').includes('`' + c + '`'), c); });
