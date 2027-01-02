'use strict';
// Every way for the counts of online chats to reach this computer, and the choice
// between them: a private GitHub repository, the person's own online storage, or
// straight here through a tunnel. More than one can be connected, so that someone
// who changes their mind loses nothing from chats that still use the earlier one.
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto'), { spawn } = require('child_process');
const { Mailbox, clean, take, whole, readChat, BIGGEST } = require('./mailbox'), { checkRepo } = require('./share'), { SERVICES, MARK, signIn, open } = require('./stores');
const { writeFile } = require('./history'), { remove: wipe } = require('./remove'), { lock } = require('./lock'), { VERSION, later } = require('./version');
const HOST = '127.0.0.1', PORT = 47822, TUNNEL = 47823, GAP = 2 * 60e3, MOST = 10000;
// Goes into the online workspace's settings once. These four aren't secret. They make
// Claude Code report its token counts to our program in that workspace.
const SETTINGS = { CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_EXPORTER_OTLP_ENDPOINT: `http://${HOST}:${PORT}` };
// And this one is: it says where the counts go, and holds the key for it.
const VAR = 'TOKENS_ON_TRIAL_ONLINE';
const TUNNELS = { cloudflare: 'Cloudflare Tunnel', tailscale: 'Tailscale' }, PLACES = ['github', ...Object.keys(SERVICES), ...Object.keys(TUNNELS)];
const nameOf = p => p === 'github' ? 'GitHub' : SERVICES[p] ? SERVICES[p].name : TUNNELS[p], isPlace = p => PLACES.includes(p), others = PLACES.filter(p => p !== 'github');
const fail = m => { throw new Error(m); }, wait = ms => new Promise(r => setTimeout(r, ms));
const NAME = /^(session_\w{8,90})\.([a-z0-9]{4,16})\.json$/;
const json = f => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const keysFile = (home, p) => path.join(home, `online-${p}.json`), keysOf = (home, p) => json(keysFile(home, p));
const text = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n && /^[\x21-\x7e]+$/.test(v);

// A tunnel's address. Only https, so the key and the counts are never sent in the open.
function checkAddress(v) {
  let u; try { u = new URL(String(v || '').trim()); } catch { fail('Give the whole address of the tunnel, such as https://counts.example.com.'); }
  if (u.protocol !== 'https:') fail('The address has to start with https://.');
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/') fail('Give only the address, without anything after the name.');
  return u.origin;
}

// What an online chat finds in its settings. Anything that isn't whole is ignored.
function fromEnv(env = process.env) {
  let v; try { v = JSON.parse(Buffer.from(env[VAR], 'base64url').toString('utf8')); } catch { return null; }
  if (!v || !others.includes(v.place)) return null;
  if (TUNNELS[v.place]) { try { return text(v.key, 200) ? { place: v.place, address: checkAddress(v.address), key: v.key } : null; } catch { return null; } }
  if (!text(v.client, 300) || !text(v.token, 8000) || v.secret !== undefined && !text(v.secret, 300) || v.place === 'googledrive' && !/^[\w-]{5,200}$/.test(v.folder || '')) return null;
  return { place: v.place, client: v.client, secret: v.secret, token: v.token, folder: v.folder };
}

