'use strict';
// Folders with the same name, helpers that work in another folder, and helpers
// that go on in the background while the next run has begun.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { world, say, rep, sum } = require('./kit'), page = require('../src/core/page'), { runsOf, sessionsOf, helpersOf } = require('../src/core/runs'), { runsWith } = require('../src/core/log'), { walk } = require('../src/core/walk'), { overview } = require('../src/core/overview'), { numbers } = require('../src/core/share'), { recent } = require('../src/core/recent');
const H = 36e5, side = r => ({ ...r, isSidechain: true }), on = w => ({ core: w.core, daily: w.daily });
const send = (cwd, at, id, call, tokens) => rep(cwd, at, id, tokens, 0, { stop: 'tool_use', content: [{ type: 'tool_use', id: call, name: 'Agent', input: { description: 'Look', prompt: 'look' } }] });

test('two folders with one name: the project’s total has both, as the slider and the list do', async () => {
  const w = world(), a = w.proj('one/app'), b = w.proj('two/app'), c = w.proj('other'), n = Date.now();
  w.log('a', [say(a, n - 9000), rep(a, n - 8000, 'A', 1000, 0)], 'a'); w.log('b', [say(b, n - 7000), rep(b, n - 6000, 'B', 500, 0)], 'b'); w.log('c', [say(c, n - 5000), rep(c, n - 4500, 'C', 70, 0)], 'c');
  await w.load(); const id = page.report(on(w)).projects.find(p => p.name === 'app').id, d = page.report(on(w), '', id);
  assert.equal(d.recent.windows[7].total, 1500); assert.equal(d.session.sum.all, 1500); assert.equal(d.session.sum.session, 500); assert.equal(d.session.sum.others, 1000);
  // Over time follows one folder, as trims do, and says so.
  const o = overview(on(w), w.core.projects.find(p => p.root === b), {}, n); assert.equal(o.now.tokens, 500); assert.equal(o.sameName, 1);
  assert.equal(overview(on(w), w.core.projects.find(p => p.root === c), {}, n).sameName, 0);
});

test('one of two folders with one name is only in the saved history: its days still count', async () => {
  const w = world(), a = w.proj('one/app'), b = w.proj('two/app'), n = Date.now();
  const f = w.log('a', [say(a, n - 9000), rep(a, n - 8000, 'A', 1000, 0)], 'a'); w.log('b', [say(b, n - 7000), rep(b, n - 6000, 'B', 500, 0)], 'b');
  await w.save(); fs.unlinkSync(f); await w.load();
  assert.equal(page.report(on(w)).session.sum.all, 1500);
  await w.save(); await w.load(); assert.equal(page.report(on(w)).session.sum.all, 1500);
});

