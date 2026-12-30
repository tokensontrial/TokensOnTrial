'use strict';
// Numbers on the stats page that were checked against sessions whose right
// answers are known, because the test decides what every token was for.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Core } = require('../src/core/index'), { Daily, fromLogs, day } = require('../src/core/daily'), { overview } = require('../src/core/overview'), { runsOf, sessionsOf } = require('../src/core/runs'), { walk } = require('../src/core/walk'), page = require('../src/core/page'), habits = require('../src/core/habits'), { build } = require('./fixture');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'core', f), 'utf8');

const START = 20000, words = n => 'w'.repeat(n * 3.5);
// One session. Each entry is a line of the log, a second apart.
async function open(lines, { model = 'claude-sonnet-5-6' } = {}) {
  const f = build(), dir = path.join(f.claude, 'projects', 'recipe-box'), t0 = Date.now() - 6e4; for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n));
  const rows = lines.map((l, i) => ({ cwd: f.root, sessionId: 'one', uuid: 'u' + i, timestamp: new Date(t0 + i * 1000).toISOString(), ...l, ...(l.message && l.message.usage && { message: { model, ...l.message } }) }));
  fs.writeFileSync(path.join(dir, 'one.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
  const core = new Core({ dir: f.claude, historyDir: path.join(f.base, 'tot', 'history') }), daily = new Daily(path.join(f.base, 'tot')); await core.load();
  const p = core.projects.find(x => x.root === f.root); return { ...f, core, daily, p, s: p.sessions[0] };
}
let n = 0;
const say = (text, more) => ({ type: 'user', promptId: 'p' + ++n, message: { role: 'user', content: text }, ...more });
const reply = (read, write, out, content = [{ type: 'text', text: 'ok' }]) => ({ type: 'assistant', requestId: 'r' + ++n, message: { id: 'm' + n, role: 'assistant', stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn', content, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: out } } });
const use = (id, name, input) => [{ type: 'tool_use', id, name, input }], result = (id, content) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const pick = r => [r.startup, r.reread, r.newInput, r.output];

// 20,000 load, the message is 10,000, and the second question adds 100.
const LONG = [say(words(10000)), reply(0, START + 10000, 500), say(words(100)), reply(START + 10000, 600, 200)];
test('a long first message is new, then re-read, and never startup', async () => {
  const f0 = await open(LONG), { s } = f0, [a, b] = runsOf(s);
  assert.deepEqual(pick(a), [START, 0, 10000, 500]); assert.deepEqual(pick(b), [START, 10500, 100, 200]);
  const { core } = f0, w = walk({ projects: core.projects, wordsOf: core.adapter.wordsOf }, sessionsOf(core.projects)[0], s.runs[0].at); assert.equal(w.steps[0].newInput, 10000);
});
test('a long first message: the days and the cost split agree with the runs', async () => {
  const x = await open(LONG), d = fromLogs([x.s])[day(Date.now())], o = overview(x, x.p);
  assert.deepEqual(pick(d), [START * 2, 10500, 10100, 700]); assert.equal(d.opening, START + 10000, 'the measured size of the first step stays as it was');
  const sum = l => l.flatMap(r => r.by).reduce((a, b) => a + b, 0); assert.ok(Math.abs(sum(o.before) - d.startupCost) < 1e-3); assert.ok(Math.abs(sum(o.before) + sum(o.during) - d.cost) < 1e-3);
  const M = 1e-6; assert.ok(Math.abs(d.startupCost - START * 2 * M * (1.25 + 0.05)) < 1e-3, String(d.startupCost));
});
test('a short first message is within the error of the estimate, so startup stays as measured', async () => {
  const { s } = await open([say('hi there'), reply(0, START + 3, 10)]); assert.deepEqual(pick(runsOf(s)[0]), [START + 3, 0, 0, 10]);
});
test('text that Claude Code wraps around the first message still counts as startup', async () => {
  const { s } = await open([say(`<system-reminder>${words(5000)}</system-reminder>${words(1000)}`), reply(0, START + 6000, 10)]); assert.deepEqual(pick(runsOf(s)[0]), [START + 5000, 0, 1000, 10]);
});
test('a picture in the first message isn’t startup', async () => {
  const { s } = await open([say([{ type: 'text', text: 'look' }, { type: 'image', source: {} }]), reply(0, START + 1501, 10)]); assert.deepEqual(pick(runsOf(s)[0]), [START, 0, 1501, 10]);
});
test('what a typed command puts in the conversation isn’t startup', async () => {
  const { s } = await open([say('<command-name>/tidy</command-name>', { promptId: 'same' }), say([{ type: 'text', text: words(3000) }], { promptId: 'same', isMeta: true }), reply(0, START + 3001, 10)]); assert.equal(runsOf(s)[0].startup, START);
});
test('the summary of a shortened conversation is new, not re-read and not startup', async () => {
  const { s } = await open([...LONG, { type: 'system', subtype: 'compact_boundary' }, say(words(3000), { isCompactSummary: true }), say('go on'), reply(START, 3000, 50)]), r = runsOf(s).pop();
  assert.deepEqual(pick(r), [START, 0, 3000, 50]);
});

test('files and results are sized at the rate measured for them, and a helper’s report like prose', async () => {
  const text = 'w'.repeat(7000 * 2.3), x = await open([say('hi'), reply(0, START, 10, use('a', 'Read', { file_path: '/x/a.md' })), result('a', text), reply(START, 7010, 10)]), o = overview(x, x.p);
  assert.equal(o.files[0].tokens, 7000); assert.equal(o.results.list[0].tokens, 7000);
  const y = await open([say('hi'), reply(0, START, 10, use('b', 'Agent', { prompt: 'look' })), result('b', words(2000)), reply(START, 2010, 10)]); assert.equal(overview(y, y.p).results.list[0].tokens, 2000);
});

test('Last run says how much Claude Code counted beyond the log', async () => {
  const total = 30500 + 30800, state = { type: 'cost-state', sessionId: 'one', modelUsage: { m: { inputTokens: total + 5000 } }, totalCostUSD: 5 };
  const x = await open([...LONG]), file = x.s.file; fs.appendFileSync(file, '\n' + JSON.stringify(state)); await x.core.load();
  assert.equal(page.report(x, null).session.unknown, 5000);
  const y = await open(LONG); assert.equal(page.report(y, null).session.unknown, 0);
  assert.match(read('page/page.js'), /its logs don’t show what they were for/);
});

test('the note about repeated content doesn’t call the first send a repeat', () => {
  assert.doesNotMatch(read('page/more.js'), /are the same content sent again/);
});

test('a habit’s rule is announced at the size the file really grows by', async () => {
  const chat = i => [say('quick ' + i), reply(0, START, 50, use('g' + i, 'Grep', { pattern: 'x' })), result('g' + i, 'found'), reply(START, 60, 50)];
  const x = await open(chat(0), { model: 'claude-opus-5-6' }), dir = path.dirname(x.s.file); const text = fs.readFileSync(x.s.file, 'utf8');
  for (const k of [2, 3, 4]) fs.writeFileSync(path.join(dir, `c${k}.jsonl`), text.replace(/"id":"m/g, `"id":"m${k}-`).replace(/"id":"g0/g, `"id":"g${k}-`).replace(/tool_use_id":"g0/g, `tool_use_id":"g${k}-`));
  await x.core.load(); const c = habits.plan(x, x.core.projects.find(p => p.root === x.root), ['small-chats']), [f] = c.list;
  assert.equal(c.adds, Math.round((f.after.length - (f.before || '').length) / 3.5));
});

test('a run that starts with pasted text is named by the words, not by the marks around them', async () => {
  const { s } = await open([say('<pasted_content id="a8c4">\nHere is the plan.\n</pasted_content id="a8c4">\nRead it.'), reply(0, START, 10)]);
  assert.equal(runsOf(s)[0].text, 'Here is the plan. Read it.');
});
