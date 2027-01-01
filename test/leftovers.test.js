'use strict';
// Very large projects, the two places that were slow, and the small faults an
// outside check of 0.9.48 found.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { world, say, rep } = require('./kit'), report = require('../src/core/report'), { markUnknown } = require('../src/core/unknown'), { History } = require('../src/core/history'), schedule = require('../src/core/schedule'), live = require('../src/core/live'), { openingOf } = require('../src/core/detail'), { glob } = require('../src/core/adapters/claude-code');

test('a project with 300,000 steps can be read', () => {
  const at = Date.now() - 1000, p = { key: 'k', root: '/x', name: 'x', sessions: [{ helper: true, steps: Array.from({ length: 3e5 }, (_, i) => ({ at: at - i % 7 })) }] };
  assert.ok(report.usage(p, 7, [], {}).logsStart);
});

test('a day with use but no new session has no average for a session', async () => {
  const w = world(), a = w.proj('a'), n = Date.now(); w.log('s', [say(a, n - 864e5), rep(a, n - 864e5, 'A', 100, 0), rep(a, n - 1, 'B', 500, 0)]);
  await w.load(); const u = report.usage(w.core.projects[0], 1, [], w.daily.days(w.core.projects[0])); assert.equal(u.now.tokens, 500); assert.equal(u.now.perSession, null);
});

test('the check for unknown tokens looks at each step a few times, not once for every total', () => {
  let looks = 0; const n = 4000, steps = Array.from({ length: n }, (_, i) => ({ get at() { looks++; return 1e12 + i * 1000; }, model: 'claude-opus-5-6', input: 10, read: 0, write5m: 0, write1h: 0, output: 1, before: 0 }));
  // Claude Code counts 5 tokens more than the log shows from the middle on, and 100 more once, before a late reply.
  const totals = Array.from({ length: n }, (_, i) => ({ at: 1e12 + i * 1000, tokens: 11 * (i + 1) + (i >= n / 2 ? 5 : 0) + (i === 100 ? 100 : 0), cost: null }));
  const s = { file: '/p/s.jsonl', fresh: true, steps, totals }; markUnknown([s]);
  assert.deepEqual(s.unknown, [{ at: 1e12 + n / 2 * 1000, tokens: 5, cost: null }]); assert.equal(s.checkedTo, 1e12 + (n - 1) * 1000); assert.ok(looks < n * 60, `${looks} looks`);
});
test('steps and helpers that aren’t in the order of time are still counted up to each total', () => {
  const x = at => ({ at, model: 'claude-opus-5-6', input: 10, read: 0, write5m: 0, write1h: 0, output: 0, before: 0 }), s = { file: '/p/s.jsonl', fresh: true, steps: [x(5), x(1)], totals: [{ at: 2, tokens: 10, cost: null }, { at: 5, tokens: 33, cost: null }] }, h = { helper: true, file: '/p/s/subagents/agent-1.jsonl', steps: [x(3)] };
  markUnknown([s, h]); assert.deepEqual(s.unknown, [{ at: 5, tokens: 3, cost: null }]);
});

test('a clean-up of 100 old trims reads each record a few times', () => {
  const w = world(), h = new History(path.join(w.home, 'history'));
  for (let i = 0; i < 100; i++) { const id = 'c' + i, d = path.join(h.dir, id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '0'), 'x'); fs.writeFileSync(path.join(d, 'record.json'), JSON.stringify({ id, at: '2026-01-01T00:00:00Z', titles: ['t'], undone: null, files: [{ path: '/x', copy: '0', created: false }] })); }
  let n = 0; const was = fs.readFileSync; fs.readFileSync = function (p, ...a) { if (String(p).endsWith('record.json')) n++; return was.call(this, p, ...a); };
  try { assert.equal(h.clear(30).count, 100); } finally { fs.readFileSync = was; }
  assert.ok(n <= 500, `${n} reads`); assert.ok(h.list().every(r => r.cleared && r.files[0].copy === null)); assert.equal(h.old().count, 0);
});

test('set times stay right on the day the clock changes', () => {
  const was = process.env.TZ; process.env.TZ = 'America/Los_Angeles';
  const say = t => { const d = new Date(t); return `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  try {
    // March 14, 2027 has no 02:30. November 7 has 01:30 twice.
    assert.equal(say(schedule.lastRun('02:30', new Date(2027, 2, 14, 0, 0).getTime())), '3-13 02:30'); assert.equal(say(schedule.lastRun('02:30', new Date(2027, 2, 15, 1, 0).getTime())), '3-14 03:30');
    assert.equal(say(schedule.lastRun('02:30', new Date(2027, 10, 8, 1, 0).getTime())), '11-7 02:30');
    assert.equal(say(live.endOf({ from: '20:00', to: '02:30' }, new Date(2027, 2, 14, 4, 0).getTime())), '3-15 02:30'); assert.equal(say(live.endOf({ from: '20:00', to: '02:30' }, new Date(2027, 10, 7, 4, 0).getTime())), '11-8 02:30');
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

test('a session that listed its instruction files keeps their size when the files grow', () => {
  const s = files => ({ steps: [{ model: 'claude-sonnet-5-6', input: 5000, read: 0, write5m: 0, write1h: 0 }], startup: 5000, loaded: 5000, helper: false, opening: files });
  const own = openingOf(s([{ kind: 'files', files: [{ chars: 350 }] }]), 2000).files; assert.ok(own > 50 && own < 200, String(own)); assert.equal(openingOf(s([]), 2000).files, 2000);
});

// Tried with Claude Code itself on January 1, 2027, by looking at what it sent.
test('braces without a choice in them are part of a name', () => {
  const t = (p, f) => glob(p).test(f);
  assert.equal(t('**/scratch{build}/CLAUDE.md', '/a/scratch{build}/CLAUDE.md'), true); assert.equal(t('**/scratch{build}/CLAUDE.md', '/a/scratchbuild/CLAUDE.md'), false);
  assert.equal(t('**/x{a,b}/CLAUDE.md', '/a/xa/CLAUDE.md'), true); assert.equal(t('**/x{a,b}/CLAUDE.md', '/a/x{a,b}/CLAUDE.md'), false);
  assert.equal(t('**/s{1..3}/CLAUDE.md', '/a/s2/CLAUDE.md'), true); assert.equal(t('**/s{1..3}/CLAUDE.md', '/a/s4/CLAUDE.md'), false);
  assert.equal(t('**/{a,{b,c}}/CLAUDE.md', '/x/c/CLAUDE.md'), true); assert.equal(t('**/a{b/CLAUDE.md', '/x/a{b/CLAUDE.md'), true);
});

test('a session with 1,500 runs works out what failed in each run without reading every step each time', () => {
  const { failedRun } = require('../src/core/fails'); let looks = 0; const n = 1500;
  const steps = Array.from({ length: n * 5 }, (_, i) => ({ get id() { looks++; return 'i' + i; }, at: i, model: 'claude-opus-5-6', input: 10, read: 0, write5m: 0, write1h: 0, output: 1 })), chat = () => ({ name: 'x', session, helpers }), helpers = [], session = { steps, sent: [], ends: {}, retries: [{ at: 7, dropped: true, next: 'i8', wait: 1 }], gaveUp: [] };
  const out = Array.from({ length: n }, (_, r) => failedRun(chat(), r * 5, r * 5 + 5)); assert.equal(out[1].retries, 1); assert.equal(out.filter(Boolean).length, 1); assert.ok(looks < n * 20, `${looks} looks`);
});
