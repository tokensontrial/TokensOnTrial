'use strict';
// The button that counts the current session and shows the total with it in.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { overview } = require('../src/core/overview');

function build() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-now-')), dir = path.join(base, '.claude'), t0 = Date.now() - 6e5;
  const row = (root, s, more) => ({ cwd: path.join(base, root), timestamp: new Date(t0 + s * 1000).toISOString(), ...more });
  const user = (root, s, text) => row(root, s, { type: 'user', message: { role: 'user', content: text } });
  const step = (root, s, id, read, write, output, stop = 'end_turn') => row(root, s, { type: 'assistant', message: { id, model: 'claude-opus-5-6', stop_reason: stop, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output }, content: [{ type: 'text', text: 'ok' }] } });
  const write = (root, name, rows, more = '') => { const f = path.join(dir, 'projects', root, name); fs.mkdirSync(path.join(base, root, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n' + more); };
  const home = path.join(base, 'tot');
  return { base, core: new Core({ dir, historyDir: path.join(home, 'history') }), daily: new Daily(home), user, step, write };
}
const old = s => s.write('shop', 'old.jsonl', [s.user('shop', 0, 'Old work'), s.step('shop', 1, 'o1', 0, 5000, 100)]);

test('counts the whole current session, helpers too, and adds it to the project’s total once', async () => {
  const s = build(); old(s);
  s.write('shop', 'new.jsonl', [s.user('shop', 10, 'New work'), s.step('shop', 11, 'n1', 0, 20000, 300), s.user('shop', 20, 'More'), s.step('shop', 21, 'n2', 20000, 1000, 200, 'tool_use')]);
  s.write('shop', path.join('new', 'subagents', 'agent-1.jsonl'), [{ ...s.user('shop', 22, 'Look'), isSidechain: true }, { ...s.step('shop', 23, 'h1', 0, 900, 100), isSidechain: true }]);
  s.write('other', 'x.jsonl', [s.user('other', 0, 'Elsewhere'), s.step('other', 1, 'e1', 0, 7000, 1)]);
  await s.core.load(); const d = page.report(s, '').session, c = d.sum;
  assert.equal(d.id, 'new'); assert.equal(c.runs, 2); assert.equal(c.session, 20300 + 21200 + 1000);
  assert.equal(d.runs.reduce((n, r) => n + r.total, 0), c.session, 'the runs on the page add up to the session');
  assert.equal(c.others, 5100 + 7001, 'with nothing picked, the other projects count too'); assert.equal(c.everywhere, true);
  const id = page.report(s, '').projects.find(p => p.name === 'shop').id, mine = page.report(s, '', id).session.sum; assert.equal(mine.others, 5100); assert.equal(mine.all, 5100 + c.session); assert.equal(mine.everywhere, false);
  assert.equal(overview(s, s.core.projects.find(p => p.name === 'shop')).now.tokens, mine.all, 'the Over time tab says the same');
  // Saving the day and asking again must not add it a second time.
  s.daily.save(s.core.projects); await s.core.load(); assert.equal(page.report(s, '').session.sum.all, c.all);
});

test('a session that only opened the stats page isn’t taken for the current one', async () => {
  const s = build(); old(s); s.write('shop', 'own.jsonl', [s.user('shop', 50, '<command-name>/tokens-on-trial:stats-page</command-name>'), s.step('shop', 51, 'p1', 0, 9000, 10)]);
  await s.core.load(); const c = page.report(s, '').session; assert.equal(c.id, 'old'); assert.equal(c.sum.others, 9010);
});

test('the button reads the logs again at once, and says so when there is nothing to count', async () => {
  const s = build(), server = page.create({ ...s, key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`;
  const ask = async (w, body) => { const r = await fetch(at + w, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
  try {
    assert.equal((await ask('/data'))[1].build, page.codeNow(), 'an open tab can tell that the page was updated');
    const [code, none] = await ask('/now', {}); assert.equal(code, 409); assert.match(none.error, /no session to count yet/);
    old(s);
    // A slow read normally holds off the next one. This makes every read slow.
    const load = s.core.load.bind(s.core); let reads = 0; s.core.load = async () => { reads++; await new Promise(r => setTimeout(r, 150)); return load(); };
    assert.equal((await ask('/now', {}))[1].session, 5100);
    s.write('shop', 'old.jsonl', [s.step('shop', 5, 'o2', 5100, 100, 50)]);
    const before = reads; await ask('/data'); assert.equal(reads, before, 'the page itself waits');
    assert.equal((await ask('/now', {}))[1].session, 5100 + 5250);
    // A read already under way may have missed the newest step, so it isn't reused.
    s.write('shop', 'old.jsonl', [s.step('shop', 6, 'o3', 5250, 100, 50)]);
    const both = await Promise.all([ask('/now', {}), ask('/now', {})]); for (const [, c] of both) assert.equal(c.session, 5100 + 5250 + 5400);
    assert.equal((await fetch(at + '/now', { method: 'POST', body: '{}' })).status, 403);
  } finally { server.close(); server.closeAllConnections(); }
});

test('a project and a session can be picked, for the page and the log', async () => {
  const s = build(); old(s); s.write('shop', 'new.jsonl', [s.user('shop', 10, 'New work'), s.step('shop', 11, 'n1', 0, 20000, 300)]); s.write('other', 'x.jsonl', [s.user('other', 50, 'Elsewhere'), s.step('other', 51, 'e1', 0, 7000, 1)]);
  await s.core.load(); const all = page.report(s, ''), id = n => all.projects.find(p => p.name === n).id; assert.equal(all.session.id, 'x'); assert.equal(all.count, 3); assert.match(id('shop'), /^[0-9a-f]{12}$/);
  const shop = page.report(s, '', id('shop')); assert.equal(shop.session.id, 'new'); assert.deepEqual(page.sessionList(s.core, id('shop')).map(x => x.id), ['new', 'old']); assert.equal(shop.projects.length, 2);
  assert.equal(page.report(s, 'old', id('shop')).session.id, 'old'); assert.equal(page.report(s, '', 'gone').session.id, 'x', 'an unknown project falls back to the newest');
  const server = page.create({ ...s, key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`, names = async q => (await (await fetch(`${at}/log?count=9&${q}`, { headers: { 'X-Page-Key': 'k' } })).json()).list.map(r => r.name);
  try { assert.deepEqual(await names(''), ['Elsewhere', 'New work', 'Old work']); assert.deepEqual(await names('project=' + id('shop')), ['New work', 'Old work']); assert.deepEqual(await names(`project=${id('shop')}&session=old`), ['Old work']); } finally { server.close(); server.closeAllConnections(); }
});

test('folders with the same name are one line in the project list', async () => {
  const s = build(); old(s); for (const [root, at] of [['a/shop', 20], ['b/shop', 30]]) s.write(root, 'n' + at + '.jsonl', [s.user(root, at, 'Work ' + at), s.step(root, at + 1, 'm' + at, 0, 3000, 10)]);
  await s.core.load(); const all = page.report(s, ''); assert.deepEqual(all.projects.map(p => [p.name, p.folders]), [['shop', 3]]);
  const one = page.report(s, '', all.projects[0].id); assert.deepEqual(page.sessionList(s.core, all.projects[0].id).map(x => x.id), ['n30', 'n20', 'old']); assert.equal(page.report(s, 'n20', all.projects[0].id).session.id, 'n20');
  assert.ok(!JSON.stringify([one, page.sessionList(s.core, '')]).includes(s.base), 'no folder is named');
});
