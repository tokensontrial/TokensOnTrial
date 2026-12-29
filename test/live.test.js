'use strict';
// The Live tab: every session side by side, and documents and tickets told apart from code.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { live } = require('../src/core/live'), { overview } = require('../src/core/overview'), page = require('../src/core/page');
function setup() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-live-'))), dir = path.join(base, '.claude'), now = Date.now(); let n = 0;
  const log = (project, file, rows) => { const root = path.join(base, project), f = path.join(dir, 'projects', project, file + '.jsonl'); fs.mkdirSync(path.join(root, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, rows.map(([ago, r]) => JSON.stringify({ cwd: root, timestamp: new Date(now - ago * 6e4).toISOString(), uuid: 'u' + ++n, ...r })).join('\n') + '\n'); const old = new Date(now - Math.min(...rows.map(r => r[0])) * 6e4); fs.utimesSync(f, old, old); };
  const user = (ago, content) => [ago, { type: 'user', promptId: 'p' + n + ago, message: { role: 'user', content } }];
  const step = (ago, id, write, { stop = 'end_turn', use, read = 0, model = 'claude-opus-5-6' } = {}) => [ago, { type: 'assistant', message: { id, model, stop_reason: stop, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 10 }, content: use ? [{ type: 'tool_use', ...use }] : [{ type: 'text', text: 'ok' }] } }];
  const core = new Core({ dir, historyDir: path.join(base, 'tot', 'history') });
  return { log, user, step, core, now, daily: new Daily(path.join(base, 'tot')) };
}
const tool = (id, name, input) => ({ stop: 'tool_use', use: { id, name, input } }), result = (id, text) => [{ type: 'tool_result', tool_use_id: id, content: text }];

test('live: sessions of every project, the costliest first, with helpers counted in', async () => {
  const s = setup();
  s.log('gym', 'a', [s.user(5, 'Fix the player'), s.step(4, 'a1', 20000, tool('t1', 'Agent', { prompt: 'x' }))]);
  s.log('gym', 'a/subagents/agent-1', [s.user(4, 'x'), s.step(3, 'h1', 90000)]);
  s.log('shop', 'b', [s.user(6, 'Add a test'), s.step(5, 'b1', 30000)]);
  s.log('shop', 'old', [s.user(90, 'Long ago'), s.step(80, 'c1', 500000)]);
  await s.core.load(); const d = live(s.core.projects, { minutes: 10 }, s.now);
  assert.deepEqual(d.sessions.map(x => [x.id, x.project, x.tokens, x.helpers, x.working]), [['a', 'gym', 110020, 1, true], ['b', 'shop', 30010, 0, false]]);
  assert.equal(d.by, 'cost'); assert.ok(d.sessions[0].cost > d.sessions[1].cost); assert.equal(d.sessions[0].bars.reduce((x, y) => x + y, 0), 110020);
  assert.deepEqual(live(s.core.projects, { minutes: 10, off: x => x.id === 'a' }, s.now).sessions.map(x => x.id), ['b']); assert.equal(live(s.core.projects, { off: () => true }, s.now).hidden, 2);
});

test('live: a new message counts as working, one the person stopped doesn’t, and silence ends it', async () => {
  const s = setup(), done = [s.user(9, 'One'), s.step(8, 'x1', 100)];
  s.log('p', 'asked', [...done, s.user(1, 'Two')]);
  s.log('p', 'stopped', [s.user(9, 'One'), s.step(8, 'x2', 100, tool('t', 'Bash', { command: 'x' })), s.user(1, '[Request interrupted by user]')]);
  s.log('p', 'silent', [s.user(30, 'One'), s.step(25, 'x3', 100, tool('t', 'Bash', { command: 'x' }))]);
  await s.core.load(); const by = Object.fromEntries(live(s.core.projects, { minutes: 30 }, s.now).sessions.map(x => [x.id, [x.working, x.doing]]));
  assert.deepEqual(by, { asked: [true, 'Two'], stopped: [false, 'One'], silent: [false, 'One'] });
});

test('live: with a model that has no price, sessions are ranked by tokens', async () => {
  const s = setup(); s.log('p', 'new', [s.user(3, 'a'), s.step(2, 'n1', 9000, { model: 'something-else' })]); s.log('p', 'known', [s.user(3, 'b'), s.step(2, 'n2', 5000)]);
  await s.core.load(); const d = live(s.core.projects, {}, s.now); assert.equal(d.by, 'tokens'); assert.deepEqual(d.sessions.map(x => [x.id, x.cost === null]), [['new', true], ['known', false]]);
});

