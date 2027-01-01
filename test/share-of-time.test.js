'use strict';
// Each run's share of the time that the slider is set to.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { world, say, rep } = require('./kit'), page = require('../src/core/page'), { WINDOWS } = require('../src/core/recent');
const MIN = 6e4;

test('the shares of all runs add up to the slider’s total, for every time and every pick', async () => {
  const w = world(), a = w.proj('app'), b = w.proj('site'), now = Date.now(); let n = 0; const turn = (cwd, ago, tokens, o) => rep(cwd, now - ago * MIN, 'm' + n++, tokens, 10, o), ask = (cwd, ago, t) => say(cwd, now - ago * MIN, t);
  w.log('long', [ask(a, 400, 'Long job'), turn(a, 399, 1000, { stop: 'tool_use' }), turn(a, 90, 2000, { stop: 'tool_use' }), turn(a, 4, 4000), ask(a, 3, 'Next'), turn(a, 2, 500)]);
  w.log('site1', [ask(b, 50, 'Site job'), turn(b, 49, 3000)], 'q'); w.log('ahead', [ask(b, 9, 'Clock ahead'), turn(b, 8, 700), turn(b, -30, 9000)], 'q'); await w.load();
  const s = { core: w.core, daily: w.daily }, d = page.report(s, ''), rows = Object.fromEntries(d.stack.map(r => [r.text, r])), sum = (d, i) => d.stack.reduce((t, r) => t + (r.used ? r.used[i] : 0), 0);
  assert.deepEqual(rows['Long job'].used, [4010, 4010, 4010, 4010, 4010, 6020, 6020, 7030]); assert.equal(rows['Long job'].total, 7030); assert.deepEqual(rows['Next'].used, WINDOWS.map(() => 510)); assert.deepEqual(rows['Site job'].used, [0, 0, 0, 0, 3010, 3010, 3010, 3010]); assert.equal(rows['Clock ahead'].used[7], 710);
  for (const x of [d, page.report(s, 'long'), ...d.projects.map(p => page.report(s, '', p.id))]) WINDOWS.forEach((m, i) => assert.equal(sum(x, i), x.recent.windows[i].total, `${m} minutes`));
  assert.ok(!JSON.stringify(d.session.runs).includes('"used"'), 'only in the list beside the slider');
});

test('the words on a bubble follow the slider, and a run outside that time has none', () => {
  const dir = path.join(__dirname, '..', 'src', 'core', 'page'), src = fs.readFileSync(path.join(dir, 'stack.js'), 'utf8'), from = src.indexOf('function partOf('), code = src.slice(from, src.indexOf('function drawPart('));
  const back = /const BACK = .*;/.exec(fs.readFileSync(path.join(dir, 'page.js'), 'utf8'))[0], pct = /const pct = .*;/.exec(fs.readFileSync(path.join(dir, 'view.js'), 'utf8'))[0], partOf = vm.runInNewContext(`${back}${pct}const num = n => n.toLocaleString('en-US');${code};partOf`);
  const recent = { windows: WINDOWS.map((m, i) => ({ total: i < 1 ? 0 : i < 5 ? 1000 : 4000 })) }, r = { total: 1500, used: [0, 0, 5, 250, 1000, 1500, 1500, 1500] }, at = i => { const s = partOf(r, recent, i); return s && { ...s }; };
  assert.equal(at(0), null); assert.equal(at(1), null); assert.equal(at(2).share, '<1%'); assert.deepEqual(at(3), { share: '25%', of: 'of 30 min', title: '250 of the 1,000 tokens in the last 30 minutes. The whole run used 1,500' }); assert.equal(at(4).share, '100%'); assert.deepEqual(at(7), { share: '38%', of: 'of 1 day', title: '1,500 of the 4,000 tokens in the last day' });
  assert.equal(partOf({ total: 0 }, recent, 7), null); assert.equal(partOf(r, undefined, 7), null);
});

