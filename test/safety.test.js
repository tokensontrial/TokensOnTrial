'use strict';
// What keeps private text private, and other people's files from being run or overwritten.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { main } = require('../src/core/cli'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { History } = require('../src/core/history'), { Share } = require('../src/core/share'), { Tools } = require('../src/core/tools'), { program, system, safeEnv } = require('../src/core/program'), { build } = require('./fixture');
const KEY = 'FAKE-SECRET-123', win = process.platform === 'win32';

function setup() {
  const f = build(), home = path.join(f.base, 'tot'), at = { dir: f.claude, historyDir: path.join(home, 'history') }, settings = path.join(f.root, '.claude', 'settings.local.json');
  const said = [], run = async (...a) => { const o = []; await main([...a, '--project', f.root], { ...at, print: s => { o.push(s); said.push(s); } }); return JSON.parse(o[o.length - 1]); };
  const yes = async (...a) => run(...a, '--code', (await run(...a)).code), put = (n, v) => { const p = path.join(f.base, n); fs.writeFileSync(p, JSON.stringify(v)); return p; };
  const trim = () => yes('apply', '--plan', put('p.json', { edits: [{ file: 'CLAUDE.md', old: '## Reminders', new: '## Notes' }] }));
  const all = () => { const out = [], walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(fs.readFileSync(p, 'utf8')); } }; walk(home); return out.join('\n'); };
  return { ...f, home, at, settings, said, run, yes, put, trim, all };
}

test('a key in a settings file is never shown or copied, and undo still puts the file back exactly', async () => {
  for (const text of [`{"env":{"K":"${KEY}"}}`, `{\n  "env": {\n    "K": "${KEY}"\n  }\n}\n`, `{\r\n\t"env": {\r\n\t\t"K": "${KEY}"\r\n\t}\r\n}`, `\uFEFF{\n  "env": {\n    "K": "${KEY}"\n  }\n}\n`]) {
    const x = setup(); fs.mkdirSync(path.dirname(x.settings), { recursive: true }); fs.writeFileSync(x.settings, text);
    const a = await x.yes('limits', '--set', 'helpers=5'), b = await x.yes('limits', '--set', 'long=150000'); assert.equal(JSON.parse(fs.readFileSync(x.settings, 'utf8')).env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS, '5');
    await x.run('history', a.id); assert.ok(x.said.join('\n').includes('MAX_CONCURRENT_SUBAGENTS')); assert.ok(!x.said.join('\n').includes(KEY)); assert.ok(!x.all().includes(KEY));
    await x.run('undo', b.id); await x.run('undo', a.id); assert.equal(fs.readFileSync(x.settings, 'utf8'), text);
  }
});
test('undo keeps a setting that was added since, and removes a settings file the plugin made', async () => {
  const x = setup(), a = await x.yes('limits', '--set', 'helpers=5'); await x.run('undo', a.id); assert.ok(!fs.existsSync(x.settings));
  const b = await x.yes('limits', '--set', 'helpers=5'); fs.writeFileSync(x.settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(x.settings)), theme: 'dark' })); await x.run('undo', b.id); assert.deepEqual(JSON.parse(fs.readFileSync(x.settings)), { theme: 'dark' });
});
test('files that can hold keys can’t be edited by a plan', async () => {
  const x = setup(); for (const n of ['.env', '.env.local', '.mcp.json', '.claude/settings.json', '.claude/settings.local.json']) { fs.mkdirSync(path.dirname(path.join(x.root, n)), { recursive: true }); fs.writeFileSync(path.join(x.root, n), KEY); await assert.rejects(x.run('apply', '--plan', x.put('p.json', { edits: [{ file: n, old: KEY, new: 'x' }] })), /passwords and keys/, n); }
});
test('copies of settings files kept by older versions are deleted, and the change can still be undone', async () => {
  const x = setup(), before = `{"env":{"K":"${KEY}"}}`; fs.mkdirSync(path.dirname(x.settings), { recursive: true }); fs.writeFileSync(x.settings, before);
  const { id } = await x.yes('limits', '--set', 'helpers=5'), f = path.join(x.home, 'history', id, 'record.json'), r = JSON.parse(fs.readFileSync(f)); r.files[0].copy = '0-settings.local.json'; delete r.files[0].created; delete r.files[0].layout; fs.writeFileSync(f, JSON.stringify(r)); fs.writeFileSync(path.join(path.dirname(f), '0-settings.local.json'), before);
  await main(['record'], { ...x.at, print: () => {} }); assert.ok(!x.all().includes(KEY)); await x.run('undo', id); assert.equal(fs.readFileSync(x.settings, 'utf8'), before);
});

