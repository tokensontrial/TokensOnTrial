'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Share, numbers, linkOf, checkRepo, checkFolder } = require('../src/core/share'), page = require('../src/core/page'), { build } = require('./fixture');
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Me', '-c', 'user.email=me@example.com', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function setup({ empty } = {}) {
  const f = build(), home = path.join(f.base, 'tot'), repo = path.join(f.base, 'site.git'), mine = path.join(f.base, 'mine');
  git(f.base, 'init', '-q', '--bare', '-b', 'main', repo); git(f.base, 'clone', '-q', repo, mine); git(mine, 'checkout', '-q', '-B', 'main');
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(mine, name)), { recursive: true }); fs.writeFileSync(path.join(mine, name), text); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'mine: ' + name); git(mine, 'push', '-q', 'origin', 'main'); };
  if (!empty) put('index.html', 'my own site');
  const core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  const share = new Share({ core, daily, gap: 0, settle: 0 }), show = name => git(repo, 'show', 'main:' + name), files = () => { try { return git(repo, 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(Boolean); } catch { return []; } };
  const start = async (o = {}) => share.setUp({ repo, ...o, code: (await share.preview({ repo, ...o })).code });
  return { ...f, home, repo, mine, put, core, daily, share, show, files, start };
}

test('only numbers and times ever go online', async () => {
  const x = await setup(), d = numbers(x.core, x.daily); assert.ok(d.runs.length && d.days.length);
  assert.deepEqual(Object.keys(d), ['made', 'version', 'runs', 'days']);
  for (const r of d.runs) for (const [k, v] of Object.entries(r)) assert.ok(typeof v === 'number' || (k === 'cost' && v === null), k);
  for (const r of d.days) for (const [k, v] of Object.entries(r)) assert.ok(typeof v === 'number' || (k === 'day' && /^\d{4}-\d\d-\d\d$/.test(v)), k);
  const { sessionsOf } = require('../src/core/runs'); x.daily.set({ breakdown: { on: true, off: sessionsOf(x.core.projects).map(s => s.id) } }); assert.equal(numbers(x.core, x.daily).runs.length, 0, 'sessions that are switched off stay out');
});

test('setting up shows the plan first, then adds only its own files', async () => {
  const x = await setup(), p = await x.share.preview({ repo: x.repo }); assert.deepEqual(x.files(), ['index.html']); assert.equal(x.share.status(), null);
  await assert.rejects(x.share.setUp({ repo: x.repo, code: 'nope' }), /different site/); assert.deepEqual(x.files(), ['index.html']);
  await x.start(); assert.deepEqual(x.files().sort(), ['index.html', ...p.files].sort()); assert.equal(x.show('index.html'), 'my own site');
  const d = JSON.parse(x.show('tokens/data.json')); assert.equal(d.runs[0].total, p.data.runs[0].total); assert.ok(d.updated); assert.ok(!x.show('tokens/data.json').includes('proj'));
  assert.equal(x.share.status().on, true); assert.ok(x.share.status().sent);
});

test('sends only when the numbers changed, and keeps other people’s work', async () => {
  const x = await setup(); await x.start(); const count = () => +git(x.repo, 'rev-list', '--count', 'main'), n = count();
  await x.share.send(); assert.equal(count(), n, 'nothing new, nothing sent');
  git(x.mine, 'pull', '-q', 'origin', 'main'); x.put('about.html', 'new page'); fs.writeFileSync(path.join(x.mine, 'draft.txt'), 'unfinished');
  x.daily.set({ breakdown: { on: false } }); assert.equal(await x.share.send(), true); assert.equal(count(), n + 2);
  assert.equal(x.show('about.html'), 'new page'); assert.equal(JSON.parse(x.show('tokens/data.json')).runs.length, 0); assert.equal(fs.readFileSync(path.join(x.mine, 'draft.txt'), 'utf8'), 'unfinished');
  x.share.turn(false); x.daily.set({ breakdown: { on: true } }); assert.equal(await x.share.send(), false); assert.equal(count(), n + 2);
});

test('a push that loses the race starts again from the newer site', async () => {
  const x = await setup(); await x.start(); git(x.mine, 'pull', '-q', 'origin', 'main');
  const real = x.share.commit.bind(x.share); let first = true;
  x.share.commit = async (...a) => { if (first) { first = false; x.put('late.html', 'just in time'); } return real(...a); };
  x.daily.set({ breakdown: { on: false } }); assert.equal(await x.share.send(), true); assert.equal(x.show('late.html'), 'just in time'); assert.equal(JSON.parse(x.show('tokens/data.json')).runs.length, 0);
});

