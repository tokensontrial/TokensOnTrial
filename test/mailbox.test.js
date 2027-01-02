'use strict';
// Online chats count their own tokens, leave the counts in a private repository, and this computer fetches them.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Mailbox, clean, findMailbox, MARK, RUNS } = require('../src/core/mailbox'), collect = require('../src/core/collect'), online = require('../src/core/online'), page = require('../src/core/page'), { main } = require('../src/core/cli');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), wait = ms => new Promise(r => setTimeout(r, ms));
const base0 = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-mail-')));
const A = 'session_01Aaaaaaaaaa', B = 'session_01Bbbbbbbbbb', T = Date.parse('2027-01-01T10:00:00Z');
function place(base, name) { const home = path.join(base, name, 'tot'), dir = path.join(base, name, '.claude'), core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); return { home, dir, core, daily, box: new Mailbox({ core, daily, every: 0 }) }; }
async function setup() { const base = base0(), repo = path.join(base, 'box.git'); git(base, 'init', '-q', '--bare', '-b', 'main', repo); const pc = place(base, 'pc'); await pc.box.connect(repo); return { base, repo, pc }; }
// A report as Claude Code sends it, with things in it that must never get out.
const event = (o = {}) => ({ timeUnixNano: '1', body: { stringValue: 'claude_code.api_request' }, attributes: Object.entries({ 'event.name': 'api_request', 'event.timestamp': new Date(o.at || T).toISOString(), 'event.sequence': o.seq || 1, 'session.id': 'inner', 'ccr.session.id': (o.chat || A).replace('session_', 'cse_'), 'prompt.id': o.run || 'prompt-0001', 'user.email': 'private@example.com', model: 'secret-model', cost_usd: 1.5, duration_ms: 2000, input_tokens: 3, cache_creation_tokens: String(o.fresh || 97), cache_read_tokens: o.read || 1000, output_tokens: o.written || 50, ...o.more }).map(([key, v]) => ({ key, value: typeof v === 'number' ? Number.isInteger(v) ? { intValue: v } : { doubleValue: v } : { stringValue: v } })) });
const report = (...e) => ({ resourceLogs: [{ resource: { attributes: [] }, scopeLogs: [{ logRecords: e }] }] });
async function counter(home, send, o = {}) {
  const s = collect.create({ home, id: A, send, gap: 30, settle: 10, ...o }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); const at = `http://127.0.0.1:${s.address().port}`;
  return { s, at, post: (where, v, h = {}) => fetch(at + where, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(v || {}) }), close: () => { s.close(); s.closeAllConnections(); } };
}

test('a chat’s reports become counts per run, and reach this computer', async () => {
  const s = await setup(), chat = place(s.base, 'chat'), c = await counter(chat.home, make => chat.box.leave(s.repo, make));
  collect.noteNames(chat.home, 'Thread title: "Plan the &quot;beds&quot;"\nProject: "Garden" (id: `chan_1`)\nMy secret plan', A);
  try {
    await c.post('/v1/logs', report(event(), event({ seq: 2, at: T + 9000 }), event({ seq: 3, at: T + 6e4, run: 'prompt-0002', read: 5000 }), event({ seq: 4, more: { 'event.name': 'user_prompt', prompt: 'My secret plan' } })));
    await c.post('/v1/logs', report(event({ seq: 2, at: T + 9000 }))); await c.post('/v1/logs', report(event({ seq: 9, chat: B })));
    await c.post('/done'); for (let i = 0; i < 100; i++) { await wait(50); if (!c.s.state().changed) break; } assert.equal(c.s.state().error, null);
  } finally { c.close(); }
  const text = git(s.repo, 'show', `main:chats/${A}.json`), v = JSON.parse(text); const part = v.runs[0].part; assert.match(part, /^[a-f0-9]{10}$/); for (const r of v.runs) { assert.equal(r.part, part); delete r.part; }
  assert.deepEqual(v, { version: 1, id: A, kind: 'task', project: 'Garden', name: 'Plan the "beds"', runs: [{ id: 'prompt-0001', at: T - 2000, end: T + 9000, steps: 2, fresh: 200, read: 2000, written: 100, done: true }, { id: 'prompt-0002', at: T + 58000, end: T + 6e4, steps: 1, fresh: 100, read: 5000, written: 50, done: true }] });
  assert.doesNotMatch(text, /secret|example\.com|cost/); assert.doesNotMatch(fs.readFileSync(path.join(chat.home, 'this-chat.json'), 'utf8') + fs.readFileSync(path.join(chat.home, 'this-chat-name.json'), 'utf8'), /secret|example\.com/);
  assert.equal(await s.pc.box.pull(true), true); const p = online.show(s.pc.home, T + 7e4, s.pc.box.chats())[0]; assert.deepEqual([p.name, p.total, p.tasks, p.runs.length, p.runs[0].total], ['Garden', 7450, 7450, 2, 5150]);
});