test('saved originals: only the owner can open them, and they go after an undo', { skip: win }, async () => {
  const x = setup(), a = await x.trim(), d = path.join(x.home, 'history', a.id), n = fs.readdirSync(d).find(f => f !== 'record.json');
  assert.equal(fs.statSync(x.home).mode & 0o777, 0o700); assert.equal(fs.statSync(path.join(d, n)).mode & 0o777, 0o600);
  await x.run('undo', a.id); assert.deepEqual(fs.readdirSync(d), ['record.json']); assert.ok(fs.readFileSync(path.join(x.root, 'CLAUDE.md'), 'utf8').includes('## Reminders'));
});
test('saved originals: deleted after the chosen days, and only after a yes when asked by hand', async () => {
  const x = setup(), a = await x.trim(), hist = new History(x.at.historyDir), now = Date.now(), file = fs.readFileSync(path.join(x.root, 'CLAUDE.md'), 'utf8'); assert.equal((await x.run('copies')).deletedAfterDays, 90);
  assert.equal(hist.old(90, now + 89 * 864e5).count, 0); assert.equal(hist.old(90, now + 91 * 864e5).count, 1);
  const p = await x.run('copies', 'delete'); assert.equal(p.changed, false); assert.equal(p.wouldDelete, 1); assert.equal((await x.run('copies')).saved, 1);
  const d = await x.run('copies', 'delete', '--code', p.code); assert.equal(d.deleted, 1); assert.equal(d.saved, 0);
  await assert.rejects(x.run('undo', a.id), /original was deleted/); assert.equal(fs.readFileSync(path.join(x.root, 'CLAUDE.md'), 'utf8'), file, 'the file in use is left alone');
  assert.ok((await x.run('history')).find(h => h.id === a.id).originalDeleted); assert.match((await x.run('history', a.id)).files[0].note, /deleted/);
  assert.equal((await x.run('copies', '--keep', 'off')).deletedAfterDays, null); await assert.rejects(x.run('copies', '--keep', '0'), /above 0/);
});
test('saved originals: the daily clean-up follows the setting', async () => {
  const x = setup(), a = await x.trim(), f = path.join(x.home, 'history', a.id, 'record.json'), r = JSON.parse(fs.readFileSync(f)), tidy = () => main(['record'], { ...x.at, print: () => {} }); fs.writeFileSync(f, JSON.stringify({ ...r, at: new Date(Date.now() - 100 * 864e5).toISOString() }));
  // The clock was already sure, as it is after two weeks of use.
  fs.writeFileSync(path.join(x.home, 'clock.json'), JSON.stringify({ seen: Array.from({ length: 20 }, (_, i) => Date.now() - (20 - i) * 864e5) }));
  await x.run('copies', '--keep', 'off'); await tidy(); assert.equal((await x.run('copies')).saved, 1); await x.run('copies', '--keep', '120'); await tidy(); assert.equal((await x.run('copies')).saved, 1);
  new Daily(x.home).set({ copyDays: undefined }); await tidy(); assert.equal((await x.run('copies')).saved, 0);
});
test('saved originals: a finished trial keeps its result, and one that may be running is left alone', async () => {
  const x = setup(), t = n => path.join(x.home, 'trials', n), mk = (n, more) => { fs.mkdirSync(path.join(t(n), 'results'), { recursive: true }); for (const k of ['key.json', ...more]) fs.writeFileSync(path.join(t(n), k), '[]'); };
  mk('done', ['outcome.json', 'tasks.json']); mk('running', []); mk('stopped', []); const old = new Date(Date.now() - 3 * 864e5); fs.utimesSync(path.join(t('stopped'), 'key.json'), old, old);
  await x.yes('copies', 'delete'); assert.deepEqual(fs.readdirSync(t('done')).sort(), ['key.json', 'outcome.json']); assert.ok(fs.existsSync(path.join(t('running'), 'results'))); assert.ok(!fs.existsSync(t('stopped')));
});
test('saved originals: the page asks before it deletes', async () => {
  const x = setup(); await x.trim(); const core = new Core(x.at), tools = new Tools({ core, daily: new Daily(x.home) }); assert.equal(tools.keeping().copies.count, 1);
  assert.deepEqual(tools.deleteCopies(), { wouldDelete: 1 }); assert.deepEqual(tools.deleteCopies(2), { wouldDelete: 1 }); assert.equal(tools.deleteCopies(1).copies.count, 0); assert.equal(tools.keepCopies(30).copies.days, 30);
});