// This computer, as a chat reaches it through a tunnel.
class Direct {
  constructor(keys, ask = fetch) { Object.assign(this, { keys, ask }); }
  async call(where, o) { try { return await this.ask(this.keys.address + where, { ...o, headers: { Authorization: `Bearer ${this.keys.key}` }, redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch { throw new Error('The tunnel’s address couldn’t be reached. Check that the address is right, and that the tunnel and the computer are on.'); } }
  async open() {
    const r = await this.call('/mark'); if (r.ok) { const v = await r.json().catch(() => null); if (v && v.made === 'tokens-on-trial') return true; throw new Error('Something else answers at the tunnel’s address.'); }
    if (r.status === 410) return false; throw new Error(`The tunnel answered, but not this computer (error ${r.status}).`);
  }
  async put(name, body) { const r = await this.call('/counts/' + name, { method: 'PUT', body }); if (!r.ok) throw new Error(`This computer didn’t take the counts (error ${r.status}).`); }
}
// In an online chat. Each program there writes one file of its own, with everything the
// chat is known to have used, so two never write over each other. False: it's closed.
function leave(v, ask) {
  const at = TUNNELS[v.place] ? new Direct(v, ask) : open(v.place, v, { ask });
  return async (make, part) => {
    if (!await at.open()) return false; const c = clean(make(() => null)); if (!c) fail('The counts of this chat aren’t complete.');
    await at.put(`${c.id}.${part}.json`, JSON.stringify(c) + '\n'); return true;
  };
}

// What waits for the counts on this computer. A tunnel leads only here, and here
// there's nothing but a place to put counts: nothing can be read or run.
const receiverFile = home => path.join(home, 'receiver.json'), tunnelsOf = home => Object.keys(TUNNELS).map(p => keysOf(home, p)).filter(k => k && text(k.key, 200));
const hash = v => crypto.createHash('sha256').update(String(v)).digest();
function receiver(home) {
  const good = given => { const a = hash(given); let ok = false; for (const k of tunnelsOf(home)) if (crypto.timingSafeEqual(a, hash(`Bearer ${k.key}`))) ok = true; return ok; }, folder = path.join(home, 'online-chats');
  const server = http.createServer({ connectionsCheckingInterval: 1000 }, (req, res) => {
    const say = (code, v = {}) => { if (res.headersSent || res.destroyed) return; res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(!req.complete && { Connection: 'close' }) }); res.end(JSON.stringify(v)); };
    // 410 tells a chat that it was disconnected, and not that something is in the way.
    if (!good(req.headers.authorization)) { req.resume(); return say(410); }
    if (req.method === 'GET' && req.url === '/mark') return say(200, { made: 'tokens-on-trial', version: VERSION });
    const m = req.method === 'PUT' && req.url.startsWith('/counts/') && NAME.exec(req.url.slice(8)); if (!m) { req.resume(); return say(404); }
    let size = 0; const all = []; req.on('error', () => {}); req.on('data', d => { size += d.length; if (size <= BIGGEST) all.push(d); else { all.length = 0; say(413); req.destroy(); } });
    req.on('end', () => {
      if (size > BIGGEST) return; let v = null; try { v = clean(JSON.parse(Buffer.concat(all).toString('utf8'))); } catch { /* not ours */ } if (!v || v.id !== m[1]) return say(400);
      try { if (!fs.existsSync(path.join(folder, v.id + '.json')) && fs.existsSync(folder) && fs.readdirSync(folder).length >= MOST) return say(507); take(folder, v); say(200, { ok: true }); } catch { say(503); }
    });
  });
  // A connection that says nothing is let go soon, so it can't keep others out.
  server.requestTimeout = 30e3; server.headersTimeout = 5e3; server.timeout = 10e3; server.maxConnections = 400; return server;
}
// Runs in the background, also when the page is closed. It ends by itself when no tunnel
// is connected any more, when a newer one takes over, or when the plugin is gone.
async function receive({ home, port = TUNNEL, every = 2000 }) {
  if (!tunnelsOf(home).length) return null; writeFile(receiverFile(home), JSON.stringify({ pid: process.pid, version: VERSION })); const server = receiver(home), mine = () => (json(receiverFile(home)) || {}).pid === process.pid;
  for (let i = 0; ; i++) try { await new Promise((ok, no) => { server.once('error', no); server.listen(port, HOST, () => { server.off('error', no); ok(); }); }); break; } catch (e) { if (i > 40 || !mine()) throw e; await wait(250); }
  const timer = setInterval(() => { if (mine() && tunnelsOf(home).length && fs.existsSync(__filename)) return; clearInterval(timer); server.close(); server.closeAllConnections(); }, every);
  server.on('close', () => clearInterval(timer)); return server;
}
const here = async (home, port = TUNNEL) => { const [k] = tunnelsOf(home); if (!k) return null; try { const r = await fetch(`http://${HOST}:${port}/mark`, { headers: { Authorization: `Bearer ${k.key}` }, redirect: 'error', signal: AbortSignal.timeout(2000) }), v = r.ok ? await r.json() : null; return v && v.made === 'tokens-on-trial' ? v : null; } catch { return null; } };
async function ensure({ home, dir, port = TUNNEL }) {
  if (!tunnelsOf(home).length) return false; const up = await here(home, port); if (up && (up.version === VERSION || later(up.version))) return true;
  const run = `require(${JSON.stringify(path.join(__dirname, 'cli.js'))}).main(['online','receive'],${JSON.stringify({ dir, historyDir: path.join(home, 'history') })}).catch(()=>process.exit(1))`;
  spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home }).unref();
  for (let i = 0; i < 100; i++) { await wait(100); const now = await here(home, port); if (now && (now.version === VERSION || later(now.version))) return true; }
  throw new Error(`The program that waits for the counts didn’t start. Another program may be using port ${port}.`);
}