test('two chats at once both get through, and a workspace made anew goes on from what was sent', async () => {
  const s = await setup(), make = (id, runs) => () => ({ version: 1, id, kind: 'task', project: 'Garden', name: id, runs }), run = (id, n) => ({ id, at: T, end: T + n, steps: 1, fresh: n, read: 0, written: 0, done: true });
  assert.deepEqual(await Promise.all([place(s.base, 'a').box.leave(s.repo, make(A, [run('prompt-0001', 5), run('prompt-0002', 7)])), place(s.base, 'b').box.leave(s.repo, make(B, [run('prompt-0001', 9)]))]), [true, true]);
  const anew = place(s.base, 'a2'), c = await counter(anew.home, m => anew.box.leave(s.repo, m));
  try { await c.post('/v1/logs', report(event({ run: 'prompt-0002' }), event({ seq: 2, run: 'prompt-0003' }))); await c.s.go(); await c.s.go(); assert.equal(c.s.state().error, null); } finally { c.close(); }
  const again = await counter(anew.home, m => anew.box.leave(s.repo, m)); try { await again.post('/v1/logs', report(event({ seq: 7, run: 'prompt-0003' }))); await again.s.go(); } finally { again.close(); }
  await s.pc.box.pull(true); const a = s.pc.box.chats().find(x => x.id === A); assert.deepEqual(a.runs.map(r => [r.id, r.steps, r.fresh]).sort(), [['prompt-0001', 1, 5], ['prompt-0002', 2, 107], ['prompt-0003', 2, 200]]); assert.equal(a.name, A, 'the name it had stays'); assert.equal(s.pc.box.chats().length, 2);
});

test('closing the mailbox stops the sending, and a public repository is refused on both sides', async () => {
  const s = await setup(), chat = place(s.base, 'chat'), make = () => ({ version: 1, id: A, kind: 'task', project: null, name: null, runs: [] });
  const say = (b, status, v) => { b.ask = async () => ({ status, json: async () => v }); };
  for (const b of [s.pc.box, chat.box]) { say(b, 200, { private: false }); await assert.rejects(b.check('https://github.com/me/data'), /public/); say(b, 403); await assert.rejects(b.check('http://local@127.0.0.1:99/git/me/data'), /couldn’t be asked/); say(b, 404); await b.check('https://github.com/me/data'); say(b, 200, { private: true }); await b.check('git@github.com:me/data.git'); }
  chat.box.sure = null; say(chat.box, 200, { private: false }); await assert.rejects(chat.box.leave('https://github.com/me/data', make), /public/); assert.ok(!fs.existsSync(chat.box.clone));
  assert.equal(await chat.box.leave(s.repo, make), true); assert.deepEqual(await s.pc.box.disconnect(), { told: true, error: null, missed: null }); assert.equal(s.pc.box.status(), null); assert.equal(await chat.box.leave(s.repo, make), false);
  const other = path.join(s.base, 'other'); git(s.base, 'init', '-q', '-b', 'main', other); fs.writeFileSync(path.join(other, 'app.js'), 'x'); git(other, 'add', '-A'); git(other, '-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-qm', 'x'); await assert.rejects(s.pc.box.connect(other), /other files/);
});

