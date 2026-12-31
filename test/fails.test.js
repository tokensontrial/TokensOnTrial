'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { overview } = require('../src/core/overview'), cli = require('../src/core/cli'), page = require('../src/core/page'), { weigh } = require('../src/core/prices');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 + Math.abs(b) / 1000, `${a} is not ${b}`), M = 4 / 1e6;
const BUSY = 'Agent terminated early due to an API error: API Error: 529 Overloaded (error type overloaded_error, HTTP 529)';

// Writes logs the way Claude Code 2.1.357 does. The shapes were copied from
// real ones, made against a stand-in that refused or cut off its replies.
async function build(make, copies = ['one']) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-fail-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  let t = Date.now() - 36e5, n = 0; const logs = { main: [] }, metas = {}, put = (f, x) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, x); };
  const add = (w, o) => { (logs[w] = logs[w] || []).push({ cwd: root, uuid: 'u' + ++n, timestamp: new Date(t += 1000).toISOString(), ...(w !== 'main' && { agentId: w }), ...o }); };
  const reply = (w, content, [read, write, out], model = 'claude-opus-5-6') => add(w, { type: 'assistant', message: { id: 'm' + ++n, model, stop_reason: 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write }, output_tokens: out }, content } });
  const result = (id, content, extra, more) => add('main', { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] }, ...more });
  make({ say: text => add('main', { type: 'user', promptId: 'p' + ++n, message: { role: 'user', content: text } }), step: (use, w = 'main', model) => reply(w, [{ type: 'text', text: 'ok' }], use, model),
    send: (id, what, use = [20000, 500, 100], prompt = 'look at ' + what) => reply('main', [{ type: 'tool_use', id, name: 'Agent', input: { description: what, prompt, subagent_type: 'general-purpose' } }], use),
    helper: (id, agent, uses, model) => { metas[agent] = id; add(agent, { type: 'user', message: { role: 'user', content: 'look' } }); for (const u of uses) reply(agent, [{ type: 'text', text: 'x' }], u, model); },
    fail: (id, why = BUSY) => result(id, why, { is_error: true }, { toolUseResult: 'Error: ' + why }), done: (id, agent) => result(id, [{ type: 'text', text: 'report' }], {}, { toolUseResult: { status: 'completed', agentId: agent } }),
    launched: (id, agent) => result(id, [{ type: 'text', text: 'Async agent launched' }], {}, { toolUseResult: { status: 'async_launched', agentId: agent } }),
    notice: (id, agent, status, why = '') => add('main', { type: 'user', promptId: 'p' + ++n, message: { role: 'user', content: `<task-notification>\n<task-id>${agent}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>Agent "x" ${status}: ${why}</summary>\n</task-notification>` } }),
    retry: (error, wait = 500) => add('main', { type: 'system', subtype: 'api_error', level: 'error', error, retryInMs: wait, retryAttempt: 1, maxRetries: 10, source: error.status ? 'request_retry' : 'connection_retry' }),
    gaveUp: text => add('main', { type: 'assistant', isApiErrorMessage: true, message: { id: 'e' + ++n, model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: 'text', text }] } }) });
  const rows = l => l.map(r => JSON.stringify(r)).join('\n') + '\n';
  for (const c of copies) { put(path.join(dir, 'projects', 'shop', c + '.jsonl'), rows(logs.main));
    if (c === copies[0]) for (const [a, id] of Object.entries(metas)) { const f = path.join(dir, 'projects', 'shop', c, 'subagents', `agent-${a}`); put(f + '.jsonl', rows(logs[a])); put(f + '.meta.json', JSON.stringify({ agentType: 'general-purpose', toolUseId: id })); } }
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  return { root, dir, home, core, daily, fails: overview({ core, daily }, core.projects[0], {}).fails };
}
const words = [{ input: 1000, read: 100000, write5m: 0, write1h: 2000, output: 500, model: 'claude-opus-5-6' }];

test('weighted tokens: each kind counts by its price next to one new token', () => {
  const w = weigh(words);
  assert.equal(w.tokens, 103500); assert.deepEqual(Object.fromEntries(Object.entries(w.kinds).map(([k, v]) => [k, [v.tokens, Math.round(v.weighted)]])), { again: [100000, 5000], saved: [2000, 4000], fresh: [1000, 1000], written: [500, 2500] });
  near(w.weighted, 12500); near(w.cost, 12500 * M);
  assert.equal(weigh([{ ...words[0], fast: true }]).weighted, 25000, 'fast mode costs twice as much, so it counts twice');
  const odd = weigh([{ ...words[0], model: 'some-other-model' }]); assert.equal(odd.weighted, null); assert.equal(odd.cost, null); assert.equal(odd.tokens, 103500);
});

test('failed helpers: a helper that stopped with an error counts all it used, and one that finished doesn’t', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); s.send('t1', 'the tests', [0, 20000, 100]); s.helper('t1', 'aa1', [[0, 10000, 100], [10000, 1000, 100]]); s.fail('t1'); s.send('t2', 'the docs'); s.helper('t2', 'aa2', [[0, 10000, 100]]); s.done('t2', 'aa2'); s.step([20500, 100, 50]); });
  assert.equal(h.sent, 2); assert.equal(h.count, 1); const [x] = h.list; assert.equal(x.name, 'the tests'); assert.equal(x.chat, 'a'); assert.match(x.why, /busy/i); assert.equal(x.again, null);
  assert.equal(x.tokens, 21200); near(x.weighted, 10000 * 0.05 + 11000 * 2 + 200 * 5); near(x.cost, x.weighted * M); near(h.cost, x.cost); near(h.weighted, x.weighted); assert.equal(h.kinds.again.tokens, 10000); assert.equal(h.kinds.saved.weighted, 22000);
});

