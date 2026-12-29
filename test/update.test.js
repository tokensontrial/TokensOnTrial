'use strict';
// Looking for a newer version, and installing it with Claude Code's own commands.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Update, newer, placeOf } = require('../src/core/update'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page');
const reply = version => async () => ({ ok: true, json: async () => ({ version }) });
function copy(version = '1.2.9') {
  const versions = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-up-'))), 'plugins', 'cache', 'tokensontrial', 'tokens-on-trial'), put = v => { const f = path.join(versions, v, '.claude-plugin', 'plugin.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ version: v })); };
  put(version); return { versions, put, root: path.join(versions, version) };
}
test('versions are compared as numbers, and the copy’s place says who installed it', () => {
  assert.ok(newer('0.10.0', '0.9.20')); assert.ok(!newer('0.9.20', '0.9.20')); assert.ok(!newer('0.9.3', '0.9.20'));
  assert.deepEqual(placeOf('/h/.claude/plugins/cache/tokensontrial/tokens-on-trial/0.9.20').by, 'commands'); assert.equal(placeOf('C:\\Users\\r\\.claude\\plugins\\cache\\tokensontrial\\tokens-on-trial\\0.9.20').market, 'tokensontrial');
  assert.equal(placeOf('/h/.claude/plugins/synced/x/y').by, 'app'); assert.equal(placeOf('/code/TokensOnTrial').by, 'folder'); assert.equal(placeOf('/h/plugins/cache/a&b/tokens-on-trial/1.0.0').by, 'folder');
});
test('checking changes nothing, and an odd answer isn’t trusted', async () => {
  const c = copy(), u = v => new Update({ root: c.root, get: reply(v) }); u('1').run = () => assert.fail();
  assert.equal((await u('1.2.10').check()).available, true); assert.equal((await u('1.2.9').check()).available, false); for (const bad of ['latest', '1.2', '9.9.9; rm', undefined]) await assert.rejects(u(bad).check(), /couldn’t be reached/);
});
test('installing runs the two commands, and only a new copy on disk counts', async () => {
  const c = copy(), u = new Update({ root: c.root, get: reply('1.3.0') }), ran = []; u.run = async a => { ran.push(a.join(' ')); };
  await assert.rejects(u.install(), /isn’t there/); u.run = async a => { ran.push(a.join(' ')); if (a[1] === 'update') c.put('1.3.0'); }; ran.length = 0;
  const r = await u.install(); assert.deepEqual(ran, ['plugin marketplace update tokensontrial', 'plugin update tokens-on-trial@tokensontrial']); assert.equal(r.updated, true); assert.equal(r.version, '1.3.0'); assert.equal(r.root, path.join(c.versions, '1.3.0'));
  const same = new Update({ root: c.root, get: reply('1.2.9') }); same.run = () => assert.fail(); assert.equal((await same.install()).updated, false);
});
test('a copy from the Claude app is sent to the app, and a missing claude command is explained', async () => {
  const c = copy(), u = new Update({ root: c.root, get: reply('1.3.0') }); u.place = { by: 'app' }; u.run = () => assert.fail(); await assert.rejects(u.install(), /only the app/);
  const none = new Update({ root: c.root, get: reply('1.3.0'), env: { PATH: '', TOT_CLAUDE: path.join(c.root, 'nope') } }); await assert.rejects(none.install(), /\/plugin marketplace update tokensontrial/);
});
test('finds the Claude Code inside the desktop app, and only a program by that name', () => {
  const { claudeProgram } = require('../src/core/program'), at = path.resolve('/apps/Claude/claude-code/2.1.0/claude'), find = (own, has = () => true) => claudeProgram({ PATH: '', CLAUDE_CODE_EXECPATH: own }, has);
  assert.equal(find(at), at); for (const other of [path.resolve('/apps/evil'), 'claude']) { let r = null; try { r = find(other); } catch { /* none on Windows */ } assert.notEqual(r, path.resolve('/apps/evil')); }
});
test('page: hands over to the new version only after an update, and never shows its folder', async () => {
  const c = copy(), base = path.dirname(c.versions), core = new Core({ dir: path.join(base, 'x'), historyDir: path.join(base, 'tot', 'history') }), daily = new Daily(path.join(base, 'tot')), update = new Update({ root: c.root, get: reply('1.3.0') }), handed = []; update.run = async () => c.put('1.3.0');
  const server = page.create({ core, daily, key: 'k', update, next: r => handed.push(r) }), port = await page.listen(server, 0), post = async w => (await fetch(`http://127.0.0.1:${port}${w}`, { method: 'POST', headers: { 'X-Page-Key': 'k' }, body: '{}' })).json();
  try { assert.equal((await post('/version/check')).available, true); assert.deepEqual(handed, []); const r = await post('/version/install'); assert.equal(r.version, '1.3.0'); assert.equal(r.root, undefined); await new Promise(ok => setTimeout(ok, 500)); assert.deepEqual(handed, [path.join(c.versions, '1.3.0')]); } finally { server.close(); server.closeAllConnections(); }
});