test('what comes from the repository is checked, and a problem there is shown and changes nothing', async () => {
  const run = { id: 'prompt-0001', at: 1, end: 2, steps: 1, fresh: 1, read: 2, written: 3, done: true }, good = { version: 1, id: A, kind: 'chat', project: 'p\u0007\u202e', name: '', runs: [{ ...run, text: 'x' }], extra: 1 };
  assert.deepEqual(clean(good), { version: 1, id: A, kind: 'chat', project: 'p', name: null, runs: [run] });
  for (const bad of [null, { ...good, id: '../../x-and-more' }, { ...good, version: 2 }, { ...good, kind: 'x' }, { ...good, runs: [{ ...run, read: -1 }] }, { ...good, runs: [run, run] }, { ...good, runs: [{ ...run, end: 0 }] }, { ...good, runs: {} }]) assert.equal(clean(bad), null);
  const s = await setup(), c = place(s.base, 'c'); await c.box.leave(s.repo, () => ({ version: 1, id: A, kind: 'chat', project: 'Garden', name: null, runs: [run] })); await s.pc.box.pull(true); fs.renameSync(s.repo, s.repo + '-gone');
  assert.equal(await s.pc.box.pull(true), false); assert.ok(s.pc.box.status().error); assert.equal(s.pc.box.chats().length, 1);
});

test('a total that was handed over and the runs after it are never counted twice', () => {
  const home = base0(), now = T + 36e5, run = (id, at, n) => ({ id, at, end: at + 1000, steps: 1, fresh: n, read: 0, written: 0, done: true }), chat = (id, kind, name, runs) => ({ version: 1, id, kind, project: 'Garden project', name, runs });
  online.add(home, { project: 'Garden', lookedUp: new Date(T).toISOString(), items: [{ id: A, kind: 'chat', name: 'Project chat', tokens: 1000 }, { id: B, kind: 'task', name: 'Old name', tokens: 10 }] }, now);
  const [p, ...rest] = online.show(home, now, [chat(A, 'task', null, [run('prompt-0001', T - 5000, 400), run('prompt-0002', T + 5000, 30)]), chat(B, 'task', 'New name', [run('prompt-0003', T - 5000, 50)]), chat('session_01Cccccc', 'task', 'Third', [run('prompt-0004', T + 9000, 7)])]);
  assert.equal(rest.length, 0, 'one project, also when its name is longer'); assert.deepEqual([p.name, p.chat, p.tasks, p.total], ['Garden', 1030, 57, 1087]); assert.deepEqual(p.list.map(t => t.name), ['New name', 'Third']); assert.equal(p.runs[0].name, 'Third'); assert.equal(online.show(home, now)[0].total, 1010);
  online.add(home, { project: 'Garden', lookedUp: new Date(T + 20000).toISOString(), items: [{ id: B, kind: 'task', name: 'Old name', tokens: 60 }] }, now); assert.equal(online.show(home, now, [chat(A, 'chat', null, [run('prompt-0002', T + 5000, 30)])])[0].total, 1090, 'looking up one chat leaves the others’ times alone');
});

test('names come only from the front of the first message, and a very long chat stays short', () => {
  assert.deepEqual(collect.namesIn('<project id="chan_1" name="Garden" type="project"><message>hi</message>'), { kind: 'chat', project: 'Garden', name: null });
  assert.deepEqual(collect.namesIn('<project id="chan_1" name="Garden" type="project"><thread ts="cmsg_1">'), { kind: 'task', project: 'Garden', name: null }); assert.deepEqual(collect.namesIn('just a message'), { kind: 'task', project: null, name: null });
  const home = base0(); collect.noteNames(home, 'Thread title: "First"\nProject: "Garden" (id: `chan_1`)', A); collect.noteNames(home, 'Thread title: "Second"\nProject: "Other" (id: `chan_1`)', A); assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'this-chat-name.json'), 'utf8')).name, 'First');
  collect.noteNames(home, 'hello', B); collect.noteNames(home, 'Thread title: "private"\nProject: "Other" (id: `chan_1`)', B); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'this-chat-name.json'), 'utf8')), { id: B, at: JSON.parse(fs.readFileSync(path.join(home, 'this-chat-name.json'), 'utf8')).at, kind: 'task', project: null, name: null }); assert.equal(collect.namesIn('<project id="7" name="Secret">\nThread title: "private"').name, null);
  const many = Array.from({ length: RUNS + 40 }, (_, i) => ({ id: 'prompt-' + String(i).padStart(5, '0'), at: i, end: i, steps: 1, fresh: 1, read: 1, written: 1, done: true })), l = collect.short(many); assert.equal(l.length, RUNS); assert.equal(l.reduce((n, r) => n + r.fresh, 0), many.length); assert.equal(collect.short([...l, { ...many[0], id: 'prompt-later', end: 1e6 }]).reduce((n, r) => n + r.steps, 0), many.length + 1);
});