// A way other than GitHub, on this computer.
class Way {
  constructor({ home, place, ask = fetch, every = GAP, start = ensure, dir }) { Object.assign(this, { home, place, ask, every, start, dir, name: nameOf(place), file: keysFile(home, place), stateFile: path.join(home, `online-${place}-state.json`), folder: path.join(home, 'online-chats') }); }
  keys() { return json(this.file); }
  keep(v) { writeFile(this.file, JSON.stringify(v)); try { fs.chmodSync(this.file, 0o600); } catch { /* Windows keeps the home folder private */ } }
  state() { return json(this.stateFile) || {}; }
  note(v) { if (fs.existsSync(this.file)) writeFile(this.stateFile, JSON.stringify({ ...this.state(), ...v })); }
  status() { const k = this.keys(), t = this.state(); return k ? { place: this.place, ...(k.address && { address: k.address }), since: k.since || 0, fetched: t.fetched || null, error: t.error || null, ...(k.given && { until: k.given }) } : null; }
  // A newer sign-in is kept, unless it was disconnected or connected anew meanwhile.
  at(k = this.keys()) { return TUNNELS[this.place] ? new Direct(k, this.ask) : open(this.place, k, { ask: this.ask, save: v => { const now = this.keys(); if (now && now.since === k.since) this.keep({ ...now, ...v }); } }); }
  // A tunnel needs only a key, which is made here. The storage is already signed in to.
  async connect(v) {
    if (TUNNELS[this.place]) { const was = this.keys(), address = checkAddress(v.address); this.keep({ address, key: was && was.address === address ? was.key : crypto.randomBytes(32).toString('base64url'), since: Date.now() }); }
    else { const more = await this.at(v).prepare(); this.keep({ ...v, ...more, since: Date.now() }); }
    wipe(this.stateFile, { force: true }); await this.pull(true); return this.status();
  }
  // The lines for the cloud environment. They hold a key, so they're only given when asked for.
  settings() {
    const k = this.keys(); if (!k) fail(`${this.name} isn’t connected.`); const { address, key, client, secret, token, folder } = k; if (k.until) this.keep({ ...k, given: k.until });
    return { ...SETTINGS, [VAR]: Buffer.from(JSON.stringify({ place: this.place, address, key, client, secret, token, folder })).toString('base64url') };
  }
  // Null: another one is fetching just now.
  async pull(now) {
    const k = this.keys(); if (!k || (!now && Date.now() - (this.state().tried || 0) < this.every)) return false;
    const free = lock(this.home, `online-${this.place}.lock`, 0, 5 * 60e3); if (!free) return null;
    try { this.note({ tried: Date.now() }); if (TUNNELS[this.place]) { await this.start({ home: this.home, dir: this.dir }); if (!await this.at(k).open()) fail('Another computer answers at the tunnel’s address.'); } else await this.fetch(this.at(k)); this.note({ fetched: Date.now(), error: null }); return true; }
    catch (e) { try { this.note({ error: e.message.slice(0, 300) }); } catch { /* the next one tries again */ } return false; } finally { free(); }
  }
  // Only what changed since the last time is fetched.
  async fetch(at) {
    const all = await at.list(), { tags = {}, cleared } = this.state(), next = {}; let bad = null; if (!all.some(f => f.name === MARK)) fail(`The place in ${this.name} isn’t set up for this any more. Connect it again.`);
    const files = all.filter(f => NAME.test(f.name) && f.size <= BIGGEST).slice(0, MOST), todo = files.filter(f => { if (!f.tag || tags[f.key] !== f.tag) return true; next[f.key] = f.tag; return false; });
    try {
      // One that fails doesn't keep the others from coming in.
      await Promise.all(Array.from({ length: 6 }, async () => { for (let f; (f = todo.shift());) try {
        const t = await at.text(f); if (t === null) continue; let v = null; try { v = clean(JSON.parse(t)); } catch { /* not ours */ } if (v && v.id === NAME.exec(f.name)[1]) take(this.folder, v); next[f.key] = f.tag;
      } catch (e) { bad = bad || e; } }));
    } finally { this.note({ tags: this.state().cleared === cleared ? next : {} }); }
    if (bad) throw bad;
  }
  async disconnect() {
    if (!this.keys()) return null; let error = null, missed = null;
    // What chats sent up to now still counts.
    if (!TUNNELS[this.place]) try {
      let got = null; for (let i = 0; i < 120 && (got = await this.pull(true)) === null; i++) await wait(250); if (!got) missed = this.state().error || 'Another program is still fetching.';
      const k = this.keys(); if (!k) return null; const at = this.at(k); await at.remove(MARK); await at.end().catch(() => {}); } catch (e) { error = e.message.slice(0, 300); }
    wipe(this.file, { force: true }); wipe(this.stateFile, { force: true }); return { told: !error, error, missed };
  }
}

