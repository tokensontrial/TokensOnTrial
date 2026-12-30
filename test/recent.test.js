'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { recent, WINDOWS } = require('../src/core/recent'), { sessionsOf } = require('../src/core/runs');

test('the slider counts each step at the time it happened, for the project and session picked', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-recent-')), dir = path.join(base, '.claude'), now = Date.now();
  const write = (root, name, rows) => { const f = path.join(dir, 'projects', root, name); fs.mkdirSync(path.join(base, root, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(([ago, more]) => JSON.stringify({ cwd: path.join(base, root), timestamp: new Date(now - ago * 6e4).toISOString(), ...more })).join('\n') + '\n'); };
  const user = (ago, text) => [ago, { type: 'user', message: { role: 'user', content: text } }], step = (ago, id, read, fresh) => [ago, { type: 'assistant', message: { id, model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: fresh, output_tokens: 100 }, content: [{ type: 'text', text: 'ok' }] } }];
  // One run that began 25 minutes ago, with a helper 8 minutes ago, and one from two days ago.
  write('shop', 'long.jsonl', [user(25, 'A long run'), step(24, 'a', 0, 5000), step(15, 'b', 5000, 1000), step(3, 'c', 6000, 500)]);
  write('shop', 'long/subagents/agent-1.jsonl', [user(9, 'Help'), step(8, 'h', 0, 2000)]);
  write('shop', 'ancient.jsonl', [user(2881, 'Long ago'), step(2880, 'o', 0, 9000)]);
  write('other', 'x.jsonl', [user(91, 'Elsewhere'), step(90, 'e', 0, 7000)]);
  const core = new Core({ dir, historyDir: path.join(base, 'tot', 'history') }), daily = new Daily(path.join(base, 'tot')); await core.load();
  const by = l => Object.fromEntries(l.map(w => [w.minutes, w.total])), all = page.report({ core, daily }, '');
  assert.deepEqual(WINDOWS, [5, 10, 20, 30, 60, 120, 360, 1440]);
  assert.deepEqual(by(all.recent.windows), { 5: 6600, 10: 8700, 20: 14800, 30: 19900, 60: 19900, 120: 27000, 360: 27000, 1440: 27000 });
  const w = all.recent.windows[1]; assert.deepEqual([w.sessions, w.steps, w.helperCount, w.helpers], [1, 1, 1, 2100]); assert.equal(all.recent.windows[5].sessions, 2);
  for (const r of all.recent.windows) assert.equal(r.startup + r.reread + r.newInput + r.output + r.helpers, r.total);
  // Each row is what one step added, and the rows make up the total.
  const l = all.recent.steps; assert.deepEqual(l.map(x => x.total), [6600, 2100, 6100, 5100, 7100]); assert.equal(l.reduce((n, x) => n + x.total, 0), all.recent.windows[7].total); assert.equal(l[1].helper, true);
  for (const x of l) assert.equal(x.again + x.fresh + x.output, x.total); assert.equal(l[0].did, 'Answered'); assert.equal(all.recent.newest, l[0].at); assert.equal(all.recent.working, false);
  const id = n => all.projects.find(p => p.name === n).id;
  assert.equal(page.report({ core, daily }, '', id('other')).recent.windows[7].total, 7100); assert.equal(page.report({ core, daily }, '', id('shop')).recent.windows[7].total, 19900);
  assert.equal(page.report({ core, daily }, 'ancient', id('shop')).recent.windows[7].total, 0, 'a picked session counts alone');
  assert.equal(recent(core.projects, sessionsOf(core.projects), now + 864e5 * 4).windows[7].total, 0);
  page.setBreakdown(daily, { session: 'long', on: false }); const less = page.report({ core, daily }, ''); assert.equal(less.recent.windows[7].total, 7100); assert.equal(less.recentHidden, 1);
  page.setBreakdown(daily, { on: false }); assert.equal(page.report({ core, daily }, '').recent, undefined);
});