test('where it went: Markdown files and tickets are counted apart from code', async () => {
  const s = setup(), text = 'word '.repeat(4000), read = (i, f) => [s.step(20 - 2 * i, 'r' + i, 3000, tool('t' + i, ...(typeof f === 'string' ? ['Read', { file_path: f }] : f))), s.user(19 - 2 * i, result('t' + i, text))];
  s.log('p', 'm', [s.user(21, 'Go'), ...read(1, '/p/docs/spec.md'), ...read(2, '/p/docs/tickets.md'), ...read(3, '/p/src/tasks.js'), ...read(4, ['mcp__github__list_issues', {}]), ...read(5, ['Bash', { command: 'gh issue view 4' }]), s.step(1, 'end', 9000)]);
  await s.core.load(); const d = overview(s, s.core.projects[0]), by = Object.fromEntries(d.during.map(r => [r.key, r.by[0]]));
  assert.ok(by.docs > 0 && by.tickets > by.docs && by.code > 0); assert.ok(by.tickets > by.code, 'a code file named after tasks is still code');
});

test('one stream: it stays when it goes quiet, and its breakdown leaves the others out', async () => {
  const s = setup(); s.log('p', 'one', [s.user(50, 'x'), s.step(45, 'o1', 7000)]); s.log('p', 'two', [s.user(3, 'y'), s.step(2, 'o2', 900000)]);
  await s.core.load(); assert.deepEqual(live(s.core.projects, { want: 'one' }, s.now).sessions.map(x => [x.id, x.tokens]), [['two', 900010], ['one', 0]]);
  const all = overview(s, s.core.projects[0], { from: '2000-01-01' }), one = overview(s, s.core.projects[0], { from: '2000-01-01', only: 'one' });
  assert.equal(all.sessions.length, 2); assert.deepEqual(one.sessions.map(x => x.name), ['x']); assert.ok(one.logged < all.logged);
});

test('a helper counts in the project of its chat, even from another folder', async () => {
  const s = setup(); s.log('gym', 'a', [s.user(5, 'x'), s.step(4, 'a1', 1000)]); s.log('gym', 'a/subagents/agent-1', [s.user(4, 'y'), s.step(3, 'h1', 5000)]);
  const f = path.join(s.core.dir, 'projects/gym/a/subagents/agent-1.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll(/gym"/g, 'elsewhere"'));
  await s.core.load(); assert.deepEqual(s.core.projects.map(p => [p.name, p.sessions.length]), [['gym', 2]]);
  assert.equal(overview(s, s.core.projects[0]).sessions[0].tokens, 6020);
});

test('Live off: no save after a reply, and the page stands still until the button is pressed', async () => {
  const s = setup(), { main } = require('../src/core/cli'), opt = { dir: s.core.dir, historyDir: path.join(path.dirname(s.daily.file), 'history'), print: () => {} };
  s.log('gym', 'a', [s.user(5, 'x'), s.step(4, 'a1', 1000)]); s.daily.set({ live: false });
  await main(['record', 'after'], opt); assert.equal(s.daily.read().saved, 0);
  s.daily.set({ live: true }); await main(['record', 'after'], opt); assert.ok(s.daily.read().saved > 0); s.daily.set({ live: false });
  const server = page.create({ ...s, key: 'k' }), port = await page.listen(server, 0), ask = async (w, body) => (await fetch(`http://127.0.0.1:${port}${w}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify(body) })).json();
  try {
    assert.equal((await ask('/data')).sessions.length, 1); s.log('gym', 'b', [s.user(3, 'y'), s.step(2, 'b1', 1000)]);
    assert.equal((await ask('/data')).sessions.length, 1); const before = s.daily.read().saved; await ask('/update', {});
    const d = await ask('/data'); assert.equal(d.sessions.length, 2); assert.equal(d.live, false); assert.ok(d.saved >= before);
    await ask('/live/set', { on: true }); assert.equal((await ask('/data')).live, true);
  } finally { server.close(); server.closeAllConnections(); }
});

test('page: names each project once, and turns away other times', async () => {
  const s = setup(); s.log('gym', 'a', [s.user(5, 'x'), s.step(4, 'a1', 20)]); s.log('gym', 'b', [s.user(3, 'x'), s.step(2, 'b1', 20)]);
  await s.core.load(); assert.deepEqual(page.report(s, '').projects.map(p => [p.name, p.session]), [['gym', 'b']]);
  const server = page.create({ ...s, key: 'k' }), port = await page.listen(server, 0), ask = m => fetch(`http://127.0.0.1:${port}/live?minutes=${m}`, { headers: { 'X-Page-Key': 'k' } });
  try { const r = await ask(10); assert.equal(r.status, 200); assert.equal((await r.json()).sessions.length, 2); assert.equal((await ask(7)).status, 400); } finally { server.close(); server.closeAllConnections(); }
});
