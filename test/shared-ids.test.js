'use strict';
// Some proxies between Claude Code and Claude give every reply the same message id.
// Those replies all count, and real copies still count once.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { readSessions } = require('../src/core/adapters/claude-code');
const T = Date.parse('2026-12-20T12:00:00Z'), side = { isSidechain: true }, HELPER = 'a/subagents/agent-1';
let n = 0;
const row = (id, input, output, sec, request, more = {}, stop = 'end_turn') => ({ type: 'assistant', cwd: '/x', uuid: 'l' + n++, ...(request ? { requestId: request } : {}), timestamp: new Date(T + sec * 1000).toISOString(), ...more, message: { id, model: 'claude-opus-5-6', stop_reason: stop, content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: input, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: output } } });
const user = sec => ({ type: 'user', cwd: '/x', uuid: 'u' + n++, timestamp: new Date(T + sec * 1000).toISOString(), message: { role: 'user', content: 'go on' } });
async function read(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-ids-'));
  for (const [name, rows] of files) { const f = path.join(dir, 'projects', 'p', name + '.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); await new Promise(r => setTimeout(r, 60)); }
  const { sessions } = await readSessions(dir), all = sessions.flatMap(s => s.steps);
  return { of: k => (sessions.find(s => path.basename(s.file, '.jsonl') === k) || { steps: [] }).steps, count: all.length, total: all.reduce((t, s) => t + s.input + s.output, 0) };
}
const REQUESTS = { 'no request id': () => undefined, 'its own request id': i => 'r' + i, 'one request id for all': () => 'r' };
// Three replies of 1,100, 2,100 and 3,100 tokens.
const three = (req, stop) => [user(0), row('x', 1000, 100, 1, req(1), {}, stop), user(2), row('x', 2000, 100, 3, req(2), {}, stop), user(4), row('x', 3000, 100, 5, req(3), {}, stop)];

for (const [name, req] of Object.entries(REQUESTS)) for (const stop of ['end_turn', null])
  test(`shared ids: every reply counts, with ${name}${stop ? '' : ' and no stop reason'}`, async () => {
    const x = await read([['a', three(req, stop)]]); assert.equal(x.total, 6300); assert.equal(x.count, 3);
    assert.deepEqual(x.of('a').map(s => s.before), [0, 1100, 2100]); assert.equal(new Set(x.of('a').map(s => s.id)).size, 3);
  });
test('shared ids: the lines of one reply still count once', async () => {
  for (const req of Object.values(REQUESTS)) { const x = await read([['a', [user(0), row('x', 1000, 100, 1, req(1)), user(2), row('x', 1000, 100, 3, req(1)), row('x', 1000, 120, 4, req(1)), user(5), row('x', 2000, 100, 6, req(2))]]]); assert.equal(x.total, 1120 + 2100); }
});
test('shared ids: a reply whose incoming count arrives late is one reply', async () => {
  const x = await read([['a', [user(0), row('m1', 0, 1, 1, undefined, {}, null), row('m1', 1000, 100, 2), user(3), row('m2', 900, 1, 4, undefined, {}, null), row('m2', 1000, 100, 5)]]]); assert.equal(x.total, 2200); assert.equal(x.count, 2);
});
test('shared ids: a resumed session that repeats earlier replies adds only its own', async () => {
  for (const req of Object.values(REQUESTS)) { const old = three(req, 'end_turn'), x = await read([['a', old], ['b', [...old, user(6), row('x', 4000, 100, 7, req(4))]]]); assert.equal(x.total, 6300 + 4100); assert.equal(x.of('b').length, 1); }
});
test('shared ids: helpers count too, and a begun copy in the main log does not', async () => {
  for (const req of Object.values(REQUESTS)) {
    const main = ['a', [user(0), row('x', 1000, 100, 1, req(1)), row('x', 500, 1, 2, req(2), {}, null), user(9), row('x', 3000, 100, 10, req(3))]], helper = [HELPER, [user(1), row('x', 500, 800, 5, req(2), side), user(6), row('x', 700, 50, 7, req(4), side)]];
    for (const files of [[main, helper], [helper, main]]) { const x = await read(files); assert.equal(x.total, 1100 + 3100 + 1300 + 750); assert.equal(x.of('agent-1').length, 2); }
  }
});
test('shared ids: replies in different logs count even when each log holds one', async () => {
  for (const req of [REQUESTS['no request id'], REQUESTS['its own request id']]) { const x = await read([['a', [user(0), row('x', 1000, 100, 1, req(1))]], ['b', [user(5), row('x', 2000, 100, 6, req(2))]]]); assert.equal(x.total, 3200); }
});
test('shared ids: a side question that writes the conversation again counts once', async () => {
  const again = [row('m1', 1000, 100, 1, 'new1', side), row('m2', 2000, 100, 3, 'new2', side), row('m3', 2500, 10, 8, 'new3', side)];
  const x = await read([['a', [user(0), row('m1', 1000, 100, 1, 'r1'), user(2), row('m2', 2000, 100, 3, 'r2')]], [HELPER, again]]); assert.equal(x.total, 1100 + 2100 + 2510);
  const y = await read([['a', three(REQUESTS['its own request id'], 'end_turn')], [HELPER, three(i => 'new' + i, 'end_turn').map(r => ({ ...r, ...side }))]]); assert.equal(y.total, 6300);
  // Older versions wrote it in the same log.
  const z = await read([['a', [user(0), row('m1', 1000, 100, 1, 'r1'), user(2), row('m1', 1000, 100, 1, 'new1', side)]]]); assert.equal(z.total, 1100);
});
