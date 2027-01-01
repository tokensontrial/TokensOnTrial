'use strict';
// The lists at the top of the page: every session, all projects together, and
// what sessions are called, also in the Claude app's own files.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { world, say, rep, sum } = require('./kit');
const page = require('../src/core/page'), { overview, wide } = require('../src/core/overview'), { App, appDir } = require('../src/core/app'), { total } = require('../src/core/daily');
const T = Date.now() - 36e5, on = w => ({ core: w.core, daily: w.daily });
const one = (cwd, at, id, text, n = 1000) => [say(cwd, at, text), rep(cwd, at + 1000, id, n, 10)];
const served = async (w, work, machine) => { const server = page.create({ ...on(w), key: 'k', machine }), at = `http://127.0.0.1:${await page.listen(server, 0)}`; try { return await work(async (u, body) => { const r = await fetch(at + u, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify(body) }); return r.json(); }); } finally { server.close(); server.closeAllConnections(); } };

test('every session can be picked, also past the newest 50', async () => {
  const w = world(), a = w.proj('app'), b = w.proj('site'); for (let i = 0; i < 70; i++) w.log('s' + i, one(i % 7 ? a : b, T - i * 6e4, 'm' + i, 'Job ' + i));
  await w.load(); const d = page.report(on(w), ''), all = page.sessionList(w.core, ''), site = d.projects.find(p => p.name === 'site').id;
  assert.equal(d.count, 70); assert.equal(all.length, 70); assert.equal(all[69].name, 'Job 69'); assert.equal(page.sessionList(w.core, site).length, 10); assert.equal(page.report(on(w), 's69').session.id, 's69');
  await served(w, async ask => { assert.equal((await ask('/sessions?project=')).length, 70); assert.equal((await ask('/sessions?project=' + site)).length, 10); assert.equal((await ask('/data')).sessions, undefined, 'they aren’t sent with every check'); });
});

test('all projects together add up to what each has, with days whose logs are gone', async () => {
  const w = world(), a = w.proj('app'), b = w.proj('site'), c = w.proj('old'); w.log('a1', one(a, T, 'a1', 'One', 1000)); w.log('b1', one(b, T + 5000, 'b1', 'Two', 2000), 'q'); const gone = w.log('c1', one(c, T - 5000, 'c1', 'Three', 4000), 'r');
  await w.save(); fs.unlinkSync(gone); await w.load();
  assert.equal(sum(w.daily.daysOfAll(w.core.projects)), 7030); assert.equal(sum(w.daily.daysOfAll(w.core.projects, n => n === 'site')), 2010);
  const o = overview(on(w), wide(w.core, 'All projects', w.core.projects, () => true)); assert.equal(o.now.tokens, 7030); assert.equal(o.split.total, 3020, 'the parts come from the logs that are here'); assert.deepEqual(o.sessions.map(s => s.name), ['app: One', 'site: Two']); assert.equal(o.sameName, 0);
  await served(w, async ask => {
    assert.equal((await ask('/time?wide=1&project=')).now.tokens, 7030); const id = (await ask('/data')).projects.find(p => p.name === 'app').id;
    const t = await ask('/time?wide=1&project=' + id); assert.equal(t.now.tokens, 1010); assert.equal(t.project, 'app'); assert.equal(t.folders, undefined, 'one folder is read as before');
    assert.equal((await ask('/time?session=b1')).now.tokens, 2010, 'a picked session shows its own project');
  });
});

test('folders with one name are added up when their project is picked', async () => {
  const w = world(), a = w.proj('x/app'), b = w.proj('y/app'); w.log('a1', one(a, T, 'a1', 'One', 1000)); w.log('b1', one(b, T + 5000, 'b1', 'Two', 2000), 'q'); await w.load();
  await served(w, async ask => { const d = await ask('/data'), t = await ask('/time?wide=1&project=' + d.projects[0].id); assert.equal(t.now.tokens, 3020); assert.equal(t.folders, 2); assert.deepEqual(t.sessions.map(s => s.name), ['One', 'Two']); });
});