test('a helper in a worktree counts in the project and the session that sent it out', async () => {
  const w = world(), a = w.proj('app'), t = w.proj('app-wt', path.join(a, '.git', 'worktrees', 'wt')), n = Date.now();
  w.log('s', [say(a, n - 9000), send(a, n - 8000, 'A', 'c1', 100), rep(a, n - 2000, 'B', 200, 0)], 'a');
  w.log('agent-1', [side(say(t, n - 7000)), side(rep(t, n - 6000, 'H', 5000, 0))], 'a/s/subagents');
  await w.load(); assert.deepEqual(w.core.projects.map(p => p.name), ['app']);
  const d = page.report(on(w)); assert.equal(d.session.sum.session, 5300); assert.equal(d.session.sum.all, 5300); assert.equal(d.session.runs[0].total, 5300); assert.equal(d.recent.windows[7].total, 5300); assert.equal(d.recent.windows[7].helperCount, 1);
  const o = overview(on(w), w.core.projects[0], {}, n); assert.equal(o.now.tokens, 5300); assert.equal(o.now.helpers, 1);
  // An older version saved it under the worktree. It moves, and isn't there twice.
  const today = Object.keys(w.daily.days(w.core.projects[0]))[0], row = n => [0, 1, 0, 0, n, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  fs.writeFileSync(w.daily.file, JSON.stringify({ version: 1, saved: n - 1000, projects: { [t]: { name: 'app-wt', days: { [today]: row(5000) } } } })); await w.load();
  const all = () => numbers(w.core, w.daily, n).days.reduce((k, x) => k + x.total, 0); assert.equal(all(), 5300); await w.save(); await w.load(); assert.equal(all(), 5300); assert.equal(sum(w.daily.days(w.core.projects[0])), 5300);
});

test('a helper whose session’s log is gone stays in its own folder', async () => {
  const w = world(), t = w.proj('app-wt'), n = Date.now();
  w.log('agent-1', [side(say(t, n - 7000)), side(rep(t, n - 6000, 'H', 5000, 0))], 'a/s/subagents');
  await w.load(); assert.deepEqual(w.core.projects.map(p => p.name), ['app-wt']); assert.equal(sum(w.daily.days(w.core.projects[0])), 5000);
});

// The helper is sent out in the first run and takes its first step in the second.
async function late(meta) {
  const w = world(), a = w.proj('app'), n = Date.now() - H;
  w.log('s', [say(a, n, 'first'), send(a, n + 1000, 'A', 'c1', 100), rep(a, n + 2000, 'B', 200, 0), say(a, n + 10000, 'second'), rep(a, n + 20000, 'C', 300, 0)], 'a');
  const f = w.log('agent-1', [side(say(a, n + 11000)), side(rep(a, n + 12000, 'H', 5000, 0))], 'a/s/subagents'); if (meta) fs.writeFileSync(f.replace('.jsonl', '.meta.json'), JSON.stringify(meta));
  await w.load(); return { w, s: sessionsOf(w.core.projects)[0], n };
}
test('a helper belongs to the run that sent it out, also when it works during the next one', async () => {
  const { w, s, n } = await late({ toolUseId: 'c1' }), help = helpersOf(w.core.projects, 's'), runs = runsOf(s.session, help);
  assert.deepEqual(runs.map(r => [r.total, r.helperCount]), [[5300, 1], [300, 0]]);
  assert.ok(runs[0].end < runs[1].at, 'a run ends before the next one begins');
  const steps = at => walk({ projects: w.core.projects, wordsOf: w.core.adapter.wordsOf }, s, at).steps.filter(x => x.helper).length; assert.deepEqual(runs.map(r => steps(r.at)), [1, 0]);
  help[0].steps[0].did = [{ name: 'Read', file: '/x' }]; assert.deepEqual(runsWith(s, w.core.projects).map(r => r.calls.filter(c => c.file === '/x').length), [1, 0]); assert.ok(n);
});
test('a helper that doesn’t say who sent it out goes by its time', async () => {
  const { w, s } = await late(null); assert.deepEqual(runsOf(s.session, helpersOf(w.core.projects, 's')).map(r => r.total), [300, 5300]);
});

test('the last minutes leave out steps from a clock that was ahead, and know a helper’s newest step', async () => {
  const w = world(), a = w.proj('app'), n = Date.now();
  w.log('s', [say(a, n - 9000), rep(a, n - 8000, 'A', 100, 0), rep(a, n + 5 * H, 'F', 7000, 0)], 'a'); w.log('agent-1', [side(say(a, n - 7000)), side(rep(a, n - 3000, 'H', 50, 0))], 'a/s/subagents');
  await w.load(); const r = recent(w.core.projects, sessionsOf(w.core.projects), n); assert.equal(r.windows[0].total, 150); assert.equal(r.windows[7].total, 150); assert.equal(r.newest, n - 3000);
});

test('the shared page has the days of a project whose logs are gone, and no day that is still to come', async () => {
  const w = world(), a = w.proj('a'), b = w.proj('b'), n = Date.now(), f = w.log('a', [say(a, n - 5 * 24 * H), rep(a, n - 5 * 24 * H + 1, 'A', 2000, 100)], 'a');
  w.log('b', [say(b, n - 9000), rep(b, n - 8000, 'B', 1000, 100), rep(b, n + 3 * 24 * H, 'F', 7000, 0)], 'b'); await w.save();
  const all = d => d.days.reduce((t, x) => t + x.total, 0); assert.equal(all(numbers(w.core, w.daily, n)), 3200);
  fs.unlinkSync(f); await w.load(); assert.equal(all(numbers(w.core, w.daily, n)), 3200);
  await w.save(); await w.load(); assert.equal(all(numbers(w.core, w.daily, n)), 3200);
});

test('Over time says how many days hold numbers an older version saved', async () => {
  const w = world(), a = w.proj('app'), n = Date.now(); w.log('s', [say(a, n - 9000), rep(a, n - 8000, 'A', 100, 0)]); await w.save();
  const day = require('../src/core/daily').day, old = day(n - 40 * 24 * H), row = [0, 1, 0, 0, 900, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], of = from => overview(on(w), w.core.projects[0], { from, to: day(n) }, n).older;
  await w.load(); assert.equal(of(old), 0);
  fs.writeFileSync(w.daily.file, JSON.stringify({ version: 1, saved: n - 1000, projects: { [a]: { name: 'app', days: { [old]: row } } } }));
  await w.load(); assert.equal(of(old), 1); assert.equal(of(day(n - 6 * 24 * H)), 0);
});

test('a helper of a session that went on in another folder counts once', async () => {
  const w = world(), a = w.proj('app'), b = w.proj('two'), n = Date.now(), one = [say(a, n - 9000), rep(a, n - 8000, 'A', 100, 0)];
  w.log('s', one, 'a'); w.log('agent-1', [side(say(a, n - 7000)), side(rep(a, n - 6000, 'H', 5000, 0))], 'a/s/subagents'); await new Promise(go => setTimeout(go, 30)); w.log('s', [...one, rep(b, n - 4000, 'B', 20, 0)], 'b');
  await w.load(); const all = sessionsOf(w.core.projects), r = recent(w.core.projects, all, n); assert.equal(r.windows[7].total, 5120); assert.equal(r.windows[7].helperCount, 1);
  assert.equal(all.reduce((k, s) => k + runsOf(s.session, helpersOf(w.core.projects, s)).reduce((m, x) => m + x.total, 0), 0), 5120);
});
test('Over time also names a folder with the same name that is only in the saved history', async () => {
  const w = world(), a = w.proj('one/app'), b = w.proj('two/app'), n = Date.now(), f = w.log('a', [say(a, n - 9000), rep(a, n - 8000, 'A', 1000, 0)], 'a'); w.log('b', [say(b, n - 7000), rep(b, n - 6000, 'B', 500, 0)], 'b');
  await w.save(); fs.unlinkSync(f); await w.load(); assert.equal(overview(on(w), w.core.projects[0], {}, n).sameName, 1);
});