test('runs close together share one update, and one sender works at a time', async () => {
  const x = await setup(); await x.start(); x.share.gap = 900; x.daily.set({ breakdown: { on: false } });
  const n = +git(x.repo, 'rev-list', '--count', 'main'), t = Date.now(), other = new Share({ core: x.core, daily: x.daily, gap: 900, settle: 0 });
  const [a, b] = await Promise.all([x.share.send(), other.send()]); assert.deepEqual([a, b].sort(), [false, true]); assert.ok(Date.now() - t < 20000); assert.equal(+git(x.repo, 'rev-list', '--count', 'main'), n + 1);
  assert.equal(fs.existsSync(x.share.lock), false); fs.writeFileSync(x.share.lock, '999999999'); x.share.gap = 0; x.daily.set({ breakdown: { on: true } }); assert.equal(await x.share.send(), true, 'a lock left by a crash doesn’t block it');
});

test('never overwrites a page that isn’t ours, or leaves the site’s folder', async () => {
  const x = await setup(); await assert.rejects(x.share.preview({ repo: x.repo, folder: '.' }), /already has index\.html/);
  if (process.platform !== 'win32') { fs.mkdirSync(path.join(x.base, 'out')); fs.symlinkSync(path.join(x.base, 'out'), path.join(x.mine, 'linked')); git(x.mine, 'add', '-A'); git(x.mine, 'commit', '-qm', 'link'); git(x.mine, 'push', '-q', 'origin', 'main'); await assert.rejects(x.share.preview({ repo: x.repo, folder: 'linked' }), /isn’t a folder/); assert.deepEqual(fs.readdirSync(path.join(x.base, 'out')), []); }
  for (const f of ['../x', '/etc', '.git', 'a/../b', '-x', 'a/.git', '']) assert.throws(() => checkFolder(f), undefined, f);
  for (const r of ['', '--upload-pack=x', 'ext::sh -c x', 'https://me:token@github.com/a/b', 'http://a.com/b', 'a b']) assert.throws(() => checkRepo(r), undefined, r);
  assert.equal(linkOf('https://github.com/Me/site.git', 'tokens'), 'https://me.github.io/site/tokens/'); assert.equal(linkOf('git@github.com:Me/me.github.io.git', 'tokens'), 'https://me.github.io/tokens/'); assert.equal(linkOf('https://gitlab.com/a/b', 'x'), undefined);
});

test('a site that can’t be reached is reported, and taking the page down leaves the rest', async () => {
  const x = await setup(); await x.start(); fs.renameSync(x.repo, x.repo + '.gone'); x.daily.set({ breakdown: { on: false } });
  assert.equal(await x.share.send(), false); assert.ok(x.share.status().error); fs.renameSync(x.repo + '.gone', x.repo); assert.equal(await x.share.send(), true); assert.equal(x.share.status().error, null);
  const ask = await x.share.remove(); assert.equal(ask.removed, false); assert.ok(x.files().length > 1);
  await x.share.remove(ask.code); assert.deepEqual(x.files(), ['index.html']); assert.equal(x.share.status(), null); assert.equal(fs.existsSync(x.share.clone), false); assert.equal(await x.share.send(), false);
});

test('works with an empty repository and in the main folder', async () => {
  const x = await setup({ empty: true }); await x.start({ folder: '.' }); assert.ok(x.files().includes('data.json')); x.daily.set({ breakdown: { on: false } }); assert.equal(await x.share.send(), true);
});

test('the switch on the stats page turns updates off and on, once a page is set up', async () => {
  const x = await setup(), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0), headers = { 'X-Page-Key': 'k' };
  const post = async v => (await fetch(`http://127.0.0.1:${port}/share`, { method: 'POST', headers, body: JSON.stringify(v) })).status, now = async () => (await (await fetch(`http://127.0.0.1:${port}/data`, { headers })).json()).share;
  try { assert.equal(await now(), null); assert.equal(await post({ on: true }), 409); await x.start(); assert.equal((await now()).on, true); assert.equal(await post({ on: false }), 200); assert.equal((await now()).on, false); assert.equal(await post({ on: 'x', repo: 'y' }), 400); }
  finally { server.close(); server.closeAllConnections(); }
});