test('files are named with their project, and a trim keeps its saving, when all projects are shown', async () => {
  const w = world(), a = w.proj('app'); w.proj('site'); const read = path.join(a, 'src', 'x.js');
  w.log('a1', [say(a, T), rep(a, T + 1000, 'a1', 1000, 10, { stop: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: read } }] }), { type: 'user', cwd: a, timestamp: new Date(T + 2000).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x '.repeat(4000) }] } }, rep(a, T + 3000, 'a2', 6000, 10)]);
  w.log('b1', one(path.join(w.base, 'site'), T, 'b1', 'Two'), 'q'); await w.load();
  const o = overview(on(w), wide(w.core, 'All projects', w.core.projects, () => true)); assert.equal(o.files[0].path, `app: ${path.join('src', 'x.js')}`); assert.ok(!JSON.stringify(o.files).includes(w.base));
});

test('a session has the name it was given, and a run says where it belongs', async () => {
  const w = world(), a = w.proj('app'), title = (type, k, v) => ({ type, [k]: v, sessionId: 'x' });
  w.log('plain', one(a, T, 'a1', 'Only words')); w.log('ai', [...one(a, T + 1e4, 'a2', 'Yes'), title('ai-title', 'aiTitle', 'Fix the cart'), title('ai-title', 'aiTitle', 'Fix the whole cart')]);
  w.log('own', [title('custom-title', 'customTitle', 'My name for it'), ...one(a, T + 2e4, 'a3', 'Yes'), title('ai-title', 'aiTitle', 'Another')]); w.log('same', [...one(a, T + 3e4, 'a4', 'Go on'), title('ai-title', 'aiTitle', 'Local session (from a project)')]);
  const told = name => ({ type: 'attachment', cwd: a, timestamp: new Date(T + 4e4).toISOString(), projectsSession: true, attachment: { type: 'prompt_snapshot', systemPrompt: ['You are Claude.', `# x\n\n## Where you are\n\nProject: "${name}" (id: \`chan_01\`)\nVisibility: private.`] } });
  w.log('theirs', [say(a, T + 4e4, 'Absolutely, yes.'), told('Shop "launch"'), rep(a, T + 41e3, 'a5', 1000, 10)]); w.log('other', [say(a, T + 5e4, 'Go'), { ...told('x'), attachment: { type: 'prompt_snapshot', systemPrompt: ['Project: nothing like it'] } }, rep(a, T + 51e3, 'a6', 1000, 10)]);
  await w.load(); const by = Object.fromEntries(page.sessionList(w.core, '').map(s => [s.id, s]));
  assert.deepEqual(Object.fromEntries(Object.entries(by).map(([k, s]) => [k, s.name])), { plain: 'Only words', ai: 'Fix the whole cart', own: 'My name for it', same: 'Go on', theirs: 'Absolutely, yes.', other: 'Go' });
  assert.equal(by.theirs.from, 'Shop "launch"'); assert.equal(by.theirs.byProject, true); assert.equal(by.other.from, null);
  const rows = Object.fromEntries(page.report(on(w), '').stack.map(r => [r.session, r])); assert.equal(rows.theirs.from, 'Shop "launch"'); assert.equal(rows.ai.name, 'Fix the whole cart'); assert.equal(rows.ai.project, 'app');
});

// The Claude app's own files, in the layout of January 2027.
function appFiles(w) {
  const dir = path.join(w.base, 'Claude'), put = (f, v) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : Array.isArray(v) ? v.map(r => JSON.stringify(r)).join('\n') + '\n' : JSON.stringify(v)); return p; };
  put('claude-code-sessions/o/u/local_1.json', { sessionId: 'local_1', cliSessionId: 'yes', title: 'Fix the cart', emailAddress: 'someone@example.com' }); put('claude-code-sessions/o/u/local_2.json', { cliSessionId: 'same', title: 'Local session (from a project)' }); put('claude-code-sessions/o/u/local_3.json', '{"cliSessionId": "ye'); put('claude-code-sessions/o/u/local_4.json', [1]);
  const c = 'local-agent-mode-sessions/o/u'; put(`${c}/local_9.json`, { cliSessionId: 'cw', title: 'Sort my photos' }); put(`${c}/local_9/audit.jsonl`, one('/sessions/calm-owl', T, 'audit', 'Sort', 9e5)); put(`${c}/local_9/.claude/projects/-sessions-calm-owl/cw.jsonl`, one('/sessions/calm-owl', T + 6e4, 'c1', 'Sort', 3000));
  put(`${c}/agent/helper/.claude/projects/p/ag.jsonl`, one(path.join(dir, 'x'), T + 7e4, 'c2', 'Agent job', 500)); return dir;
}

