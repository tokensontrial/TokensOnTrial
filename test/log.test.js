'use strict';
// The Log tab: every run, newest first, and what Claude did in it.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { log } = require('../src/core/log');

function build() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-log-')), dir = path.join(base, '.claude'), t0 = Date.now() - 36e5, home = path.join(base, 'tot');
  const row = (root, s, more) => ({ cwd: path.join(base, root), timestamp: new Date(t0 + s * 1000).toISOString(), ...more });
  const user = (root, s, content) => row(root, s, { type: 'user', message: { role: 'user', content } });
  const step = (root, s, id, tools = []) => row(root, s, { type: 'assistant', message: { id, model: 'claude-opus-5-6', stop_reason: tools.length ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000, output_tokens: 10 }, content: tools.map(([name, input], i) => ({ type: 'tool_use', id: `${id}-${i}`, name, input })) } });
  const result = (root, s, id, error) => user(root, s, [{ type: 'tool_result', tool_use_id: id, content: 'x', is_error: !!error }]);
  const write = (root, name, rows) => { const f = path.join(dir, 'projects', root, name); fs.mkdirSync(path.join(base, root, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); };
  const f = n => ({ file_path: path.join(base, 'shop', n) });
  write('shop', 'a.jsonl', [user('shop', 0, 'Fix the cart'), step('shop', 1, 's1', [['Read', f('src/cart.js')], ['Read', f('src/cart.js')], ['Grep', { pattern: 'x' }]]), result('shop', 2, 's1-0'),
    step('shop', 3, 's2', [['Edit', f('src/cart.js')], ['Edit', f('src/broken.js')], ['Bash', { command: 'npm test', description: 'Run the tests' }], ['Agent', { description: 'Look for other uses', prompt: 'p' }], ['mcp__docs__search', { query: 'q' }]]), result('shop', 4, 's2-1', true), result('shop', 4, 's2-2', true), step('shop', 9, 's3'),
    user('shop', 100, 'Thanks'), step('shop', 101, 's4')]);
  write('shop', path.join('a', 'subagents', 'agent-1.jsonl'), [{ ...user('shop', 5, 'p'), isSidechain: true }, { ...step('shop', 6, 'h1', [['Write', f('notes.md')]]), isSidechain: true }]);
  write('blog', 'b.jsonl', [user('blog', 50, 'Write a post'), step('blog', 51, 'b1')]);
  return { base, core: new Core({ dir, historyDir: path.join(home, 'history') }), daily: new Daily(home) };
}
const names = v => v.list.map(x => x.name);

test('lists every run in every project, newest first, with what Claude and its helpers did', async () => {
  const s = build(); await s.core.load(); const d = log(s, 30);
  assert.deepEqual(d.list.map(r => [r.name, r.project]), [['Thanks', 'shop'], ['Write a post', 'blog'], ['Fix the cart', 'shop']]);
  const r = d.list[2], did = r.did; assert.equal(r.total, 4 * 1010); assert.equal(r.cost, null);
  assert.deepEqual(names(did.changed), ['src/cart.js', 'notes.md'], 'an edit that failed changed nothing'); assert.deepEqual(did.read.list, [{ name: 'src/cart.js', times: 2 }]);
  assert.deepEqual(did.ran, { count: 1, list: [{ name: 'Run the tests', failed: true }], failed: 1 }); assert.deepEqual(names(did.helpers), ['Look for other uses']); assert.equal(did.apps.count, 1); assert.equal(did.searches, 1);
  assert.equal(d.list[0].did.changed.count + d.list[0].did.ran.count, 0);
  assert.deepEqual([log(s, 1).list.length, log(s, 1).count], [1, 3]);
});

test('changes made with the plugin are in the list, and sessions that are switched off aren’t', async () => {
  const s = build(); await s.core.load(); fs.writeFileSync(path.join(s.base, 'shop', 'CLAUDE.md'), 'old');
  s.core.history.apply([{ path: path.join(s.base, 'shop', 'CLAUDE.md'), before: 'old', after: 'new', keys: null }], { tool: 'claude-code', project: path.join(s.base, 'shop'), tokens: 40, titles: ['A trim'] });
  const c = log(s, 30).list[0]; assert.deepEqual([c.kind, c.name, c.project, c.saves, c.undone], ['change', 'A trim', 'shop', 40, null]);
  const some = log({ ...s, off: id => id === 'a' }, 30); assert.deepEqual([some.hidden, some.list.filter(x => x.kind === 'run').length], [1, 1]);
});

test('the page serves it only with the key and a sensible count', async () => {
  const s = build(), server = page.create({ ...s, key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`, get = (w, key = 'k') => fetch(at + w, { headers: { 'X-Page-Key': key } });
  try {
    assert.equal((await (await get('/log?count=2')).json()).list.length, 2); assert.equal((await get('/log?count=2', 'x')).status, 403);
    for (const bad of ['0', '-1', 'x', '99999', '']) assert.equal((await get('/log?count=' + bad)).status, 400, bad);
    page.setBreakdown(s.daily, { on: false }); assert.equal((await (await get('/log?count=2')).json()).turnedOff, true);
  } finally { server.close(); server.closeAllConnections(); }
});
