'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { runsOf, sessionsOf, helpersOf, PARTS } = require('../src/core/runs');

// One session of three runs: a plain one, one with a tool and a helper, and one still going.
function build() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-page-')), dir = path.join(base, '.claude'), root = path.join(base, 'recipe-box'), logs = path.join(dir, 'projects', 'recipe-box');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true }); fs.mkdirSync(path.join(logs, 'main', 'subagents'), { recursive: true });
  const t0 = Date.now() - 6e5, at = s => new Date(t0 + s * 1000).toISOString();
  const user = (s, content, more) => ({ type: 'user', cwd: root, timestamp: at(s), uuid: 'u' + s, message: { role: 'user', content }, ...more });
  const step = (s, id, input, read, write, output, stop = 'end_turn') => ({ type: 'assistant', cwd: root, timestamp: at(s), message: { id, model: 'claude-opus-5-6', stop_reason: stop, usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output }, content: [{ type: 'text', text: 'ok' }] } });
  const result = s => user(s, [{ type: 'tool_result', tool_use_id: 'x', content: 'file text' }], { promptId: 'p2' });
  const write = (f, rows) => fs.writeFileSync(path.join(logs, f), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  write('main.jsonl', [
    user(0, 'Hello <b>there</b>', { promptId: 'p1' }), step(2, 'a1', 0, 0, 30000, 100),
    user(60, '<command-name>/model</command-name>', { promptId: 'px' }), user(61, '<local-command-stdout>Set</local-command-stdout>', { promptId: 'px' }),
    user(100, 'Fix the search page', { promptId: 'p2' }), user(100, 'skill text', { isMeta: true, promptId: 'p2' }),
    step(102, 'b1', 0, 30000, 1000, 500, 'tool_use'), result(110), step(112, 'b2', 0, 31000, 4000, 200),
    user(200, 'Now add a test', { promptId: 'p3' }), step(202, 'c1', 0, 35000, 400, 50, 'tool_use')]);
  write(path.join('main', 'subagents', 'agent-1.jsonl'), [user(103, 'Look for the search code', { isSidechain: true }), step(105, 'h1', 0, 0, 9000, 1000), step(107, 'h2', 0, 9000, 500, 500)]);
  const home = path.join(base, 'tot'), core = new Core({ dir, historyDir: path.join(home, 'history') });
  return { base, dir, home, core, daily: new Daily(home), write, user, step };
}
const pick = r => PARTS.map(p => r[p]);

test('a run is one message and everything until Claude finishes', async () => {
  const s = build(); await s.core.load();
  const [one] = sessionsOf(s.core.projects), runs = runsOf(one.session, helpersOf(s.core.projects, one.id));
  assert.equal(one.id, 'main'); assert.equal(one.name, 'Hello <b>there</b>');
  assert.deepEqual(runs.map(r => r.text), ['Hello <b>there</b>', 'Fix the search page', 'Now add a test']);
  assert.deepEqual(pick(runs[0]), [30000, 0, 0, 100, 0]);
  // b1 sends 31,000: 30,000 startup, 100 already said, 900 new. b2 sends 35,000: 1,500 more was already there.
  assert.deepEqual(pick(runs[1]), [60000, 100 + 1500, 900 + 3500, 700, 20000]);
  assert.equal(runs[1].total, 31000 + 35000 + 700 + 20000); assert.equal(runs[1].helperCount, 1); assert.equal(runs[1].steps, 2);
  assert.deepEqual(runs.map(r => r.working), [false, false, true]);
  assert.ok(runs[1].cost > 0);
});

test('a conversation that had to be cached again still counts as re-reading', async () => {
  const s = build(); s.write('cold.jsonl', [s.user(0, 'a'), s.step(1, 'k1', 0, 0, 20000, 1000), s.user(500, 'b'), s.step(501, 'k2', 0, 0, 22000, 10)]);
  await s.core.load(); const one = sessionsOf(s.core.projects).find(x => x.id === 'cold');
  assert.deepEqual(pick(runsOf(one.session)[1]), [20000, 1000, 1000, 10, 0]);
});

test('the switches hide one session or all of them, and keep the other settings', async () => {
  const s = build(); s.daily.set({ historyDays: 90 }); await s.core.load();
  const see = () => page.report(s, '').session;
  assert.equal(see().runs.length, 3); assert.equal(see().runs[0].text, 'Now add a test');
  page.setBreakdown(s.daily, { session: 'main', on: false }); assert.equal(see().runs, null); assert.equal(see().on, false);
  page.setBreakdown(s.daily, { session: 'main', on: true }); page.setBreakdown(s.daily, { on: false }); assert.equal(see().runs, null); assert.equal(see().on, true);
  page.setBreakdown(s.daily, { on: true }); assert.equal(see().runs.length, 3);
  assert.equal(s.daily.settings().historyDays, 90);
});

test('no logs yet gives an empty page, not an error', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-none-')), core = new Core({ dir: path.join(base, 'x'), historyDir: path.join(base, 'tot', 'history') });
  await core.load(); assert.deepEqual(page.report({ core, daily: new Daily(path.join(base, 'tot')) }, ''), { every: true, projects: [], sessions: [], session: null, stack: [] });
});

