'use strict';
// The stack of runs beside the time slider: what's there, in which order and state, and what opens by itself.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { Core } = require('../src/core/index'), { stack } = require('../src/core/stack'), { sessionsOf } = require('../src/core/runs');
const MIN = 6e4;

function build() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-stack-')), dir = path.join(base, '.claude'), now = Date.now(); let n = 0;
  fs.mkdirSync(path.join(base, 'shop', '.git'), { recursive: true });
  const row = (ago, more) => JSON.stringify({ cwd: path.join(base, 'shop'), timestamp: new Date(now - ago * MIN).toISOString(), ...more });
  const say = (ago, content) => row(ago, { type: 'user', message: { role: 'user', content } });
  const step = (ago, stop = 'end_turn') => row(ago, { type: 'assistant', message: { id: `m${++n}`, model: 'claude-opus-5-6', stop_reason: stop, usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000, output_tokens: 10 }, content: stop === 'tool_use' ? [{ type: 'tool_use', id: `t${n}`, name: 'Read', input: {} }] : [] } });
  // changed: how many minutes ago the log was last written.
  const write = (name, changed, rows) => { const f = path.join(dir, 'projects', 'shop', `${name}.jsonl`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.join('\n') + '\n'); const t = (now - changed * MIN) / 1000; fs.utimesSync(f, t, t); };
  const core = new Core({ dir, historyDir: path.join(base, 'history') });
  return { say, step, write, core, rows: async o => { await core.load(); return stack(core.projects, sessionsOf(core.projects), { now, sent: core.sent, ...o }); } };
}
const brief = l => l.map(r => [r.text, r.state, r.steps]);

test('runs that are going on come first, also a first message that has no numbers yet', async () => {
  const s = build();
  s.write('a', 30, [s.say(50, 'One'), s.step(49), s.say(40, 'Two'), s.step(39)]);
  s.write('b', 2, [s.say(3, 'Busy'), s.step(2, 'tool_use')]);
  s.write('c', 0, [s.say(0, 'Just sent')]);
  const l = await s.rows();
  assert.deepEqual(brief(l), [['Just sent', 'waiting', 0], ['Busy', 'working', 1], ['Two', 'done', 1], ['One', 'done', 1]]);
  assert.equal(l[0].total, 0); assert.equal(l[0].project, 'shop'); assert.equal(l[1].total, 1010);
  assert.equal(s.core.sessions.length, 2, 'a session without tokens stays out of every count');
  assert.deepEqual(brief(await s.rows({ off: id => id === 'c' })).length, 3, 'its breakdown can be off');
});

test('a second message in a session waits too, and only for so long', async () => {
  const s = build(); s.write('a', 1, [s.say(9, 'One'), s.step(8), s.say(1, 'Two')]);
  assert.deepEqual(brief(await s.rows()), [['Two', 'waiting', 0], ['One', 'done', 1]]);
  const old = build(); old.write('a', 20, [old.say(30, 'One'), old.step(29), old.say(20, 'Two')]);
  assert.deepEqual(brief(await old.rows()), [['One', 'done', 1]]);
  const local = build(); local.write('a', 1, [local.say(9, 'One'), local.step(8), local.say(1, '/clear')]);
  assert.deepEqual(brief(await local.rows()), [['One', 'done', 1]], 'Claude Code answers /clear itself');
});

test('a run that was stopped or went quiet isn’t called finished', async () => {
  const s = build();
  s.write('a', 5, [s.say(9, 'Stop this'), s.step(6, 'tool_use'), s.say(5, '[Request interrupted by user]')]);
  s.write('b', 60, [s.say(70, 'Left there'), s.step(60, 'tool_use')]);
  assert.deepEqual(brief(await s.rows()), [['Stop this', 'stopped', 1], ['Left there', 'quiet', 1]]);
});

