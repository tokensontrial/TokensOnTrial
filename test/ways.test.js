'use strict';
// The other ways for the counts of online chats to get here: the person's own storage, and tunnels.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { clean, whole, MARK } = require('../src/core/mailbox'), ways = require('../src/core/ways'), { Ways, fromEnv, leave, VAR } = ways, collect = require('../src/core/collect'), page = require('../src/core/page'), { main } = require('../src/core/cli');
const A = 'session_01Aaaaaaaaaa', B = 'session_01Bbbbbbbbbb', T = Date.parse('2027-01-01T10:00:00Z'), wait = ms => new Promise(r => setTimeout(r, ms));
const run = (id, part, steps, more) => ({ id, part, at: T, end: T + steps, steps, fresh: steps, read: 0, written: 0, done: true, ...more }), chat = (id, runs, more) => () => ({ version: 1, id, kind: 'task', project: 'Garden', name: 'Beans', runs, ...more });
const answer = (status, v, text) => new Response(text !== undefined ? text : JSON.stringify(v || {}), { status });
// A stand-in for the three services, each as its documentation describes it.
function cloud() {
  const files = { onedrive: new Map(), googledrive: new Map(), dropbox: new Map() }, c = { files, tokens: new Map([['first', 0]]), turn: 0, down: false, asked: [], names: new Set(), ended: false, revoked: false }; let n = 0;
  const put = (m, key, name, text) => m.set(key, { name, text, tag: crypto.createHash('md5').update(text).digest('hex'), size: Buffer.byteLength(text) });
  c.ask = async (url, o = {}) => {
    const u = new URL(url), kind = /dropbox/.test(u.hostname) ? 'dropbox' : /google/.test(u.hostname) ? 'googledrive' : 'onedrive', method = o.method || 'GET', body = typeof o.body === 'string' ? o.body : ''; c.asked.push(`${method} ${u.hostname}${u.pathname}`); if (c.down) throw new TypeError('fetch failed');
    if (/\/token$/.test(u.pathname) && u.hostname !== 'graph.microsoft.com') {
      const f = new URLSearchParams(body); if (c.ended) return answer(400, { error: 'invalid_grant' });
      if (f.get('grant_type') === 'authorization_code') { if (c.revoked === kind) c.revoked = false; const want = c.proof; if (crypto.createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== want || f.get('code') !== 'good') return answer(400, { error: 'invalid_request' }); return answer(200, { access_token: 'pass', expires_in: 3600, refresh_token: 'token-' + ++c.turn, ...(c.short && { refresh_token_expires_in: c.short }) }); }
      if (c.revoked === kind || !/^(first|token-\d+)$/.test(f.get('refresh_token'))) return answer(400, { error: 'invalid_grant' });
      return answer(200, { access_token: 'pass', expires_in: 3600, ...(u.hostname.includes('microsoft') && { refresh_token: 'token-' + ++c.turn }) });
    }
    if (u.pathname === '/revoke') { c.revoked = kind; return answer(200); }
    if (c.revoked === kind || o.headers.Authorization !== 'Bearer pass') return answer(401);
    if (u.hostname === 'graph.microsoft.com') {
      const m = files.onedrive, at = /approot:\/([^:/]+)(:\/content)?$/.exec(decodeURIComponent(u.pathname));
      if (!at) { const all = [...m].map(([id, f]) => ({ id, name: f.name, size: f.size, cTag: f.tag })), from = Number(u.searchParams.get('skip') || 0), next = from + 2 < all.length && `https://graph.microsoft.com/v1.0/me/drive/special/approot/children?skip=${from + 2}`; return answer(200, { value: all.slice(from, from + 2), ...(next && { '@odata.nextLink': next }) }); }
      if (method === 'PUT') { put(m, at[1], at[1], body); return answer(201, { id: at[1] }); } if (!m.has(at[1])) return answer(404); if (method === 'DELETE') { m.delete(at[1]); return new Response(null, { status: 204 }); } return at[2] ? answer(200, null, m.get(at[1]).text) : answer(200, { id: at[1] });
    }
    if (u.hostname === 'www.googleapis.com') {
      const m = files.googledrive, id = /files\/([^/]+)$/.exec(u.pathname), q = u.searchParams.get('q');
      if (q) { const name = /name = '([^']+)'/.exec(q), parent = /'([^']+)' in parents/.exec(q); if (parent && !m.has(parent[1])) return answer(404); return answer(200, { files: [...m].filter(([, f]) => (!name || f.name === name[1]) && (parent ? f.parent === parent[1] : f.folder)).map(([id, f]) => ({ id, name: f.name, size: String(f.size), md5Checksum: f.tag })) }); }
      if (method === 'POST' && u.searchParams.get('uploadType') === 'multipart') { const edge = /boundary=(.+)$/.exec(o.headers['Content-Type'])[1], [, a, b] = body.split('--' + edge).map(p => p.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '')), v = JSON.parse(a), key = 'file-' + ++n; put(m, key, v.name, b); m.get(key).parent = v.parents[0]; return answer(200, { id: key }); }
      if (method === 'POST') { const v = JSON.parse(body), key = 'folder-' + ++n; m.set(key, { name: v.name, folder: true, size: 0 }); return answer(200, { id: key }); }
      if (!m.has(id[1])) return answer(404); if (method === 'PATCH') { const was = m.get(id[1]); put(m, id[1], was.name, body); m.get(id[1]).parent = was.parent; return answer(200, {}); } if (method === 'DELETE') { m.delete(id[1]); return new Response(null, { status: 204 }); } return answer(200, null, m.get(id[1]).text);
    }
    if (/dropboxapi/.test(u.hostname)) {
      const m = files.dropbox, arg = o.headers['Dropbox-API-Arg'] ? JSON.parse(o.headers['Dropbox-API-Arg']) : body ? JSON.parse(body) : {}, name = (arg.path || '').slice(1), none = () => answer(409, { error_summary: 'path/not_found/..' });
      if (u.pathname.endsWith('/list_folder') || u.pathname.endsWith('/continue')) { const all = [...m].map(([id, f]) => ({ '.tag': 'file', id, name: f.name, size: f.size, content_hash: f.tag })), from = Number(arg.cursor || 0); return answer(200, { entries: all.slice(from, from + 2), has_more: from + 2 < all.length, cursor: String(from + 2) }); }
      if (u.pathname.endsWith('/upload')) { put(m, name, name, body); return answer(200, {}); } if (u.pathname.endsWith('/revoke')) { c.revoked = kind; return answer(200, null, 'null'); } if (!m.has(name)) return none(); if (u.pathname.endsWith('/delete_v2')) { m.delete(name); return answer(200, {}); } return answer(200, null, u.pathname.endsWith('/download') ? m.get(name).text : '{}');
    }
    throw new Error('Nothing is known about ' + url);
  };
  return c;
}
function pc(ask, start) { const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-ways-'))), home = path.join(base, 'tot'), dir = path.join(base, '.claude'), core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); return { base, home, dir, core, daily, all: new Ways({ core, daily, ask, every: 0, start }) }; }
const IDS = { client: 'my-app', secret: 'my-word' };
async function connect(c, p, place) {
  const r = await p.all.connect({ place, ...IDS }), u = new URL(r.link); c.proof = u.searchParams.get('code_challenge'); if (r.paste) { assert.equal(u.searchParams.get('redirect_uri'), null); await p.all.code(' good '); return u; }
  const back = new URL(u.searchParams.get('redirect_uri')); assert.ok(['localhost', '127.0.0.1'].includes(back.hostname)); const at = `http://127.0.0.1:${back.port}/`;
  assert.equal((await fetch(at + '?code=good&state=other')).status, 404); assert.match(await (await fetch(`${at}?code=good&state=${u.searchParams.get('state')}`)).text(), /^Connected/); return u;
}
const envOf = (p, place) => Object.fromEntries(p.all.settings(place).trim().split('\n').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const counts = p => p.all.chats().map(c => [c.id, c.runs.reduce((n, r) => n + r.steps, 0)]).sort();

for (const place of ['onedrive', 'googledrive', 'dropbox']) test(`${place}: signing in, sending, fetching and disconnecting`, async () => {
  const c = cloud(), p = pc(c.ask), u = await connect(c, p, place); assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.doesNotMatch(u.href, /my-word/);
  assert.equal(p.all.signing(), null); const s = p.all.status(); assert.deepEqual([s.place, s.error, s.all.length], [place, null, 1]); assert.ok(s.fetched); assert.doesNotMatch(JSON.stringify(s), /token-|my-word|my-app/);
  const env = envOf(p, place), v = fromEnv(env); assert.equal(Object.keys(env).length, 5); assert.equal(v.place, place); assert.match(v.token, /^token-/);
  const send = leave(v, c.ask); assert.equal(await send(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa'), true); assert.equal(await leave(v, c.ask)(chat(B, [run('prompt-0009', 'cccc', 1)]), 'cccc'), true);
  assert.equal(await send(chat(A, [run('prompt-0001', 'aaaa', 3), run('prompt-0002', 'aaaa', 2)]), 'aaaa'), true); await p.all.pull(true); assert.equal(p.all.status().error, null); assert.deepEqual(counts(p), [[A, 5], [B, 1]]);
  // A workspace made anew knows nothing of before, and writes a file of its own.
  assert.equal(await leave(v, c.ask)(chat(A, [run('prompt-0003', 'bbbb', 4)], { project: 'Other', name: 'wrong' }), 'bbbb'), true); await p.all.pull(true); assert.deepEqual(counts(p), [[A, 9], [B, 1]]); assert.equal(p.all.chats().find(x => x.id === A).name, 'Beans');
  const files = [...c.files[place].values()].filter(f => !f.folder); assert.equal(files.length, 4); for (const f of files.filter(f => f.name !== MARK)) assert.deepEqual(Object.keys(JSON.parse(f.text)), ['version', 'id', 'kind', 'project', 'name', 'runs']);
  c.asked.length = 0; await p.all.pull(true); assert.ok(!c.asked.some(a => /content$|download$|file-/.test(a)), 'what didn’t change isn’t fetched again');
  c.down = true; assert.equal(await p.all.pull(true), false); assert.match(p.all.status().error, /couldn’t be reached/); await assert.rejects(send(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa'), /couldn’t be reached/); assert.deepEqual(counts(p), [[A, 9], [B, 1]]); c.down = false;
  assert.deepEqual(await p.all.disconnect(place), [{ place, name: ways.nameOf(place), told: true, error: null, missed: null }]); assert.equal(p.all.status(), null); assert.equal(await send(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa').catch(e => e.ended ? false : e), false); assert.equal(!!c.revoked, place !== 'onedrive'); assert.deepEqual(fs.readdirSync(p.home).filter(f => /^online-.*json$/.test(f)), []); assert.deepEqual(counts(p), [[A, 9], [B, 1]], 'what came in stays');
});

test('a sign-in that ended, was refused or was stopped says so and connects nothing', async () => {
  const c = cloud(), p = pc(c.ask); await assert.rejects(p.all.connect({ place: 'googledrive', client: 'x' }), /client secret/); await assert.rejects(p.all.connect({ place: 'dropbox', client: '' }), /Fill in/); await assert.rejects(p.all.code('x'), /has ended/);
  await p.all.connect({ place: 'dropbox', client: 'x' }); c.proof = 'no'; await assert.rejects(p.all.code('good'), /didn’t accept/); assert.match(p.all.signing().error, /didn’t accept/); assert.equal(p.all.status(), null);
  const u = new URL((await p.all.connect({ place: 'onedrive', client: 'x' })).link), at = new URL(u.searchParams.get('redirect_uri')); await fetch(`http://127.0.0.1:${at.port}/?error=access_denied&state=${u.searchParams.get('state')}`); assert.match(p.all.signing().error, /stopped/); p.all.stop(); assert.equal(p.all.signing(), null);
  await connect(c, p, 'onedrive'); c.ended = true; await p.all.pull(true); assert.match(p.all.status().error, /sign-in to OneDrive has ended/);
  // The newer sign-in that Microsoft gives each time is kept, and the one that was copied has its own end.
  c.ended = false; const first = fromEnv(envOf(p, 'onedrive')).token; await p.all.pull(true); const now = fromEnv(envOf(p, 'onedrive')).token; assert.notEqual(now, first); assert.ok(p.all.status().until > Date.now() + 89 * 864e5);
  c.short = 604799; await connect(c, p, 'googledrive'); p.all.settings('googledrive'); const g = p.all.status().all.find(s => s.place === 'googledrive'); assert.ok(g.until < Date.now() + 7 * 864e5 + 1000);
});

test('changing from one way to another loses nothing and counts nothing twice', async () => {
  const c = cloud(), p = pc(c.ask); await connect(c, p, 'dropbox'); const old = leave(fromEnv(envOf(p, 'dropbox')), c.ask); await old(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa'); await p.all.pull(true);
  await connect(c, p, 'googledrive'); assert.equal(p.all.status().place, 'googledrive'); assert.equal(p.all.status().all.length, 2); const next = leave(fromEnv(envOf(p, 'googledrive')), c.ask);
  await next(chat(A, [run('prompt-0001', 'aaaa', 3), run('prompt-0001', 'bbbb', 2)]), 'bbbb'); await old(chat(A, [run('prompt-0001', 'aaaa', 3), run('prompt-0002', 'aaaa', 4)]), 'aaaa'); for (let i = 0; i < 3; i++) await p.all.pull(true); assert.deepEqual(counts(p), [[A, 9]]);
  // A repository, which is connected with a command, goes on beside them.
  const repo = path.join(p.base, 'box.git'); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', repo]); await p.all.connect({ place: 'github', repo }); await p.all.github.leave(repo, chat(A, [run('prompt-0001', 'aaaa', 1), run('prompt-0005', 'dddd', 1)])); await p.all.pull(true); assert.deepEqual(counts(p), [[A, 10]]); assert.equal(p.all.status().place, 'github');
  await p.all.disconnect('dropbox'); assert.deepEqual(p.all.status().all.map(s => s.place).sort(), ['github', 'googledrive']); p.all.clear(); assert.deepEqual(counts(p), []); await p.all.pull(true); assert.deepEqual(counts(p), [[A, 6]]); assert.equal((await p.all.disconnect()).length, 2); assert.equal(p.all.status(), null);
});

test('what the storage holds is checked, and a file that isn’t ours is left alone', async () => {
  const c = cloud(), p = pc(c.ask); await connect(c, p, 'dropbox'); const m = c.files.dropbox, add = (name, text) => m.set(name, { name, text, tag: crypto.randomUUID(), size: text.length });
  add(`${A}.aaaa.json`, JSON.stringify(chat(B, [run('prompt-0001', 'aaaa', 1)])())); add(`${B}.aaaa.json`, 'junk'); add('../../x.aaaa.json', '{}'); add('notes.txt', 'x'); add(`${A}.bbbb.json`, JSON.stringify(chat(A, [run('prompt-0001', 'bbbb', -1)])())); await p.all.pull(true); assert.equal(p.all.status().error, null); assert.deepEqual(counts(p), []);
  m.delete(MARK); assert.equal(await p.all.pull(true), false); assert.match(p.all.status().error, /Connect it again/);
});

// A tunnel: what the chat sends to its public name comes out at the program on this computer.
async function tunnel() {
  const t = { off: false, servers: [] }; t.ask = async (url, o) => { const u = new URL(url); if (t.off || u.hostname !== 'pc.example.net') throw new TypeError('fetch failed'); if (t.other) return answer(t.other); return fetch(`http://127.0.0.1:${t.port}${u.pathname}`, o); };
  t.start = async ({ home }) => { if (t.server) return true; t.server = await ways.receive({ home, port: 0, every: 50 }); t.port = t.server.address().port; return true; }; return t;
}
test('a tunnel: counts come straight here, and nothing else can be reached through it', async () => {
  const t = await tunnel(), p = pc(t.ask, t.start); for (const a of ['http://pc.example.net', 'https://pc.example.net/x', 'https://a:b@pc.example.net', 'pc.example.net', '']) await assert.rejects(p.all.connect({ place: 'tailscale', address: a })); assert.equal(p.all.status(), null);
  await p.all.connect({ place: 'tailscale', address: 'https://pc.example.net/' }); assert.deepEqual([p.all.status().place, p.all.status().error, p.all.status().address], ['tailscale', null, 'https://pc.example.net']); const v = fromEnv(envOf(p, 'tailscale')), send = leave(v, t.ask), at = `http://127.0.0.1:${t.port}`, H = { Authorization: `Bearer ${v.key}` };
  try {
    assert.equal(await send(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa'), true); assert.equal(await send(chat(A, [run('prompt-0003', 'bbbb', 4)]), 'bbbb'), true); assert.deepEqual(counts(p), [[A, 7]]);
    const body = JSON.stringify(chat(A, [run('prompt-0001', 'aaaa', 3)])()), ask = async (where, o) => (await fetch(at + where, o)).status;
    assert.equal(await ask('/mark'), 410); assert.equal(await ask('/mark', { headers: { Authorization: 'Bearer x' } }), 410); assert.equal(await ask(`/counts/${A}.aaaa.json`, { method: 'PUT', body }), 410);
    for (const w of ['/', '/data', `/counts/${A}.aaaa.json`, '/counts/', '/online-chats/' + A + '.json']) assert.equal(await ask(w, { headers: H }), 404, w); for (const n of ['../../settings.json', '..%2f..%2fx.aaaa.json', `${A}.json`, `${A}.aaaa.json?x`]) assert.equal(await ask('/counts/' + n, { method: 'PUT', headers: H, body }), 404, n);
    assert.equal(await ask(`/counts/${B}.aaaa.json`, { method: 'PUT', headers: H, body }), 400); assert.equal(await ask(`/counts/${A}.aaaa.json`, { method: 'PUT', headers: H, body: 'junk' }), 400); assert.ok([413, 0].includes(await ask(`/counts/${A}.aaaa.json`, { method: 'PUT', headers: H, body: 'x'.repeat(1.2e6) }).catch(() => 0))); assert.deepEqual(counts(p), [[A, 7]]);
    t.off = true; await assert.rejects(send(chat(A, [run('prompt-0001', 'aaaa', 5)]), 'aaaa'), /couldn’t be reached/); assert.equal(await p.all.pull(true), false); assert.match(p.all.status().error, /couldn’t be reached/); t.off = false; t.other = 502; await assert.rejects(send(chat(A, []), 'aaaa'), /error 502/); t.other = 0;
    await p.all.pull(true); assert.equal(p.all.status().error, null); await p.all.disconnect('tailscale'); assert.equal(await send(chat(A, [run('prompt-0001', 'aaaa', 5)]), 'aaaa').catch(e => /reached/.test(e.message) ? false : e), false); for (let i = 0; i < 40 && t.server.listening; i++) await wait(50); assert.equal(t.server.listening, false, 'it ends by itself');
  } finally { t.server.close(); t.server.closeAllConnections(); }
});

test('the counting program sends through the settings of its environment, and keeps trying', async () => {
  const c = cloud(), p = pc(c.ask); await connect(c, p, 'dropbox'); const env = envOf(p, 'dropbox'), send = leave(fromEnv(env), c.ask), home = path.join(p.base, 'chat'), s = collect.create({ home, id: A, send, gap: 30, settle: 10 }); await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  const report = { resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes: Object.entries({ 'event.name': 'api_request', 'event.timestamp': new Date(T).toISOString(), 'prompt.id': 'prompt-0001', input_tokens: '5', output_tokens: '6', prompt: 'My secret plan' }).map(([key, v]) => ({ key, value: { stringValue: v } })) }] }] }] };
  try { c.down = true; await fetch(`http://127.0.0.1:${s.address().port}/v1/logs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) }); for (let i = 0; i < 50 && !s.state().error; i++) await wait(20); assert.ok(s.state().error); assert.equal(s.state().changed, true); c.down = false; for (let i = 0; i < 100 && s.state().changed; i++) await wait(20); assert.equal(s.state().changed, false); } finally { s.close(); s.closeAllConnections(); }
  await p.all.pull(true); assert.equal(whole(p.all.chats()[0].runs)[0].written, 6); assert.doesNotMatch([...c.files.dropbox.values()].map(f => f.text).join(), /secret/);
  for (const bad of [undefined, '', 'x', Buffer.from('{}').toString('base64url'), Buffer.from('{"place":"github"}').toString('base64url'), Buffer.from('{"place":"tailscale","key":"k","address":"http://x"}').toString('base64url'), Buffer.from('{"place":"dropbox","client":"a\\nb","token":"t"}').toString('base64url')]) assert.equal(fromEnv({ [VAR]: bad }), null);
});

test('the page connects and disconnects, and gives the key only when it’s asked for', async () => {
  const c = cloud(), p = pc(c.ask), server = page.create({ core: p.core, daily: p.daily, mailbox: p.all, key: 'k' }), at = `http://127.0.0.1:${await page.listen(server, 0)}`, ask = async (w, body, key = 'k') => { const r = await fetch(at + w, { headers: { 'X-Page-Key': key }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }); return { status: r.status, ...await r.json() }; };
  try {
    assert.equal((await ask('/online/settings', { place: 'dropbox' }, 'x')).status, 403); assert.equal((await ask('/online/connect', { place: 'ftp' })).status, 400); assert.equal((await ask('/online/settings', { place: 'dropbox' })).status, 409);
    const r = await ask('/online/connect', { place: 'dropbox', client: 'my-app' }); assert.equal(r.paste, true); assert.deepEqual((await ask('/data')).signing, { place: 'dropbox', paste: true, link: r.link, error: null, busy: true }); c.proof = new URL(r.link).searchParams.get('code_challenge'); assert.equal((await ask('/online/code', { code: 'good' })).status, 200);
    const d = await ask('/data'); assert.equal(d.mailbox.place, 'dropbox'); assert.equal(d.signing, null); assert.doesNotMatch(JSON.stringify(d), /token-\d/); assert.match((await ask('/online/settings', { place: 'dropbox' })).text, /^CLAUDE_CODE_ENABLE_TELEMETRY=1\n[^]*TOKENS_ON_TRIAL_ONLINE=[\w-]+\n$/); assert.deepEqual((await ask('/online/disconnect', { place: 'dropbox' })).done[0].error, null); assert.equal((await ask('/data')).mailbox, null);
  } finally { server.close(); server.closeAllConnections(); }
});

test('the command leaves keys to the page, and lists every way', async () => {
  const p = pc(), opts = { dir: p.dir, historyDir: path.join(p.home, 'history') }; let said; const go = async (...a) => { await main(a, { ...opts, print: s => { said = JSON.parse(s); } }); return said; };
  assert.match((await go('online', 'connect', '--place', 'dropbox')).next, /Settings/); await assert.rejects(go('online', 'connect', '--place', 'ftp'), /github, onedrive, googledrive, dropbox, cloudflare, tailscale/); await assert.rejects(go('online', 'fetch'), /Nothing is connected/); assert.equal((await go('online', 'disconnect')).disconnected, false);
  const ui = fs.readFileSync(path.join(__dirname, '../src/core/page/ways.js'), 'utf8'); for (const w of ways.PLACES) assert.match(ui, new RegExp(`^  ${w}: \\{ name: '${ways.nameOf(w)}'`, 'm')); assert.match(ui, new RegExp(`127\\.0\\.0\\.1:${ways.TUNNEL}`)); assert.equal(clean(null), null);
});

test('several programs that save counts at once lose none of them', async () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-take-'))), code = `const { take } = require(${JSON.stringify(path.join(__dirname, '../src/core/mailbox'))}); const w = process.argv[1]; for (let i = 0; i < 120; i++) take(${JSON.stringify(path.join(home, 'online-chats'))}, { version: 1, id: ${JSON.stringify(A)}, kind: 'task', project: 'Garden', name: 'Beans', runs: [{ id: 'prompt-0001', part: 'p' + w + String(i).padStart(4, '0'), at: 1, end: 2, steps: 1, fresh: 1, read: 0, written: 0, done: true }] });`;
  const { spawn } = require('child_process'); const ends = await Promise.all([1, 2, 3].map(w => new Promise(ok => spawn(process.execPath, ['-e', code, String(w)], { stdio: ['ignore', 'ignore', 'inherit'] }).on('close', ok)))); assert.deepEqual(ends, [0, 0, 0]);
  const v = clean(JSON.parse(fs.readFileSync(path.join(home, 'online-chats', A + '.json'), 'utf8'))); assert.equal(v.runs.length, 360); assert.deepEqual(fs.readdirSync(home), ['online-chats']);
});

test('disconnecting says when the newest counts couldn’t be fetched, and the right names and a finished run win', async () => {
  const c = cloud(), p = pc(c.ask); await connect(c, p, 'dropbox'); const send = leave(fromEnv(envOf(p, 'dropbox')), c.ask), late = { at: T + 9e5, end: T + 9e5 + 5 };
  await send(chat(A, [run('prompt-0009', 'bbbb', 2, late)], { project: 'Quoted', name: 'wrong' }), 'bbbb'); await p.all.pull(true); await send(chat(A, [run('prompt-0001', 'aaaa', 3)]), 'aaaa'); await p.all.pull(true); let [v] = p.all.chats(); assert.deepEqual([v.project, v.name], ['Garden', 'Beans']);
  await send(chat(A, [run('prompt-0001', 'aaaa', 3, { done: false }), run('prompt-0002', 'cccc', 1)]), 'cccc'); await p.all.pull(true); [v] = p.all.chats(); assert.equal(v.runs.find(r => r.id === 'prompt-0001').done, true);
  await send(chat(B, [run('prompt-0001', 'dddd', 1)]), 'dddd'); const real = c.ask; p.all.of('dropbox').ask = async (u, o) => /download$/.test(u) ? answer(500) : real(u, o); const [d] = await p.all.disconnect('dropbox'); assert.equal(d.error, null); assert.match(d.missed, /error 500/);
});

test('an odd request during a sign-in, or many silent ones at the receiver, stop nothing', async () => {
  const net = require('net'), c = cloud(), p = pc(c.ask), raw = (port, text) => new Promise(ok => { const s = net.connect(port, '127.0.0.1', () => text && s.write(text)); let all = ''; s.on('data', d => { all += d; }); s.on('error', () => {}); s.on('close', () => ok(all)); });
  const u = new URL((await p.all.connect({ place: 'onedrive', client: 'x' })).link), port = new URL(u.searchParams.get('redirect_uri')).port; assert.match(await raw(port, 'GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /404/); assert.equal(p.all.signing().busy, true); p.all.stop();
  const t = await tunnel(), q = pc(t.ask, t.start); await q.all.connect({ place: 'cloudflare', address: 'https://pc.example.net' }); try { const idle = Array.from({ length: 60 }, () => raw(t.port)); assert.equal(await q.all.pull(true), true); t.server.closeAllConnections(); await Promise.all(idle); } finally { t.server.close(); t.server.closeAllConnections(); }
  t.off = true; const r = pc(t.ask, t.start); assert.match((await r.all.connect({ place: 'tailscale', address: 'https://pc.example.net' })).problem, /couldn’t be reached/);
});