test('a helper that works on later, an older session’s helper, and a session with two logs', async () => {
  const { stack } = require('../src/core/stack'), now = Date.now(), at = m => now - m * MIN, step = (m, run, n, o) => ({ at: at(m), run, input: n, read: 0, write5m: 0, write1h: 0, output: 0, before: 0, stop: 'end_turn', model: 'claude-opus-5-6', tools: [], ...o });
  const ses = (id, runs, steps, o) => ({ file: `/x/${id}.jsonl`, runs, steps, stops: [], startup: 0, ...o }), list = l => l.map(session => ({ id: path.basename(session.file, '.jsonl'), name: 'n', project: { name: 'p' }, session, last: session.steps[session.steps.length - 1].at })).sort((a, b) => b.last - a.last);
  const main = ses('a', [{ at: at(200), text: 'Sends' }, { at: at(20), text: 'Second' }], [step(199, 0, 10), step(19, 1, 20)]), old = ses('b', [{ at: at(1700), text: 'Old' }], [step(1699, 0, 5)]);
  const help = (of, m, n) => ({ file: `/x/${path.basename(of.file, '.jsonl')}/subagents/h.jsonl`, helper: true, sender: of, runs: [], startup: 0, steps: [step(m, 0, n)] }), many = Array.from({ length: 30 }, (_, i) => ses('m' + i, [{ at: at(1600), text: 'm' }], [step(1599, 0, 1)]));
  const copy = [ses('c', [{ at: at(50), text: 'More' }], [step(40, 0, 100)]), { ...ses('c', [{ at: at(50), text: 'More' }], [step(30, 0, 600)]), file: '/y/c.jsonl' }], all = [main, old, ...many, ...copy];
  const helpers = [help(main, 3, 3000), help(old, 4, 2000)];
  // Started before the second message, as the log of the call says.
  helpers[0].steps.unshift(step(190, 0, 1));
  const rows = stack([{ name: 'p', sessions: [...all, ...helpers] }], list(all), { now }), by = t => rows.filter(r => r.text === t);
  assert.equal(rows[0].text, 'Sends'); assert.equal(by('Sends')[0].used[0], 3000); assert.equal(by('Sends')[0].last, at(3)); assert.ok(by('Sends')[0].end < at(20));
  assert.equal(by('Old')[0].used[0], 2000); assert.equal(rows[1].text, 'Old');
  assert.equal(by('More').length, 1); assert.deepEqual([by('More')[0].total, by('More')[0].steps, by('More')[0].used[3], by('More')[0].used[4]], [700, 2, 0, 700]);
});

test('a run in two logs: it opens with the steps of both, and the newer log says whether it’s done', async () => {
  const { walkAll } = require('../src/core/walk'), { sessionsOf } = require('../src/core/runs');
  const w = world(), a = w.proj('app'), b = w.proj('tree'), now = Date.now(), at = now - 9 * MIN, head = say(a, at, 'More');
  w.log('same', [head, rep(a, now - 5 * MIN, 'm1', 1000, 10, { stop: 'tool_use' })]); w.log('same', [head, rep(b, now - 3 * MIN, 'm2', 3000, 10), say(b, now - 2 * MIN, 'Next'), rep(b, now - MIN, 'm3', 50, 10)], 'q'); await w.load();
  const d = page.report({ core: w.core, daily: w.daily }, ''), r = d.stack.find(r => r.text === 'More'); assert.equal(r.total, 4020); assert.equal(r.state, 'done'); assert.equal(d.stack.filter(r => r.text === 'More').length, 1);
  const o = walkAll({ projects: w.core.projects, wordsOf: w.core.adapter.wordsOf, files: () => 0 }, sessionsOf(w.core.projects).filter(s => s.id === 'same'), r.at); assert.equal(o.total, 4020); assert.deepEqual(o.steps.map(s => s.total), [1010, 3010]); assert.equal(o.working, false); assert.match(o.steps[1].why, /another folder/);
  const one = page.report({ core: w.core, daily: w.daily }, 'same'); assert.equal(one.stack.find(r => r.text === 'More').total, 4020); assert.equal(one.recent.windows[7].total, 4080);
});