test('a stopped run stays stopped after the next message, whichever id the line has', async () => {
  const s = build(), same = (l, id) => JSON.stringify({ ...JSON.parse(l), promptId: id });
  s.write('a', 1, [same(s.say(9, 'Stop this'), 'p1'), s.step(8, 'tool_use'), same(s.say(7, '[Request interrupted by user]'), 'p1'), same(s.say(3, 'Go on'), 'p2'), s.step(2)]);
  s.write('b', 1, [s.say(9, 'Stop that'), s.step(8.5, 'tool_use'), s.say(7, '[Request interrupted by user for tool use]'), s.say(3, 'Again'), s.step(1)]);
  s.write('c', 1, [same(s.say(6, 'Stopped just now'), 'p3'), s.step(5, 'tool_use'), same(s.say(4, '[Request interrupted by user]'), 'p3')]);
  s.write('d', 1, [same(s.say(2, 'Stopped at once'), 'p4'), same(s.say(1, '[Request interrupted by user]'), 'p4')]);
  assert.deepEqual(brief(await s.rows()), [['Again', 'done', 1], ['Go on', 'done', 1], ['Stopped just now', 'stopped', 1], ['Stop this', 'stopped', 1], ['Stop that', 'stopped', 1]]);
});

test('a run that was left stays that way when the session goes on, and a resumed old one shows at once', async () => {
  const s = build(); s.write('a', 0, [s.say(90, 'Left there'), s.step(80, 'tool_use'), s.say(1, 'Next')]);
  assert.deepEqual(brief(await s.rows()), [['Next', 'waiting', 0], ['Left there', 'quiet', 1]]);
  const quick = build(); quick.write('a', 0, [quick.say(9, 'One'), quick.step(3, 'tool_use'), quick.say(2, 'Also this'), quick.step(1, 'tool_use')]);
  assert.deepEqual(brief(await quick.rows()), [['Also this', 'working', 1], ['One', 'done', 1]], 'written while Claude was working');
  const old = build(), rows = []; for (let i = 25; i > 0; i--) rows.push(old.say(2000 + i * 2, `Run ${i}`), old.step(1999 + i * 2));
  old.write('a', 2000, rows); old.write('b', 0, [old.say(5000, 'Long ago'), old.step(4999), old.say(0, 'Back again')]);
  assert.deepEqual(brief(await old.rows())[0], ['Back again', 'waiting', 0]);
});

test('a copied session doesn’t count as going on', async () => {
  const s = build(), rows = [s.say(9, 'One'), s.step(8)]; s.write('a', 1, rows); await new Promise(r => setTimeout(r, 20)); s.write('b', 0, rows);
  assert.deepEqual(brief(await s.rows()), [['One', 'done', 1]]);
});

test('older runs than a day are few, unless one session is picked', async () => {
  const s = build(), rows = []; for (let i = 60; i > 0; i--) rows.push(s.say(2000 + i * 2, `Run ${i}`), s.step(1999 + i * 2));
  s.write('a', 2000, rows); assert.equal((await s.rows()).length, 20); assert.equal((await s.rows({ all: true })).length, 60);
});

const src = fs.readFileSync(path.join(__dirname, '../src/core/page/stack.js'), 'utf8');
const page = vm.runInNewContext(`${src.slice(src.indexOf('const pods'), src.indexOf('const sayState'))}; ({ onDone, reachOf, order })`);

test('a finished run opens by itself, unless that is off or something is being read', () => {
  const f = o => page.onDone({ now: 'b', on: true, reading: false, first: false, ...o });
  assert.equal(f({}), 'open'); assert.equal(f({ reading: true }), 'tell'); assert.equal(f({ on: false }), 'leave'); assert.equal(f({ on: false, first: true }), 'leave');
  assert.equal(f({ now: null }), 'same'); assert.equal(f({ first: true, reading: true }), 'open');
});

test('the slider’s marker counts what it takes in, and nothing moves while someone reads', () => {
  const rows = [{ state: 'waiting', end: 1 }, { state: 'done', end: 90 }, { state: 'done', end: 50 }];
  assert.equal(page.reachOf(rows, 60), 2); assert.equal(page.reachOf(rows, 10), 3); assert.equal(page.reachOf([], 10), 0);
  const o = still => [...page.order(['new', 'a', 'b', 'c'], ['a', 'c'], 2, k => k === 'c', still)];
  assert.deepEqual(o(false), ['new', 'a', 'c']); assert.deepEqual(o(true), ['a', 'c']);
});