test('trial: no command runs before the yes, and every one is listed', { skip: win }, async () => {
  const x = setup(), ran = path.join(x.base, 'ran.txt'); await x.trim(); const cmd = `echo x >> "${ran}"; test -f made.txt`, tasks = x.put('t.json', { runs: 1, allow: ['Bash(npm test)'], tasks: [{ id: 'a', prompt: 'x', done: { 'made.txt': '1' }, checks: [{ name: 'fine', run: cmd }, { name: 'reads well', look: 'read it' }] }] });
  const s = await x.run('trial', 'start', '--tasks', tasks); assert.ok(!fs.existsSync(ran)); assert.deepEqual(s.commandsThisRuns, [cmd]); assert.deepEqual(s.commandsSessionsMayRun, ['Bash(npm test)']); assert.deepEqual(s.tasks[0].checks, [{ name: 'fine', runs: cmd }, { name: 'reads well', judgedByReading: true }]);
  await assert.rejects(x.run('trial', 'start', '--tasks', tasks, '--code', 'nope'), /different tasks/); assert.ok(!fs.existsSync(ran));
});

test('Windows: a program is started by its full address from PATH, never from the current folder', () => {
  const at = files => ({ platform: 'win32', env: { Path: '.;;bin;\\tools;"C:\\Git\\cmd";C:\\npm', SystemRoot: 'D:\\Windows' }, has: f => files.includes(f) });
  assert.equal(program('git', at(['git.exe', '.\\git.exe', 'bin\\git.exe', '\\tools\\git.exe', 'C:\\Git\\cmd\\git.exe'])), 'C:\\Git\\cmd\\git.exe'); assert.equal(program('claude', at(['C:\\npm\\claude.cmd'])), 'C:\\npm\\claude.cmd');
  assert.throws(() => program('git', at(['bin\\git.exe', 'git.exe'])), /isn’t installed/); assert.equal(system('schtasks', at([])), 'D:\\Windows\\System32\\schtasks.exe');
  assert.equal(safeEnv({ A: '1' }, 'win32').NoDefaultCurrentDirectoryInExePath, '1'); assert.equal(program('git', { platform: 'linux' }), 'git');
  // Every start goes through these, so a new one can't forget it.
  const dir = path.join(__dirname, '../src/core'); for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /(spawn|spawnSync|execFile|exec)\(\s*['"]/, f);
});

test('own site: a link among the page’s files stops the update before anything is written', { skip: win }, async () => {
  const x = setup(), git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Me', '-c', 'user.email=me@example.com', ...a], { cwd, stdio: 'pipe' }), repo = path.join(x.base, 'site.git'), mine = path.join(x.base, 'mine'), other = path.join(x.base, 'precious.txt'); fs.writeFileSync(other, 'precious');
  git(x.base, 'init', '-q', '--bare', '-b', 'main', repo); git(x.base, 'clone', '-q', repo, mine); git(mine, 'checkout', '-q', '-B', 'main'); fs.writeFileSync(path.join(mine, 'index.html'), 'mine'); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'a'); git(mine, 'push', '-q', 'origin', 'main');
  const core = new Core(x.at), share = new Share({ core, daily: new Daily(x.home), gap: 0, settle: 0 }); await core.load(); await share.setUp({ repo, code: (await share.preview({ repo })).code });
  for (const n of ['view.js', 'data.json']) {
    git(mine, 'pull', '-q', 'origin', 'main'); const f = path.join(mine, 'tokens', n), was = fs.readFileSync(f); fs.rmSync(f); fs.symlinkSync(other, f); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'link'); git(mine, 'push', '-q', 'origin', 'main');
    await assert.rejects(share.now(), /is a link/); assert.equal(fs.readFileSync(other, 'utf8'), 'precious');
    fs.rmSync(f); fs.writeFileSync(f, was); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'back'); git(mine, 'push', '-q', 'origin', 'main');
  }
});