const HELLO = 'You can close this tab and go back to the stats page.';
class Ways {
  constructor({ core, daily, mailbox, ask, every, start }) {
    this.home = path.dirname(daily.file); this.daily = daily; this.github = mailbox || new Mailbox({ core, daily, ...(ask && { fetch: ask }), ...(every !== undefined && { every }) }); this.ask = ask || fetch; this.asking = null;
    this.own = others.map(place => new Way({ home: this.home, place, ask, every, start, dir: core && core.dir }));
  }
  all() { return [this.github, ...this.own]; }
  of(place) { return place === 'github' ? this.github : this.own.find(w => w.place === place) || fail('There’s no such way.'); }
  // The one connected last comes first, as it's the one in use.
  status() {
    const all = this.all().map(w => w.status()).filter(Boolean).map(s => ({ ...s, name: nameOf(s.place) })).sort((a, b) => b.since - a.since); if (!all.length) return null; const bad = all.find(s => s.error);
    return { ...all[0], error: bad ? all.length > 1 ? `${bad.name}: ${bad.error}` : bad.error : null, all };
  }
  // A sign-in that's under way, for the page.
  signing() { const a = this.asking; return a && { place: a.place, paste: a.paste, link: a.sign ? a.sign.link : null, error: a.error || null, busy: !a.error }; }
  async pull(now) { return (await Promise.all(this.all().map(w => w.pull(now)))).some(Boolean); }
  chats() { let l = []; const folder = path.join(this.home, 'online-chats'); try { l = fs.readdirSync(folder); } catch { /* nothing fetched yet */ } return l.filter(f => f.endsWith('.json')).map(f => readChat(path.join(folder, f))).filter(Boolean).map(c => ({ ...c, runs: whole(c.runs) })); }
  clear() { for (const w of this.own) try { w.note({ tags: {}, cleared: crypto.randomUUID() }); } catch { /* it can't be read, so it's fetched anyway */ } return this.github.clear(); }
  stop() { const a = this.asking; this.asking = null; if (a && a.close) a.close(); }