test('only the workspace itself can report, and nothing starts without the mailbox or on a computer', async () => {
  const base = base0(), c = await counter(path.join(base, 'x'), async () => true); try { assert.equal((await c.post('/v1/logs', report(event()), { Origin: 'https://evil.example' })).status, 403); assert.equal(c.s.state().runs.length, 0); await c.post('/v1/logs', 'junk'); await c.post('/v1/logs', { resourceLogs: [null, { scopeLogs: [{ logRecords: [{}] }] }] }); assert.equal(c.s.state().runs.length, 0); } finally { c.close(); }
  assert.equal(collect.isOnline({}), false); assert.equal(collect.isOnline({ CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Aaaaaa' }), true); assert.equal(findMailbox([base]), null);
  const home = path.join(base, 'pc'), env = { ...process.env, HOME: home, USERPROFILE: home }; delete env.CLAUDE_CODE_REMOTE; fs.mkdirSync(home); const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'plugin', 'scripts', 'tot.js'), 'said'], { env, input: '{"prompt":"x"}', encoding: 'utf8' }); assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']); assert.deepEqual(fs.readdirSync(home), []);
});

test('the command shows what would be sent before it connects, and the page gets the runs', async () => {
  const base = base0(), repo = path.join(base, 'box.git'), pc = place(base, 'pc'), opts = { dir: pc.dir, historyDir: path.join(pc.home, 'history') }; git(base, 'init', '-q', '--bare', '-b', 'main', repo); let said; const run = async (...a) => { await main(a, { ...opts, print: s => { said = JSON.parse(s); } }); return said; };
  const first = await run('online', 'connect', '--repo', repo); assert.equal(first.connected, false); assert.ok(clean(first.eachChatSends)); assert.throws(() => git(repo, 'rev-parse', 'main')); await assert.rejects(run('online', 'connect', '--repo', repo, '--code', 'nope'), /different/);
  assert.equal((await run('online', 'connect', '--repo', repo, '--code', first.code)).connected, true); assert.equal(git(repo, 'ls-tree', '--name-only', 'main'), 'README.md\n' + MARK);
  const now = Date.now(); await place(base, 'c').box.leave(repo, () => ({ version: 1, id: A, kind: 'task', project: 'Garden', name: 'Beans', runs: [{ id: 'prompt-0001', at: now - 9000, end: now - 1000, steps: 2, fresh: 5, read: 6, written: 7, done: false }] }));
  assert.equal((await run('online', 'fetch')).projects[0].total, 18);
  const server = page.create({ core: pc.core, daily: pc.daily, key: 'k' }), url = `http://127.0.0.1:${await page.listen(server, 0)}/data`;
  try { const d = await (await fetch(url, { headers: { 'X-Page-Key': 'k' } })).json(); assert.equal(d.mailbox.repo, repo); assert.deepEqual([d.online[0].runs[0].name, d.online[0].runs[0].state, d.online[0].runs[0].total], ['Beans', 'working', 18]); } finally { server.close(); server.closeAllConnections(); }
  await run('online', 'clear'); assert.deepEqual((await run('online')).projects, []); await run('online', 'disconnect'); assert.equal((await run('online')).mailbox, null);
});

test('an address that can’t be asked about is refused, and a yes isn’t asked for again at once', async () => {
  const s = await setup(), b = s.pc.box; let asked = 0; b.ask = async () => { asked++; return { status: 200, json: async () => ({ private: false }) }; };
  for (const a of ['https://github.com:443/me/data', 'https://github.com//me/data', 'https://github.com./me/data', 'https://github.com/me/data.git//', 'git@github.com:/me/data', 'ssh://git@github.com:22/me/data.git', 'ssh://git@ssh.github.com:443/me/data.git', 'https://gitlab.com/me/public', 'https://evil.example/github.com/me/data', 'https://github.com/me/..', 'https://github.com/me/data.wiki.git', 'git@github.com:me/data.wiki', 'https://github.com/me/data.', 'https://github.com/me/data?x', 'file:///tmp/x', 'me/data']) await assert.rejects(b.check(a), /Only a GitHub/, a);
  assert.equal(asked, 0); for (const a of ['https://github.com/me/data', 'https://GitHub.com/me/my.data.git/', 'git@github.com:me/data.git', 'ssh://git@github.com/me/data', 'http://local_proxy@127.0.0.1:4100/git/me/data']) await assert.rejects(b.check(a), /public/, a); assert.equal(asked, 5);
  b.ask = async () => { asked++; return { status: 404 }; }; await b.check('https://github.com/me/data'); await b.check('https://github.com/me/data'); assert.equal(asked, 6);
});