test('the Claude app’s names and Cowork count only after the person turned them on', async () => {
  const w = world(), a = w.proj('app'); w.log('yes', one(a, T, 'a1', 'Yes')); w.log('same', one(a, T + 1e4, 'a2', 'Go on')); const dir = appFiles(w); await w.load();
  await served(w, async ask => {
    let d = await ask('/data'); assert.deepEqual(d.app, { on: false, found: true }); assert.equal(d.count, 2);
    await ask('/appfiles', { on: true }); d = await ask('/data?now=1'); assert.deepEqual(d.app, { on: true, found: true, names: 2, cowork: 2 });
    const l = Object.fromEntries((await ask('/sessions?project=')).map(s => [s.id, `${s.project}: ${s.name}`])); assert.deepEqual(l, { yes: 'app: Fix the cart', same: 'app: Go on', cw: 'Cowork (Claude app): Sort my photos', ag: 'Cowork (Claude app): Agent job' });
    const cowork = d.projects.find(p => p.name === 'Cowork (Claude app)'); assert.equal((await ask('/time?wide=1&project=' + cowork.id)).now.tokens, 3520, 'the audit file isn’t counted'); assert.equal((await ask('/time?wide=1&project=')).now.tokens, 3520 + 2020);
    assert.ok(!JSON.stringify(d).includes('example.com'));
    assert.equal((await ask('/suggest?session=cw')).items.length, 0); assert.ok((await ask('/tools?session=cw')));
    await ask('/appfiles', { on: false }); d = await ask('/data?now=1'); assert.equal(d.count, 2); assert.equal((await ask('/time?wide=1&project=')).now.tokens, 2020);
  }, { appDir: dir });
});

test('a Cowork log that can’t be looked at is passed over, and the setting can always be turned off', async () => {
  const w = world(), a = w.proj('app'); w.log('yes', one(a, T, 'a1', 'Yes')); const dir = appFiles(w), bad = path.join(dir, 'local-agent-mode-sessions/o/u/local_9/.claude/projects/-sessions-calm-owl/z.jsonl'), stat = fs.statSync; await w.load(); fs.writeFileSync(bad, '{}\n');
  fs.statSync = (f, ...r) => { if (f === bad) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return stat(f, ...r); };
  try { await served(w, async ask => { await ask('/appfiles', { on: true }); const d = await ask('/data?now=1'); assert.equal(d.error, undefined); assert.equal(d.count, 3); assert.equal(w.core.unreadable, 1); }, { appDir: dir }); } finally { fs.statSync = stat; }
  await served(w, async ask => { w.core.load = async () => { throw new Error('broken'); }; assert.equal((await ask('/data?now=1')).error, 'broken'); assert.equal((await ask('/appfiles', { on: false })).ok, true); assert.equal(w.daily.settings().appFiles, false); }, { appDir: dir });
});

test('trims and tools name the project they work on, and Cowork has none', async () => {
  const w = world(), a = w.proj('app'); w.log('yes', one(a, T - 9e5, 'a1', 'Yes')); const dir = appFiles(w); await w.load();
  await served(w, async ask => {
    await ask('/appfiles', { on: true }); const d = await ask('/data?now=1'); assert.equal(d.session.project, 'Cowork (Claude app)'); assert.deepEqual(d.edits, { session: 'yes', project: 'app' }, 'the newest session with a folder');
    assert.equal((await ask('/data?session=cw')).edits.session, 'cw', 'a picked one stays picked'); assert.equal((await ask('/suggest?session=cw')).noFolder, true); assert.equal((await ask('/tools?session=cw')).noFolder, true); assert.deepEqual(await ask('/replay?session=cw'), { none: true });
    for (const [u, v] of [['/limits/preview', { id: 'idle', value: 60 }], ['/habits/preview', { ids: [require('../src/core/habits').HABITS[0].id] }], ['/check', { claude: true }], ['/tickets/move', { ticket: 'A-1', to: require('../src/core/tickets').PLACES[0] }]]) { assert.match((await ask(u, { session: 'cw', ...v })).error, /has no project folder/, u); assert.match((await ask(u, v)).error, /isn’t valid/, 'a change has to say which session it’s for'); }
  }, { appDir: dir });
});

