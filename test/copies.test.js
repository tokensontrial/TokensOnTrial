'use strict';
// A helper's reply that Claude Code logged twice: begun in the main log, whole in the helper's own.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { readSessions } = require('../src/core/adapters/claude-code');
const T = Date.parse('2026-12-20T12:00:00Z');
const row = (id, output, sec, more = {}, usage = {}) => ({ type: 'assistant', cwd: '/x', requestId: 'r-' + id, timestamp: new Date(T + sec * 1000).toISOString(), ...more, message: { id, model: 'claude-opus-5-6', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0, output_tokens: output, ...usage } } });
const user = (text, sec) => ({ type: 'user', cwd: '/x', uuid: 'u' + sec, timestamp: new Date(T + sec * 1000).toISOString(), message: { role: 'user', content: text } });
// Files are read oldest first, so each one is made clearly later than the one before.
async function read(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-copies-'));
  for (const [name, rows] of files) { const f = path.join(dir, 'projects', 'p', name + '.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); await new Promise(r => setTimeout(r, 60)); }
  const { sessions } = await readSessions(dir), of = n => (sessions.find(s => path.basename(s.file, '.jsonl') === n) || { steps: [] }).steps;
  return { of, outputs: n => of(n).map(s => s.output), all: sessions.flatMap(s => s.steps).reduce((n, s) => n + s.output, 0) };
}
const HELPER = 'a/subagents/agent-1', side = { isSidechain: true };

test('copies: the whole reply counts once, with the helper, whichever log came first', async () => {
  const main = ['a', [row('m1', 50, 0), row('h1', 1, 1), row('m2', 60, 9)]], helper = [HELPER, [row('h1', 800, 5, side)]];
  for (const files of [[main, helper], [helper, main]]) { const x = await read(files); assert.deepEqual(x.outputs('a'), [50, 60]); assert.deepEqual(x.outputs('agent-1'), [800]); assert.equal(x.all, 910); }
});
test('copies: the step after it follows on from the main conversation, and keeps what came in', async () => {
  const x = await read([['a', [row('m1', 50, 0), user([{ type: 'tool_result', tool_use_id: 't1', content: 'what a tool sent back '.repeat(20) }], 1), row('h1', 1, 2), row('m2', 60, 9)]], [HELPER, [row('h1', 800, 5, side)]]]), [m1, m2] = x.of('a');
  assert.equal(m2.before, 100 + 2000 + 50); assert.equal(m2.prior.model, m1.model); assert.equal(m2.got.length, 1);
});
test('copies: a resumed session that repeats the begun copy doesn’t bring it back', async () => {
  const x = await read([['a', [row('m1', 50, 0), row('h1', 1, 1)]], [HELPER, [row('h1', 800, 5, side)]], ['b', [row('m1', 50, 0), row('h1', 1, 1), row('m3', 70, 20)]]]);
  assert.equal(x.all, 50 + 800 + 70); assert.deepEqual(x.outputs('b'), [70]);
});
test('copies: another request, other counts going in, or an earlier time is not the same reply', async () => {
  for (const other of [row('h1', 800, 5, { ...side, requestId: 'r-other' }), row('h1', 800, 5, side, { input_tokens: 101 }), row('h1', 800, 0, side)]) { const x = await read([['a', [row('h1', 20, 1)]], [HELPER, [other]]]); assert.deepEqual(x.outputs('a'), [20]); assert.equal(x.all, 20); }
});
test('copies: a begun copy with no whole one still counts, and equal copies count once', async () => {
  assert.equal((await read([['a', [row('h1', 1, 1)]], [HELPER, [row('h2', 9, 5, side)]]])).all, 10);
  const x = await read([['a', [row('h1', 30, 1)]], [HELPER, [row('h1', 30, 1, side)]]]); assert.equal(x.all, 30); assert.deepEqual(x.outputs('a'), [30]);
});