test('a push that is refused is never taken for sent, and an emptied repository is filled again', async () => {
  const base = base0(), repo = path.join(base, 'box.git'), pc = place(base, 'pc'), hook = path.join(repo, 'hooks', 'pre-receive'), run = { id: 'prompt-0001', at: 1, end: 2, steps: 1, fresh: 1, read: 2, written: 3, done: true }, make = () => ({ version: 1, id: A, kind: 'task', project: 'Garden', name: 'Beans', runs: [run] });
  git(base, 'init', '-q', '--bare', '-b', 'main', repo); fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  for (let i = 0; i < 2; i++) { await assert.rejects(pc.box.connect(repo), /rejected|declined/); assert.equal(pc.box.status(), null); } fs.rmSync(hook);
  await pc.box.connect(repo); const c = place(base, 'c'); assert.equal(await c.box.leave(repo, make), true); await pc.box.pull(true); git(repo, 'update-ref', '-d', 'refs/heads/main');
  assert.equal(await c.box.leave(repo, make), false); assert.equal(await pc.box.pull(true), false); assert.match(pc.box.status().error, /Connect it again/); assert.equal(pc.box.chats().length, 1);
  await pc.box.connect(repo); assert.equal(await c.box.leave(repo, make), true); assert.equal(JSON.parse(git(repo, 'show', `main:chats/${A}.json`)).id, A);
  fs.writeFileSync(path.join(pc.box.clone, '.git', 'index.lock'), ''); assert.equal(await pc.box.pull(true), true);
  await pc.box.disconnect(); await pc.box.connect(repo); assert.equal(pc.box.chats().length, 1); fs.renameSync(repo, repo + '-gone'); const d = await pc.box.disconnect(); assert.equal(d.told, false); assert.ok(d.error); assert.equal(pc.box.status(), null);
});

test('events that start from 1 again, odd ones, and late ones are counted right', async () => {
  const base = base0(), sent = []; let slow = 0; const c = await counter(path.join(base, 'x'), async make => { const v = make(() => null); await wait(slow); sent.push(v); return true; }, { gap: 60e3 }), now = Date.now();
  const odd = { ...event(), attributes: {} }, until = async f => { for (let i = 0; i < 100 && !f(); i++) await wait(20); assert.ok(f()); };
  try {
    slow = 200; await c.post('/v1/logs', report(odd, event({ at: now - 9000 }), event({ at: 5000, seq: 2 }), event({ at: now - 8000, run: 'prompt-0002' }))); await wait(60); await c.post('/done'); await until(() => sent.length === 2);
    assert.deepEqual(sent[1].runs.map(r => [r.id, r.steps, r.done]), [['prompt-0001', 1, true], ['prompt-0002', 1, true]]);
    await c.post('/v1/logs', report(event({ at: now - 7000, seq: 3, run: 'prompt-0002' }))); assert.deepEqual(c.s.state().runs.map(r => [r.steps, r.done]), [[1, true], [2, true]], 'a late one doesn’t open it again');
  } finally { c.close(); }
});