test('failed helpers: one that ran in the background is told apart as failed, stopped or finished', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); for (const [i, st] of [['1', 'failed'], ['2', 'killed'], ['3', 'completed']]) { s.send('t' + i, 'job ' + i); s.launched('t' + i, 'bb' + i); s.helper('t' + i, 'bb' + i, [[0, 5000, 10]]); s.notice('t' + i, 'bb' + i, st, st === 'failed' ? 'API Error: Connection error.' : ''); } s.step([1000, 10, 10]); });
  assert.deepEqual(h.list.map(x => [x.name, x.stopped]).sort(), [['job 1', false], ['job 2', true]]); assert.match(h.list.find(x => x.name === 'job 1').why, /connection/i);
});

test('failed helpers: tells when the same job was sent again, and what the new try cost', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); s.send('t1', 'the tests'); s.helper('t1', 'cc1', [[0, 10000, 100]]); s.fail('t1'); s.send('t2', 'other'); s.helper('t2', 'cc2', [[0, 7000, 0]]); s.done('t2', 'cc2'); s.send('t3', 'the tests'); s.helper('t3', 'cc3', [[0, 8000, 0]]); s.done('t3', 'cc3'); s.step([1000, 10, 10]); });
  assert.equal(h.count, 1); assert.equal(h.list[0].again.times, 1); assert.equal(h.list[0].again.worked, true); near(h.list[0].again.cost, 8000 * 2 * M); assert.equal(h.list[0].again.tokens, 8000); near(h.cost, (10000 * 2 + 500) * M); assert.equal(h.again, 1);
});

test('failed helpers: one that went on afterwards lost nothing', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); s.send('t1', 'the tests'); s.helper('t1', 'dd1', [[0, 10000, 100]]); s.fail('t1'); s.step([10000, 100, 10], 'dd1'); s.notice('t1', 'dd1', 'completed'); s.step([1000, 10, 10]); });
  assert.equal(h.count, 0); assert.equal(h.resumed, 1); assert.equal(h.cost, 0);
});

test('failed helpers: one that never started costs nothing, and one the person declined isn’t a failure', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); s.send('t1', 'x'); s.fail('t1', 'Agent type \'nope\' not found. Available agents: Explore'); s.send('t2', 'y'); s.fail('t2', 'The user doesn\'t want to proceed with this tool use. The tool use was rejected.'); s.step([1000, 10, 10]); });
  assert.equal(h.count, 1); assert.equal(h.list[0].tokens, 0); assert.equal(h.list[0].cost, 0); assert.match(h.list[0].why, /kind of helper/i); assert.equal(h.sent, 1);
});

test('failed helpers: one the person interrupted midway was stopped', async () => {
  const { fails: { helpers: h } } = await build(s => { s.say('a'); s.send('t1', 'x'); s.helper('t1', 'ee1', [[0, 1000, 0]]); s.fail('t1', 'The user doesn\'t want to proceed with this tool use. The tool use was rejected.'); s.step([1000, 10, 10]); });
  assert.equal(h.count, 1); assert.equal(h.list[0].stopped, true); near(h.cost, 2000 * M);
});

test('silent retries: refused ones cost nothing, and a cut off reply may have cost its input again', async () => {
  const { fails: { retries: r, helpers } } = await build(s => { s.say('a'); s.retry({ status: 529, message: '529' }, 600); s.retry({ status: 529, message: '529' }, 1000); s.step([0, 20000, 100]); s.retry({ message: 'Connection error.' }, 400); s.step([20000, 1000, 100]); s.gaveUp('API Error: 500'); });
  assert.equal(r.times, 3); assert.equal(r.refused, 2); assert.equal(r.dropped, 1); assert.equal(r.waited, 2000); assert.equal(r.gaveUp, 1); near(r.upTo.weighted, 20000 * 0.05 + 1000 * 2); near(r.upTo.cost, 3000 * M); assert.equal(helpers.count, 0);
});

test('failures: a forked session doesn’t count them twice, and days outside the range are left out', async () => {
  const x = await build(s => { s.say('a'); s.send('t1', 'x'); s.helper('t1', 'ff1', [[0, 1000, 0]]); s.fail('t1'); s.retry({ status: 529 }); s.step([1000, 10, 10]); }, ['one', 'two']);
  assert.equal(x.fails.helpers.count, 1); assert.equal(x.fails.retries.times, 1);
  assert.equal(overview(x, x.core.projects[0], { from: '2020-01-01', to: '2020-01-05' }).fails.helpers.count, 0);
});

test('failures: the last run says so, the command lists them, and nothing of it goes to the person’s own site', async () => {
  const x = await build(s => { s.say('first'); s.step([0, 1000, 10]); s.say('second'); s.send('t1', 'x'); s.helper('t1', 'gg1', [[0, 1000, 0]]); s.fail('t1'); s.retry({ status: 529 }); s.step([1000, 10, 10]); }), runs = page.report(x).session.runs;
  assert.deepEqual(runs[0].failed, { helpers: 1, tokens: 1000, weighted: 2000, retries: 1 }); assert.equal(runs[1].failed, null);
  let said = ''; await cli.main(['failures', '--project', x.root], { dir: x.dir, historyDir: path.join(x.home, 'history'), print: t => { said += t; } }).catch(e => { said = String(e); });
  assert.match(said, /"weightedTokens": 2000/); assert.match(said, /"name": "x"/);
  assert.ok(!JSON.stringify(require('../src/core/share').numbers(x.core, x.daily)).includes('failed'));
});