test('only this computer, with the key and the right name, gets an answer', async () => {
  const s = build(), server = page.create({ ...s, key: 'secret' }), port = await page.listen(server, 0);
  const ask = (where, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, path: where, method, headers }, res => { let t = ''; res.on('data', c => t += c); res.on('end', () => ok({ code: res.statusCode, text: t, headers: res.headers })); }); r.on('error', no); r.end(body); });
  const k = { 'X-Page-Key': 'secret' };
  try {
    assert.equal(server.address().address, '127.0.0.1');
    assert.equal((await ask('/')).code, 200);
    for (const f of ['/tot-logo.svg', '/tot-icon.svg']) { const r = await ask(f); assert.equal(r.code, 200); assert.match(r.headers['content-type'], /^image\/svg\+xml/); }
    assert.equal((await ask('/data')).code, 403);
    assert.equal((await ask('/data', { headers: { 'X-Page-Key': 'wrong!' } })).code, 403);
    assert.equal((await ask('/data', { headers: { ...k, Host: 'evil.example' } })).code, 403);
    assert.equal((await ask('/switch', { method: 'POST', body: '{"on":false}' })).code, 403);
    assert.equal((await ask('/../cli.js', { headers: k })).code, 404);
    const d = await ask('/data?session=main', { headers: k });
    assert.equal(JSON.parse(d.text).session.runs.length, 3); assert.equal(d.headers['access-control-allow-origin'], undefined);
    assert.equal((await ask('/switch', { method: 'POST', headers: k, body: '{"session":"../x","on":false}' })).code, 400);
    assert.equal((await ask('/switch', { method: 'POST', headers: k, body: 'null' })).code, 400);
    assert.equal((await ask('/switch', { method: 'POST', headers: k, body: '{"on":false}' })).code, 200);
    assert.equal(JSON.parse((await ask('/data', { headers: k })).text).session.runs, null);
  } finally { server.close(); server.closeAllConnections(); }
});

test('the page opens once, is found again, and stops', async () => {
  const s = build();
  try {
    const a = await page.start({ home: s.home, dir: s.dir, open: false }), b = await page.start({ home: s.home, dir: s.dir, open: false });
    assert.match(a.link, /^http:\/\/127\.0\.0\.1:\d+\/#[\w-]{24}$/); assert.equal(a.link, b.link);
  } finally { assert.equal(await page.stop(s.home), true); }
  await new Promise(r => setTimeout(r, 200)); assert.equal(await page.stop(s.home), false);
});

test('every screen shares one set of colors and one font', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f)), vars = f => Object.fromEntries([...String(read(f)).matchAll(/(--[\w-]+): ([^;]+);/g)].map(m => [m[1], m[2]]));
  // The desktop app lives on its own branch, so its files are compared only where they exist.
  if (fs.existsSync(path.join(__dirname, '../src/app'))) {
    const look = vars('core/look/look.css'); for (const [k, v] of Object.entries(vars('app/ui/app.css'))) assert.equal(look[k], v, k);
    assert.ok(read('core/look/manrope.woff2').equals(read('app/ui/manrope.woff2')));
  }
  assert.ok(!/#[0-9a-f]{3,6}\b(?![^{]*\{)|font-family/i.test(String(read('core/page/page.css'))), 'the page adds no colors or fonts of its own');
});

