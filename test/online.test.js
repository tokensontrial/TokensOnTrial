'use strict';
// What a Claude app project used online: handed over in a file, shown apart.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const online = require('../src/core/online'), { main } = require('../src/core/cli'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page');
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tot-online-'));
const item = (id, kind, tokens, name = id) => ({ id, kind, name, tokens }), at = m => new Date(Date.now() - m * 6e4).toISOString();
const plan = (items, m = 5) => ({ project: 'Garden', lookedUp: at(m), items });

test('adds chats and tasks up, and a newer total replaces the older one', () => {
  const h = home(); online.add(h, plan([item('chat-1', 'chat', 100), item('chat-2', 'chat', 50), item('task-1', 'task', 10, 'Plant\n beans'), item('task-2', 'task', 30)], 9));
  const p = online.add(h, plan([item('task-1', 'task', 40, 'Plant beans')], 1));
  assert.deepEqual([p.chat, p.tasks, p.total], [150, 70, 220]); assert.deepEqual(p.list, [{ id: 'task-1', name: 'Plant beans', tokens: 40 }, { id: 'task-2', name: 'task-2', tokens: 30 }]);
  assert.throws(() => online.add(h, plan([item('task-1', 'task', 1)], 30)), /Newer totals/); assert.equal(online.show(h)[0].total, 220);
  assert.equal(online.clear(h), true); assert.deepEqual(online.show(h), []);
});

test('refuses what isn’t a proper list, and changes nothing', () => {
  const h = home();
  for (const bad of [null, {}, plan([]), plan([item('x', 'chat', 1)]), plan([item('good', 'other', 1)]), plan([item('good', 'chat', -1)]), plan([item('good', 'chat', 1.5)]), plan([item('good', 'chat', 1, ' ')]), { ...plan([item('good', 'chat', 1)]), lookedUp: 'soon' }, plan([item('good', 'chat', 1)], -60), { ...plan([item('good', 'chat', 1)]), project: '' }]) assert.throws(() => online.add(h, bad));
  assert.deepEqual(fs.readdirSync(h), []); fs.writeFileSync(path.join(h, 'online.json'), 'broken'); assert.deepEqual(online.show(h), []);
});

test('the command saves it and the page gets it, outside the counted totals', async () => {
  const h = home(), f = path.join(h, 'plan.json'), opts = { dir: path.join(h, '.claude'), historyDir: path.join(h, 'tot', 'history') }; let said; fs.writeFileSync(f, JSON.stringify(plan([item('chat-1', 'chat', 700)])));
  await main(['online', '--plan', f], { ...opts, print: s => { said = JSON.parse(s); } }); assert.equal(said.total, 700);
  const server = page.create({ core: new Core(opts), daily: new Daily(path.join(h, 'tot')), key: 'k' }), url = `http://127.0.0.1:${await page.listen(server, 0)}/data`;
  try { const d = await (await fetch(url, { headers: { 'X-Page-Key': 'k' } })).json(); assert.equal(d.online[0].total, 700); assert.equal(d.session, null); } finally { server.close(); server.closeAllConnections(); }
  await main(['online', 'clear'], { ...opts, print: s => { said = JSON.parse(s); } }); assert.equal(said.cleared, true);
});