  async connect({ place, repo, address, client, secret }) {
    this.daily.check(); this.stop(); if (place === 'github') { await this.github.connect(checkRepo(repo)); return {}; }
    if (TUNNELS[place]) { const s = await this.of(place).connect({ address }); return s && s.error ? { problem: s.error } : {}; }
    const s = SERVICES[place] || fail('There’s no such way.'), id = String(client || '').trim(), word = String(secret || '').trim() || undefined; if (!text(id, 300) || word && !text(word, 300)) fail('Fill in the ID of the app that you made there.'); if (place === 'googledrive' && !word) fail('Google needs the client secret too. It’s beside the client ID.');
    const a = this.asking = { place, paste: !s.back }; if (!s.back) { a.sign = signIn(place, { client: id, secret: word, ask: this.ask }); return { link: a.sign.link, paste: true }; }
    // The browser comes back to an address on this computer that's open only for this.
    const servers = [], answer = (req, res) => {
      let u; try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(404); return res.end(); } const say = t => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', Connection: 'close' }); res.end(t); };
      if (u.pathname !== '/' || u.searchParams.get('state') !== a.sign.state) { res.writeHead(404); return res.end(); }
      if (a.done) return say(HELLO); a.done = true; const code = u.searchParams.get('code'); if (!code) { a.error = 'The sign-in was stopped.'; a.close(); return say(`Nothing was connected. ${HELLO}`); }
      this.finish(a, code).then(() => say(`Connected. ${HELLO}`), e => say(`${e.message} ${HELLO}`));
    };
    a.close = () => { clearTimeout(a.timer); for (const x of servers) x.close(); };
    const first = http.createServer(answer); await new Promise((ok, no) => { first.once('error', no); first.listen(0, HOST, ok); }); servers.push(first); const port = first.address().port;
    // “localhost” can also mean the newer kind of address.
    if (s.back === 'localhost') await new Promise(ok => { const x = http.createServer(answer); x.once('error', ok); x.listen(port, '::1', () => { servers.push(x); ok(); }); });
    a.timer = setTimeout(() => { if (!a.done) a.error = 'The sign-in took too long. Try again.'; a.close(); }, 10 * 60e3); a.timer.unref(); for (const x of servers) x.unref();
    a.sign = signIn(place, { client: id, secret: word, redirect: `http://${s.back}:${port}`, ask: this.ask }); return { link: a.sign.link, paste: false };
  }
  // The code that the person copied from the service.
  async code(v) { const a = this.asking; if (!a || !a.paste) fail('That sign-in has ended. Press Connect again.'); const c = String(v || '').trim(); if (!text(c, 2000)) fail('That code isn’t whole. Copy it again.'); await this.finish(a, c); return {}; }
  async finish(a, code) {
    try { const keys = await a.sign.finish(code); if (this.asking !== a) fail('This sign-in was cancelled, so nothing was connected.'); await this.of(a.place).connect(keys); if (this.asking === a) this.asking = null; }
    catch (e) { a.error = e.message.slice(0, 300); throw e; } finally { if (a.close) a.close(); }
  }
  settings(place) { const w = this.of(place); if (!w.status()) fail(`${nameOf(place)} isn’t connected.`); return Object.entries(place === 'github' ? SETTINGS : w.settings()).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'; }
  // One way, or all of them.
  async disconnect(place) { const l = []; for (const w of place ? [this.of(place)] : this.all()) { const s = w.status(); if (!s) continue; l.push({ place: s.place, name: nameOf(s.place), ...await w.disconnect() }); } return l; }
}

module.exports = { Ways, Way, SETTINGS, PORT, HOST, TUNNEL, VAR, PLACES, nameOf, isPlace, checkAddress, fromEnv, leave, receiver, receive, ensure };
