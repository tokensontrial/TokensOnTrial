'use strict';
// The Step by step tab: one run as the log tells it, from the person's words on.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { runsOf, sessionsOf, helpersOf } = require('../src/core/runs'), { hide } = require('../src/core/walk'), online = require('../src/core/online');

function build(first, more = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-walk-')), cwd = path.join(base, 'shop'), dir = path.join(base, '.claude'), f = path.join(dir, 'projects', 'shop', 'one.jsonl'), t0 = Date.now() - 6e5; let had = 0, k = 0, at = t0; const rows = [];
  const row = m => rows.push({ cwd, timestamp: new Date(at += 5000).toISOString(), ...m, ...more });
  const step = (fresh, out, content) => { k++; const usage = { input_tokens: 2, cache_read_input_tokens: had, cache_creation_input_tokens: fresh, output_tokens: out }; had += fresh; for (const c of content) row({ type: 'assistant', message: { id: 'm' + k, model: 'claude-opus-5-6', stop_reason: content.some(x => x.type === 'tool_use') ? 'tool_use' : 'end_turn', usage, content: [c] } }); };
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input }), text = t => ({ type: 'text', text: t }), result = (id, content, is_error) => row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
  row({ type: 'user', message: { role: 'user', content: first } });
  step(20000, 50, [text('Let me look.'), use('a', 'Read', { file_path: path.join(cwd, 'src', 'list.js') })]); result('a', 'one\ntwo\nthree');
  step(700, 90, [use('b', 'Edit', { file_path: path.join(cwd, 'src', 'list.js'), old_string: 'one', new_string: 'one\nand a half' })]); result('b', 'Saved.');
  step(100, 40, [use('c', 'Bash', { command: 'API_KEY=abcdef123456 npm test', description: 'Run the tests' })]); result('c', 'Two tests failed\nmore', true);
  step(300, 200, [text('One test is out of date.')]);
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  return { base, f, rows, core: new Core({ dir, historyDir: path.join(base, 'tot', 'history') }), daily: new Daily(path.join(base, 'tot')) };
}
async function served(s, go) {
  const server = page.create({ ...s, key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`;
  try { return await go(async q => { const r = await fetch(at + q, { headers: { 'X-Page-Key': 'k' } }); return { status: r.status, body: await r.json() }; }); } finally { server.close(); server.closeAllConnections(); }
}

test('each step says what was done, why, what came back, and where the log says so', async () => {
  const long = 'Make the list shorter. ' + 'Please keep the order. '.repeat(12), s = build(long); await s.core.load();
  const pick = sessionsOf(s.core.projects)[0], run = runsOf(pick.session)[0];
  await served(s, async ask => {
    const w = (await ask(`/walk?session=one&at=${run.at}`)).body, [a, b, c, d] = w.steps;
    assert.equal(w.asked, long.trim(), 'all of the message, not its first words'); assert.equal(w.askedLine, 1); assert.equal(w.byProject, false); assert.equal(w.steps.length, 4);
    assert.equal(w.steps.reduce((n, x) => n + x.total, 0), run.total); assert.equal(w.total, run.total);
    for (const x of w.steps) { assert.equal(x.raw.reduce((n, v) => n + v), x.total); assert.equal(x.startup + x.reread + x.newInput + x.output, x.total); }
    assert.deepEqual([a.title, a.did, a.said, a.back], ['Read list.js', 'Claude read src/list.js.', 'Let me look.', 'It worked and sent back 3 lines.']); assert.deepEqual(a.lines, [2, 3]); assert.equal(a.log[0].line, 4); assert.equal(a.guess, false);
    assert.equal(b.did, 'Claude changed src/list.js. It replaced 1 line with 2 lines.'); assert.equal(b.why, 'Step 1 was done. Its result had to go back to Claude before it could go on.'); assert.equal(b.guess, true); assert.equal(b.back, 'It answered: Saved.');
    assert.equal(c.title, 'Run the tests'); assert.equal(c.bad, true); assert.equal(c.back, 'It ended with an error: Two tests failed'); assert.equal(c.log[0].text, 'API_KEY=[hidden] npm test');
    assert.equal(d.title, 'Answered you'); assert.match(d.why, /^Step 3 ended with an error/); assert.equal(d.log.length, 0);
    for (const x of w.steps) for (const l of [...x.lines, ...x.log.map(y => y.line).filter(Boolean)]) assert.ok(s.rows[l - 1].message, 'every line number is in the log');
    assert.ok(!JSON.stringify(w).includes(s.base), 'no folder is named');
    assert.equal((await ask('/walk?session=one&at=5')).status, 409); page.setBreakdown(s.daily, { session: 'one', on: false }); assert.equal((await ask(`/walk?session=one&at=${run.at}`)).status, 400);
  });
});

test('a run that a project started shows what the person wrote in the app', async () => {
  const s = build('<wake reason="mention"><project id="p"><message trigger="true" from="human" author="Dana">can you make the list shorter</message></project></wake>', { projectsSession: true }); await s.core.load();
  await served(s, async ask => { const w = (await ask(`/walk?session=one&at=${runsOf(sessionsOf(s.core.projects)[0].session)[0].at}`)).body; assert.equal(w.asked, 'can you make the list shorter'); assert.equal(w.byProject, true); });
});

test('a helper agent is one row, so the steps still make up the run', async () => {
  const s = build('Look into it'), dir = path.join(path.dirname(s.f), 'one', 'subagents'), t = Date.parse(s.rows[3].timestamp); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'agent-1.jsonl'), [{ type: 'user', message: { role: 'user', content: 'Help' } }, { type: 'assistant', message: { id: 'h1', model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 4000, output_tokens: 60 }, content: [{ type: 'text', text: 'ok' }] } }].map((m, i) => JSON.stringify({ cwd: s.rows[0].cwd, isSidechain: true, timestamp: new Date(t + i * 1000).toISOString(), ...m })).join('\n') + '\n');
  await s.core.load(); const pick = sessionsOf(s.core.projects)[0], run = runsOf(pick.session, helpersOf(s.core.projects, 'one'))[0];
  await served(s, async ask => { const w = (await ask(`/walk?session=one&at=${run.at}`)).body, h = w.steps.find(x => x.helper); assert.equal(w.steps.length, 5); assert.equal(h.total, 4060); assert.equal(h.file, 'agent-1.jsonl'); assert.equal(w.steps.reduce((n, x) => n + x.total, 0), run.total); });
});

test('keys and passwords are hidden, and ordinary words aren’t', () => {
  for (const t of ['password=hunter2hunter', '{"token": "abc123def456"}', 'Authorization: Bearer abcdefgh1234', 'ghp_abcdefghijklmnopqrstuvwx', '-----BEGIN KEY-----\nabc\n-----END KEY-----']) assert.match(hide(t), /\[hidden\]/, t);
  assert.equal(hide('Used 12,000 tokens in src/token-list.js'), 'Used 12,000 tokens in src/token-list.js');
});

test('online messages keep the person’s words and what each reply used', () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-walk-')), at = m => new Date(Date.now() - m * 6e4).toISOString(), msg = (id, item, m, tokens, more) => ({ id, item, at: at(m), text: 'Fix the ' + id, tokens, steps: 3, ...more }), plan = (messages, m = 1) => ({ project: 'Garden', lookedUp: at(m), items: [{ id: 'chat-1', kind: 'chat', name: 'c', tokens: 900 }, { id: 'task-1', kind: 'task', name: 'Plant beans', tokens: 500 }], messages });
  online.add(h, plan([msg('gate', 'chat-1', 30, 400), msg('fence', 'task-1', 20, 100)], 9)); const p = online.add(h, plan([msg('fence', 'task-1', 20, 150)]));
  assert.deepEqual(p.messages.map(m => [m.text, m.tokens, m.where, m.task]), [['Fix the fence', 150, 'Plant beans', 'task-1'], ['Fix the gate', 400, 'Project chat', null]]);
  for (const bad of [{ item: 'other' }, { text: ' ' }, { tokens: -1 }, { steps: 1.5 }, { at: 'soon' }]) assert.throws(() => online.add(h, plan([msg('gate', 'chat-1', 5, 1, bad)]))); assert.equal(online.show(h)[0].messages.length, 2);
});