test('a workspace put back to an earlier state never counts twice or lowers the counts', async () => {
  const base = base0(), home = path.join(base, 'x'), file = path.join(home, 'this-chat.json'); let box = null; const send = async make => { box = clean(make(() => box)); assert.ok(box); return true; }, total = () => require('../src/core/mailbox').whole(box.runs).reduce((n, r) => n + r.steps, 0);
  const go = async (...e) => { const c = await counter(home, send, { gap: 60e3, settle: 60e3 }); try { await c.post('/v1/logs', report(...e)); const early = fs.readFileSync(file); await c.s.go(); return early; } finally { c.close(); } };
  collect.noteNames(home, '<project id="chan_1" name="Garden">\nThread title: "private"', A);
  const early = await go(event(), event({ seq: 2, at: T + 1 })); assert.equal(total(), 2); assert.deepEqual([box.kind, box.project, box.name], ['chat', 'Garden', null]);
  fs.writeFileSync(file, early); await go(event({ seq: 3, at: T + 2 })); assert.equal(total(), 3, 'put back to before the first sending');
  const older = fs.readFileSync(file); await go(event({ seq: 4, at: T + 3 })); fs.writeFileSync(file, older); await go(event({ seq: 5, at: T + 4 })); assert.equal(total(), 5, 'both sides went on with the same run');
  fs.rmSync(home, { recursive: true }); collect.noteNames(home, 'Thread title: "private"\nProject: "Secret" (id: `chan_2`)', A); await go(event({ seq: 6, at: T + 5 })); assert.equal(total(), 6); assert.equal(box.project, 'Garden');
  const many = Array.from({ length: 1500 }, (_, i) => event({ seq: i, at: T + i * 1000, run: 'prompt-' + String(i).padStart(5, '0') })); await go(...many); const was = fs.readFileSync(file); await go(event({ seq: 9000, at: T + 9e6 })); fs.writeFileSync(file, was); await go(event({ seq: 9001, at: T + 9e6 + 1 })); assert.equal(total(), 1508); assert.equal(box.runs.length, 1507);
  const run = (part, i) => ({ id: 'prompt-' + i, part, at: i, end: i, steps: 1, fresh: 1, read: 0, written: 0, done: true }), big = collect.merge(Array.from({ length: RUNS }, (_, i) => run('aaaa', i)), [run('bbbb', 9001), run('cccc', 9002)]); assert.equal(big.length, RUNS); assert.equal(big.reduce((n, r) => n + r.steps, 0), RUNS + 2);
});

test('closing the mailbox keeps unsent counts, and a broken copy is made anew', async () => {
  const s = await setup(), chat = place(s.base, 'chat'); await s.pc.box.disconnect(); const c = await counter(chat.home, m => chat.box.leave(s.repo, m), { gap: 60e3, settle: 60e3 });
  try { await c.post('/v1/logs', report(event())); await c.s.go(); assert.equal(c.s.state().changed, true); await s.pc.box.connect(s.repo); await c.s.go(); assert.equal(c.s.state().changed, false); } finally { c.close(); }
  for (const f of ['refs/heads/main.lock', 'refs/remotes/origin/main.lock', 'index']) { fs.writeFileSync(path.join(chat.box.clone, '.git', f), ''); assert.equal(await chat.box.leave(s.repo, () => ({ version: 1, id: B, kind: 'chat', project: f, name: null, runs: [] })), true, f); }
  fs.writeFileSync(s.pc.box.lock, String(process.pid)); setTimeout(() => fs.rmSync(s.pc.box.lock), 700); assert.equal((await s.pc.box.disconnect()).told, true); assert.equal(await chat.box.leave(s.repo, () => null), false);
});

test('disconnecting brings the newest counts in first, or says that it couldn’t', async () => {
  const s = await setup(), chat = place(s.base, 'chat'), make = n => () => ({ version: 1, id: A, kind: 'task', project: 'Garden', name: 'Beans', runs: [{ id: 'prompt-0001', part: 'aaaa', at: 1, end: 2, steps: n, fresh: n, read: 0, written: 0, done: true }] });
  await chat.box.leave(s.repo, make(3)); assert.deepEqual(await s.pc.box.disconnect(), { told: true, error: null, missed: null }); assert.equal(s.pc.box.chats()[0].runs[0].steps, 3);
  await s.pc.box.connect(s.repo); fs.renameSync(s.repo, s.repo + '-gone'); const d = await s.pc.box.disconnect(); assert.equal(d.told, false); assert.ok(d.missed);
});

test('a git server that never answers doesn’t hold things up', { skip: process.platform === 'win32' }, async () => {
  const s = await setup(), seen = new Set(), server = require('net').createServer(c => { seen.add(c); c.on('error', () => {}); }); await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  s.pc.box.gitLimit = 500; const t = Date.now();
  try { await assert.rejects(s.pc.box.git(['ls-remote', `http://127.0.0.1:${server.address().port}/x.git`], { cwd: s.base }), /no answer in time/); assert.ok(Date.now() - t < 5000); } finally { for (const c of seen) c.destroy(); server.close(); }
});
