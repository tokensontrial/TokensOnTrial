'use strict';
// The shortcut that opens the stats page without Claude Code.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { main } = require('../src/core/cli'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), shortcut = require('../src/core/shortcut'), { build } = require('./fixture');
const linux = { skip: process.platform !== 'linux' };

function setup(platform = 'linux', name = 'tot', exec) {
  const f = build(), home = path.join(f.base, name), daily = new Daily(home), core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), machine = { platform, user: path.join(f.base, 'me'), node: process.execPath, data: '' }, at = { home, daily, core, machine, exec };
  const run = async (...a) => { const o = []; await main([...a], { dir: f.claude, historyDir: path.join(home, 'history'), machine, exec, print: s => o.push(s) }); return o.length ? JSON.parse(o[o.length - 1]) : null; };
  return { ...f, home, daily, core, machine, at, run, folder: path.join(home, 'shortcut'), kept: () => daily.settings().shortcut };
}
// Stands in for PowerShell: it keeps what it was given in a file, as a real shortcut would.
const windows = (desktop, calls) => (cmd, args, env) => { const f = env.TOT_FILE || path.join(desktop, env.TOT_NAME + '.lnk'); calls.push({ cmd, args, env }); if (fs.existsSync(f) && !env.TOT_FILE) return { status: 0, stdout: 'there|' + f }; fs.writeFileSync(f, Buffer.from(env.TOT_NODE + ' ' + env.TOT_ARGS, 'utf16le')); return { status: 0, stdout: 'made|' + f + '\n' }; };
const mac = calls => (cmd, args) => { calls.push([cmd, ...args]); if (cmd.endsWith('osacompile')) fs.mkdirSync(path.join(args[1], 'Contents', 'Resources'), { recursive: true }); return { status: 0 }; };