test('a helper of the older log doesn’t make a finished run look unfinished', () => {
  const { stack } = require('../src/core/stack'), now = Date.now(), st = (m, n, stop) => ({ at: now - m * MIN, run: 0, input: n, read: 0, write5m: 0, write1h: 0, output: 0, before: 0, stop, model: 'claude-opus-5-6', tools: [] });
  const log = (dir, steps) => ({ file: `/${dir}/c.jsonl`, runs: [{ at: now - 9 * MIN, text: 'More' }], steps, stops: [], startup: 0 }), old = log('x', [st(5, 100, 'tool_use')]), next = log('y', [st(3, 200, 'end_turn')]), help = { file: '/x/c/subagents/h.jsonl', helper: true, sender: old, runs: [], startup: 0, steps: [st(1, 50, 'end_turn')] };
  const project = { name: 'p', sessions: [old, next, help] }, rows = stack([project], [next, old].map(session => ({ id: 'c', name: 'n', project, session, last: session.steps[0].at })), { now });
  assert.equal(rows.length, 1); assert.equal(rows[0].state, 'done'); assert.equal(rows[0].total, 350); assert.equal(rows[0].helperCount, 1); assert.ok(!('lastOwn' in rows[0]));
});

test('a run shows the time on the clock beside how long ago it was, in the time zone picked in Settings', () => {
  const dir = path.join(__dirname, '..', 'src', 'core', 'page'), view = fs.readFileSync(path.join(dir, 'view.js'), 'utf8'), stack = fs.readFileSync(path.join(dir, 'stack.js'), 'utf8'), now = Date.parse('2027-01-01T21:40:00Z'), part = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));
  class At extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } toLocaleString(l, o) { return super.toLocaleString('en-US', o).replace(/\s/g, ' '); } }
  const { noteOf, whenClock } = vm.runInNewContext(`${part(view, 'let ZONE', 'const used')}ZONE = 'America/Los_Angeles'; const stepsOf = n => n + ' steps', num = String; ${/const lastOf = .*/.exec(stack)[0]}\n${part(stack, 'function noteOf', '// Where a run belongs')}; ({ noteOf, whenClock })`, { Date: At, Intl });
  const ago = m => now - m * MIN, r = (state, m) => noteOf({ state, steps: 3, total: 900, at: ago(m + 1), end: ago(m) });
  const at = '14 min ago, 13:26 2027/01/01'; assert.equal(r('done', 14), `3 steps, 900 tokens, ${at}`); assert.equal(r('stopped', 14), `You stopped it ${at}. 3 steps, 900 tokens`); assert.equal(r('quiet', 14), `Last news ${at}. 3 steps, 900 tokens`);
  assert.equal(noteOf({ state: 'stopped', steps: 3, total: 900, at: ago(50), end: ago(45), last: ago(5), stopped: ago(14) }), `You stopped it ${at}. 3 steps, 900 tokens`);
  for (let i = 0; i < 60; i++) { const t = ago(15) - i * 1000; assert.match(whenClock(t), i ? /^16 min ago, 13:24 / : /^15 min ago, 13:25 /); }
  for (const [m, t] of [[0, 'just now, 13:40 2027/01/01'], [-3, 'just now, 13:43 2027/01/01'], [59, '59 min ago, 12:41 2027/01/01'], [60, '1 hr ago, 12:40 2027/01/01'], [820, '13 hr ago, 00:00 2027/01/01'], [821, '13 hr ago, 23:59 2026/12/31'], [1440, '1 day ago, 13:40 2026/12/31'], [4400, '3 days ago, 12:20 2026/12/29']]) assert.equal(whenClock(ago(m)), t);
});

test('a stopped run knows when it was stopped, also long after its last step', () => {
  const { stateOf } = require('../src/core/stack'), now = Date.now(), at = m => now - m * MIN, x = { run: 0, at: at(45), stop: 'tool_use' }, s = { runs: [{ at: at(50), text: 'Long command' }, { at: at(5), text: 'Next' }], steps: [x], stops: [at(70), at(20)] }, r = { at: at(50), end: at(45) };
  assert.equal(stateOf(s, [r], 0, now), 'stopped'); assert.equal(r.stopped, at(20));
});