test('a session the Claude app started shows the person’s words, or a plain label, never its markup', async () => {
  const { readLog } = require('../src/core/adapters/claude-code'), said = async text => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-said-')), 'a.jsonl'), at = new Date().toISOString();
    fs.writeFileSync(f, [{ type: 'user', timestamp: at, message: { role: 'user', content: text } }, { type: 'assistant', timestamp: at, message: { id: 'a', model: 'claude-opus-5-6', usage: { input_tokens: 1, output_tokens: 1 }, content: [] } }].map(r => JSON.stringify(r)).join('\n')); return (await readLog(f)).runs[0].text; };
  const wake = inner => `<wake reason="mention" current-time="2026-01-01T00:00:00Z">\n <project id="p"><thread ts="1">${inner}</thread></project>\n</wake>`, msg = (more, t) => `<message ${more} author="Dana" id="c">${t}</message>`;
  assert.equal(await said('<session-context nonce="x">Rules <b>here</b></session-context>\n' + wake(msg('from="human" trust="peer"', 'an older one') + msg('trigger="true" from="human" trust="principal"', 'can you add a &lt;b&gt; test &amp; run it?'))), 'can you add a <b> test & run it?');
  assert.equal(await said('<system-note>Thread state.</system-note>\n<coordinator-relay><relay from="coordinator"><cited author="user">Please fix the header.</cited><note>Extra words.</note></relay></coordinator-relay>'), 'Please fix the header.');
  assert.equal(await said('<system-note>Thread state.</system-note>\n<relay from="thread" session="s"><note>All tests pass now.</note></relay>'), 'A note from another chat: All tests pass now.');
  assert.equal(await said(wake('<reaction emoji="eyes"/>')), 'Started by the Claude app');
  // An attachment is written as the place it was saved, before or inside the markup.
  const up = '@"C:\\Users\\dana\\.claude\\uploads\\7812-e2\\32b2-image.png" ';
  assert.equal(await said(up + wake(msg('trigger="true" from="human" trust="principal"', 'why is this here'))), 'why is this here');
  assert.equal(await said(up + 'look at this'), 'look at this'); assert.equal(await said(up), 'A picture'); assert.equal(await said(up + up), '2 pictures');
  assert.equal(await said('@/home/dana/.claude/uploads/7812/notes.pdf'), 'A file'); assert.equal(await said([{ type: 'image', source: {} }]), 'A picture');
  assert.equal(await said(wake(msg('trigger="true" from="human"', 'fix it\n&lt;untrusted-uploads nonce="a"&gt;image.png&lt;/untrusted-uploads&gt;'))), 'fix it');
  assert.equal(await said(up + '<wake reason="mention" current-time=""><project id="" type=""><message trigger="true" from="human" has-attachments="1">what is this<attachment kind="file" name="image.png" id="f"></attachment></message></project></wake>'), 'what is this');
  assert.equal(await said('<project_claude_message session="s" thread_id="t"><relay from="coordinator" session="s">The messages below<cited id="1" author="user" name="Dana" at="" where="">older</cited><cited id="2" author="coordinator">hm</cited><cited id="3" author="user" name="Dana">newest</cited><note>n</note></relay></project_claude_message>'), 'newest');
  assert.equal(await said('<task-notification><task-id>a</task-id><status>completed</status></task-notification>'), 'A background task reported back'); assert.equal(await said('[Request interrupted by user for tool use]'), 'You stopped Claude');
  assert.equal(await said('@src/uploads/list.js needs a test'), '@src/uploads/list.js needs a test'); assert.equal(await said('<wake reason="mention" cut off here'), 'Started by the Claude app');
  assert.equal(await said('Why does <wake> show up in my page?'), 'Why does <wake> show up in my page?'); assert.equal(await said('<div>Fix this markup</div>'), '<div>Fix this markup</div>');
});
test('after an update, opening the page replaces the older one that is still running', async () => {
  const s = build(), at = path.join(s.home, 'page.json'), get = () => JSON.parse(fs.readFileSync(at, 'utf8')), go = () => page.start({ home: s.home, dir: s.dir, open: false });
  try {
    const a = await go(), first = get(); assert.equal((await go()).link, a.link); assert.equal(get().pid, first.pid, 'the same version is left running');
    const { build: _, ...older } = first; fs.writeFileSync(at, JSON.stringify(older));
    const c = await go(), now = get(); assert.notEqual(now.pid, first.pid); assert.equal(new URL(c.link).hash, new URL(a.link).hash, 'the same key'); // Another test can hold the usual port for a moment, and then any free one is used.
    if (first.port === 47821 && now.port === 47821) assert.equal(c.link, a.link, 'the same link still works'); assert.equal(now.build, first.build);
  } finally { await page.stop(s.home); }
});
test('the page gets when the session started and the time zone, and keeps only a real one', async () => {
  const s = build(); await s.core.load(); const first = sessionsOf(s.core.projects)[0].session.runs[0].at; assert.equal(page.report(s, '').session.began, first);
  const server = page.create({ ...s, key: 'k' }), port = await page.listen(server, 0), at = `http://127.0.0.1:${port}`;
  const ask = async (w, body) => { const r = await fetch(at + w, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; }, zone = async () => (await ask('/data'))[1].zone;
  try {
    assert.equal(await zone(), null); s.daily.set({ historyDays: 90 });
    assert.equal((await ask('/zone', { zone: 'Asia/Tokyo' }))[0], 200); assert.equal(await zone(), 'Asia/Tokyo'); assert.equal(s.daily.settings().historyDays, 90);
    for (const bad of ['Mars/Base', '', 5, undefined, '../x', {}]) assert.equal((await ask('/zone', { zone: bad }))[0], 400, String(bad));
    assert.equal(await zone(), 'Asia/Tokyo'); s.daily.set({ timeZone: 'Mars/Base' }); assert.equal(await zone(), null, 'a zone edited by hand to a wrong one is ignored');
    await ask('/zone', { zone: 'UTC' }); assert.equal((await ask('/zone', { zone: null }))[0], 200); assert.equal(await zone(), null);
  } finally { server.close(); server.closeAllConnections(); }
});
test('asking if the page is still there doesn’t keep it on: it only pauses', async () => {
  const s = build(); s.daily.set({ live: { on: false } }); const server = await page.serve({ ...s, idle: 400 }), port = server.address().port, key = JSON.parse(fs.readFileSync(path.join(s.home, 'page.json'), 'utf8')).key; let up = true;
  for (let i = 0; i < 30 && up; i++) { up = !(await (await fetch(`http://127.0.0.1:${port}/ping`, { headers: { 'X-Page-Key': key, 'X-Page-Open': '1' } })).json()).paused; await new Promise(r => setTimeout(r, 100)); }
  await page.stop(s.home); assert.equal(up, false);
});