test('shortcut: Linux gets one menu entry, and turning it off removes everything it made', linux, async () => {
  const x = setup(), r = await x.run('page', 'shortcut'); assert.equal(r.on, true); assert.match(r.where, /apps menu/); assert.equal(r.file, path.join(x.base, 'me', '.local', 'share', 'applications', 'tokens-on-trial.desktop'));
  const t = fs.readFileSync(r.file, 'utf8'); assert.ok(t.includes(`Exec="${process.execPath}" "${path.join(x.folder, 'open.js')}"`)); assert.ok(fs.existsSync(/^Icon=(.+)$/m.exec(t)[1]));
  assert.equal((await x.run('page', 'shortcut')).file, r.file); assert.equal((await x.run('page', 'shortcut', 'off')).on, false);
  assert.ok(!fs.existsSync(r.file)); assert.ok(!fs.existsSync(x.folder)); assert.equal(x.kept(), undefined);
  await assert.rejects(x.run('page', 'shortcut', 'maybe'), /page shortcut off/);
});
test('shortcut: Windows paths go in as variables, and the icon is made where Windows says the desktop is', async () => {
  const calls = [], x = setup('win32', 'O’Neil & \'$(x)'); const desk = path.join(x.base, 'OneDrive', 'Desktop'); fs.mkdirSync(desk, { recursive: true }); x.at.exec = windows(desk, calls);
  const r = await shortcut.add(x.at); assert.equal(r.file, path.join(desk, 'Tokens On Trial.lnk')); assert.match(r.where, /desktop/);
  const c = calls[0]; assert.match(c.cmd, /System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/); assert.ok(!c.args.join(' ').includes(x.base)); assert.ok(!c.args.join(' ').includes('"')); assert.equal(c.env.TOT_ARGS, `"${path.join(x.folder, 'open.js')}"`); assert.ok(fs.existsSync(c.env.TOT_ICON));
  await shortcut.remove(x.at); assert.deepEqual(fs.readdirSync(desk), []);
});
test('shortcut: a Mac gets an app in the person’s own Applications folder', { skip: process.platform === 'win32' }, async () => {
  const calls = [], x = setup('darwin', 'it\'s "here"', undefined); x.at.exec = mac(calls); const r = await shortcut.add(x.at); assert.equal(r.file, path.join(x.base, 'me', 'Applications', 'Tokens On Trial.app'));
  assert.deepEqual(calls.map(c => path.basename(c[0])), ['osacompile', 'codesign']); assert.match(calls[0][4], /^do shell script ".*it'\\\\''s \\"here\\".*open\.js'"$/);
  assert.ok(shortcut.ours(r.file, x.home)); assert.ok(fs.existsSync(path.join(r.file, 'Contents', 'Resources', 'applet.icns'))); await shortcut.remove(x.at); assert.ok(!fs.existsSync(r.file));
});
test('shortcut: something else with the same name is never replaced or deleted', async () => {
  const x = setup('win32'), desk = path.join(x.base, 'd'), f = path.join(desk, 'Tokens On Trial.lnk'); fs.mkdirSync(desk); fs.writeFileSync(f, 'mine'); x.at.exec = windows(desk, []);
  await assert.rejects(shortcut.add(x.at), /already something else/); assert.equal(fs.readFileSync(f, 'utf8'), 'mine'); assert.ok(!fs.existsSync(x.folder)); assert.equal(x.kept(), undefined);
  x.daily.set({ shortcut: { file: f } }); await shortcut.remove(x.at); assert.equal(fs.readFileSync(f, 'utf8'), 'mine');
});
test('shortcut: when the computer refuses, it says why and leaves nothing behind', async () => {
  for (const p of ['win32', 'darwin']) { const x = setup(p); x.at.exec = () => ({ status: 1, stderr: 'Access is denied.\nmore' }); await assert.rejects(shortcut.add(x.at), /Access is denied\.$/); assert.ok(!fs.existsSync(x.folder)); assert.equal(x.kept(), undefined); }
});
test('shortcut: an update renews the copy at the next session, keeps the one before, and never brings back a deleted icon', async () => {
  const x = setup(), { file } = await shortcut.add(x.at), opener = path.join(x.folder, 'open.js'), now = 'core-' + page.codeNow(); assert.ok(fs.readFileSync(opener, 'utf8').includes(now));
  const old = n => { fs.mkdirSync(path.join(x.folder, n), { recursive: true }); fs.writeFileSync(path.join(x.folder, n, 'shortcut.js'), ''); };
  old('core-aaaaaaaaaaaa'); old('core-bbbbbbbbbbbb'); fs.rmSync(path.join(x.folder, now), { recursive: true }); fs.writeFileSync(opener, fs.readFileSync(opener, 'utf8').replace(now, 'core-bbbbbbbbbbbb'));
  x.daily.set({ shortcut: { ...x.kept(), node: '/old/node' } }); await x.run('record');
  assert.deepEqual(fs.readdirSync(x.folder).filter(n => n.startsWith('core-')).sort(), ['core-bbbbbbbbbbbb', now].sort()); assert.ok(fs.readFileSync(opener, 'utf8').includes(now)); assert.equal(x.kept().node, process.execPath);
  fs.rmSync(file); x.daily.set({ shortcut: { ...x.kept(), node: '/old/node' } }); await x.run('record'); assert.ok(!fs.existsSync(file)); assert.equal(shortcut.status(x.daily, x.machine).on, false);
});
test('shortcut: a copy with other line endings is the same version, and an older copy leaves a newer icon and page alone', async () => {
  const x = setup(), other = path.join(x.base, 'other'), { VERSION, later, versionIn } = require('../src/core/version'), now = () => versionIn(path.join(x.folder, /core-[0-9a-f]+/.exec(fs.readFileSync(path.join(x.folder, 'open.js'), 'utf8'))[0])); assert.equal(VERSION, require('../package.json').version); assert.equal(VERSION, require('../plugin/.claude-plugin/plugin.json').version);
  assert.deepEqual([later('0.9.100', '0.9.51'), later('1.0.0', '0.9.51'), later('0.9.51', '0.9.51'), later('0.9.50', '0.9.51'), later(undefined), later('x')], [true, true, false, false, false, false]);
  fs.cpSync(path.join(__dirname, '..', 'src', 'core'), other, { recursive: true }); const ends = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) ends(f); else if (/\.(js|css|html|svg)$/.test(f)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r?\n/g, '\r\n')); } }; ends(other);
  assert.equal(require(path.join(other, 'page')).codeNow(), page.codeNow());
  await shortcut.add(x.at); const before = fs.readFileSync(path.join(x.folder, 'open.js'), 'utf8'), had = x.kept(); assert.equal(now(), VERSION); require(path.join(other, 'shortcut')).refresh(x.at); assert.equal(fs.readFileSync(path.join(x.folder, 'open.js'), 'utf8'), before); assert.deepEqual(x.kept(), had);
  fs.appendFileSync(path.join(other, 'cli.js'), '// older\n'); fs.writeFileSync(path.join(other, 'version.js'), fs.readFileSync(path.join(other, 'version.js'), 'utf8').replace(`'${VERSION}'`, "'0.9.1'")); for (const k of Object.keys(require.cache)) if (k.startsWith(other)) delete require.cache[k];
  const older = require(path.join(other, 'shortcut')); assert.notEqual(require(path.join(other, 'page')).codeNow(), page.codeNow()); older.refresh(x.at); assert.equal(fs.readFileSync(path.join(x.folder, 'open.js'), 'utf8'), before); assert.deepEqual(x.kept(), had);
  const s = () => JSON.parse(fs.readFileSync(path.join(x.home, 'page.json'), 'utf8')); await page.start({ home: x.home, dir: x.claude, open: false }); try { const pid = s().pid; assert.equal(s().version, VERSION); await require(path.join(other, 'page')).start({ home: x.home, dir: x.claude, open: false }); assert.equal(s().pid, pid, 'the newer page keeps running'); } finally { await page.stop(x.home); }
  // A newer copy that can't start any more is replaced, and the scheduler's copy follows the same rule.
  fs.rmSync(path.join(x.folder, 'open.js')); older.refresh(x.at); assert.equal(now(), '0.9.1');
  const sched = require('../src/core/schedule'), oldSched = require(path.join(other, 'schedule')), inJob = () => versionIn(path.join(x.home, 'collector', 'core')); oldSched.copyScript(x.home); assert.equal(inJob(), '0.9.1'); sched.copyScript(x.home); assert.equal(inJob(), VERSION); oldSched.copyScript(x.home); assert.equal(inJob(), VERSION);
  // A copy with files missing is filled up, and a lock held by a program that has ended is ignored.
  shortcut.refresh(x.at); const mine = path.join(x.folder, 'core-' + page.codeNow()); fs.rmSync(path.join(mine, 'page.js')); fs.writeFileSync(path.join(x.home, 'copies.lock'), String(spawnSync(process.execPath, ['-e', '']).pid)); shortcut.refresh(x.at); assert.ok(fs.existsSync(path.join(mine, 'page.js'))); assert.ok(!fs.existsSync(path.join(x.home, 'copies.lock')));
  // The other way round, the newer copy takes over.
  await older.add(x.at); assert.equal(now(), '0.9.1'); shortcut.refresh(x.at); assert.equal(now(), VERSION); assert.ok(fs.readFileSync(path.join(x.folder, 'open.js'), 'utf8').includes(page.codeNow()));
});
test('shortcut: without one, a session start makes nothing', async () => { const x = setup(); await x.run('record'); assert.ok(!fs.existsSync(x.folder)); });
test('shortcut: a problem gets a page that says what went wrong', async () => {
  const x = setup(), shown = []; await shortcut.open({ home: x.home }, { start: async () => { throw new Error('No <room>'); }, show: u => shown.push(u) });
  assert.match(shown[0], /^file:.*problem\.html$/); assert.match(fs.readFileSync(path.join(x.folder, 'problem.html'), 'utf8'), /No &#60;room&#62;/);
});
test('shortcut: starting it for real opens the page, and it can be removed from that page', linux, async () => {
  const x = setup('linux', 'a $b `c` "d" %e'), bin = path.join(x.base, 'bin'), seen = path.join(x.base, 'seen'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'xdg-open'), `#!/bin/sh\nprintf %s "$1" > '${seen}'\n`, { mode: 0o755 });
  const was = [process.env.PATH, process.env.CLAUDE_CONFIG_DIR]; let r;
  try { process.env.PATH = bin + ':' + was[0]; process.env.CLAUDE_CONFIG_DIR = x.claude; r = await shortcut.add(x.at); } finally { process.env.PATH = was[0]; if (was[1] === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was[1]; }
  // Run with almost no PATH, which is what an app opened from the desktop gets.
  const go = spawnSync(process.execPath, [path.join(x.folder, 'open.js')], { env: { HOME: x.base, PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 20e3 }); assert.equal(go.status, 0, go.stderr); assert.ok(!fs.existsSync(path.join(x.folder, 'problem.html')));
  for (let i = 0; i < 50 && !fs.existsSync(seen); i++) await new Promise(r => setTimeout(r, 100));
  try {
    const u = new URL(fs.readFileSync(seen, 'utf8')), ask = (p, body) => fetch(u.origin + p, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': u.hash.slice(1) }, body: body && JSON.stringify(body) }).then(r => r.json());
    const d = await ask('/data'); assert.ok(d.count); assert.equal(d.shortcut.on, true);
    assert.equal((await ask('/shortcut', { on: 'yes' })).error, 'That request isn’t valid.'); assert.equal((await ask('/shortcut', { on: false })).on, false); assert.ok(!fs.existsSync(r.file));
    assert.equal((await fetch(u.origin + '/')).status, 200); await x.run('record'); assert.ok(fs.existsSync(x.folder), 'kept while the page is open');
  } finally { await page.stop(x.home); }
  for (let i = 0; i < 30 && await page.running(x.home); i++) await new Promise(r => setTimeout(r, 100));
  await x.run('record'); assert.ok(!fs.existsSync(x.folder));
});