test('only the app’s standard title is passed over, and hidden direction marks are left out', () => {
  const { tidy } = require('../src/core/app'); assert.equal(tidy('Local session (from a project)'), ''); assert.equal(tidy('Local session storage bug'), 'Local session storage bug'); assert.equal(tidy('a\u202egnp.exe\n b'), 'agnp.exe b');
});

test('the app’s files are looked for where each system keeps them, and missing ones are no problem', () => {
  assert.equal(appDir('/h', {}, 'darwin'), path.join('/h', 'Library', 'Application Support', 'Claude')); assert.equal(appDir('/h', {}, 'linux'), path.join('/h', '.config', 'Claude')); assert.equal(appDir('/h', { APPDATA: '/r' }, 'win32'), path.join('/r', 'Claude'));
  const none = new App('/nowhere/at/all'); assert.equal(none.found(), false); assert.deepEqual([...none.read().titles], []); assert.deepEqual(none.read().dirs, []);
});

test('the page says which version it is, also while stopped, and when a newer one is installed', async () => {
  const w = world(), a = w.proj('app'), v = require('../src/core/version'), dir = (n, x) => { const d = path.join(w.base, 'copies', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'version.js'), `const VERSION = '${x}';\n`); return d; }; w.log('a1', one(a, T, 'a1', 'One')); await w.load();
  const server = page.create({ ...on(w), key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`, html = async () => (await fetch(at + '/')).text();
  try { assert.ok((await html()).includes(`Version ${v.VERSION}<`)); server.pause(); assert.ok((await html()).includes(`Version ${v.VERSION}<`)); assert.ok(!(await html()).includes('{{')); } finally { server.close(); server.closeAllConnections(); }
  await served(w, async ask => {
    const see = async () => { const d = await ask('/data'); assert.equal(d.version, v.VERSION); return d.update && d.update.version; }; assert.equal(await see(), null);
    const older = dir('older', '0.9.1'), next = dir('next', '99.0.0'), last = dir('last', '99.1.0');
    v.noteInstalled(w.home, older); assert.equal(await see(), null); v.noteInstalled(w.home, last); assert.equal(await see(), '99.1.0'); v.noteInstalled(w.home, next); v.noteInstalled(w.home); assert.equal(await see(), '99.1.0', 'an older copy doesn’t hide a newer one');
    fs.rmSync(last, { recursive: true }); assert.equal(await see(), null, 'one that was removed doesn’t count'); v.noteInstalled(w.home, next); assert.equal(await see(), '99.0.0');
    v.noteInstalled(w.home, dir('../tot/collector/core', '99.5.0')); assert.equal(await see(), '99.0.0', 'the scheduler’s copy isn’t what’s installed');
    const link = path.join(w.base, 'link'); fs.symlinkSync(w.home, link, 'junction'); v.noteInstalled(link, path.join(w.home, 'collector', 'core')); assert.equal(await see(), '99.0.0', 'also when the folder is reached through a link');
    // The icon is named only when it opens the newer one.
    const icon = path.join(w.base, 'icon'), core = '../tot/shortcut/core-aaaaaaaaaaaa'; fs.writeFileSync(icon, ''); w.daily.set({ shortcut: { file: icon } }); dir(core, '0.9.1'); fs.writeFileSync(path.join(w.home, 'shortcut', 'open.js'), 'require("./core-aaaaaaaaaaaa/shortcut")'); assert.equal((await ask('/data')).update.icon, false); dir(core, '99.0.0'); assert.equal((await ask('/data')).update.icon, true);
    fs.writeFileSync(path.join(w.home, 'installed.json'), '{'); assert.equal(await see(), null);
  });
});

test('the page still hears of a Claude project’s later work', async () => {
  const w = world(), a = w.proj('app'); w.log('mine', one(a, T, 'a1', 'Mine')); w.log('theirs', [say(a, T + 6e4, 'Theirs', { projectsSession: true }), rep(a, T + 61e3, 'a2', 1000, 10)]); await w.load();
  await served(w, async ask => { const d = await ask('/data'); assert.equal(d.session.id, 'mine'); assert.equal(d.newer.last, T + 61e3); assert.equal(d.update, null); });
});
