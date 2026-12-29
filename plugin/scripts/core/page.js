'use strict';
// The stats page. A small server that answers only this computer, and only
// someone who has the key from the link. It stops by itself when unused.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { writeFile } = require('./history'), { runsOf, stepsOf, sessionsOf, helpersOf, lead, latest } = require('./runs'), { Suggest, WHEN } = require('./suggest'), { Share } = require('./share'), { overview } = require('./overview'), { Tools } = require('./tools'), { HABITS } = require('./habits'), { failedRun } = require('./fails'), { live, WINDOWS } = require('./live'), { Mailbox } = require('./mailbox'), { Update, handOver } = require('./update');
const { PLACES } = require('./tickets'), { system } = require('./program');
const PORT = 47821, IDLE = 30 * 60e3, HOST = '127.0.0.1', ASSETS = __dirname;
const FILES = { '/': ['page/index.html', 'text/html'], '/more.js': ['page/more.js', 'text/javascript'], '/commands.js': ['page/commands.js', 'text/javascript'], '/live.js': ['page/live.js', 'text/javascript'], '/view.js': ['page/view.js', 'text/javascript'], '/page.js': ['page/page.js', 'text/javascript'], '/page.css': ['page/page.css', 'text/css'],
  '/about.js': ['page/about.js', 'text/javascript'], '/look.css': ['look/look.css', 'text/css'], '/manrope.woff2': ['look/manrope.woff2', 'font/woff2'],
  '/tot-logo.svg': ['look/tot-logo.svg', 'image/svg+xml'], '/tot-icon.svg': ['look/tot-icon.svg', 'image/svg+xml'] };
const stateFile = home => path.join(home, 'page.json');
const readState = home => { try { return JSON.parse(fs.readFileSync(stateFile(home), 'utf8')); } catch { return {}; } };
// Tells one version's code from another's, so an update doesn't leave the old page running.
const codeNow = () => { const h = crypto.createHash('sha256'), walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else h.update(e.name).update(fs.readFileSync(f)); } }; walk(__dirname); h.update(new Update().installed() || ''); return h.digest('hex').slice(0, 12); };
const link = s => `http://${HOST}:${s.port}/#${s.key}`;
const wait = ms => new Promise(r => setTimeout(r, ms));

// The same settings will drive the overlay, so both always agree.
const breakdown = daily => { const b = daily.settings().breakdown || {}; return { on: b.on !== false, off: Array.isArray(b.off) ? b.off : [] }; };
function setBreakdown(daily, { session, on }) {
  const b = breakdown(daily);
  if (session) b.off = [...b.off.filter(x => x !== session), ...(on ? [] : [session])].slice(-500); else b.on = on;
  daily.set({ breakdown: b });
}

// Each project by the session that stands for it, as the page never names a folder.
function projectsOf(all) {
  const out = new Map(); for (const s of all) if (!out.has(s.project)) out.set(s.project, { id: crypto.createHash('sha256').update(s.project.key).digest('hex').slice(0, 12), name: s.project.name, session: s.id, last: s.last });
  return [...out.values()].slice(0, 50);
}

function report({ core, daily }, want) {
  const b = breakdown(daily), all = sessionsOf(core.projects), pick = all.find(s => s.id === want) || latest(all);
  const on = s => !b.off.includes(s.id);
  const out = { live: daily.live(), saved: daily.read().saved, every: b.on, sessions: all.slice(0, 50).map(s => ({ id: s.id, name: s.name, project: s.project.name, last: s.last })), projects: projectsOf(all), session: null };
  if (!pick) return out;
  out.session = { id: pick.id, name: pick.name, last: pick.last, project: pick.project.name, folder: pick.project.root, on: on(pick), runs: null };
  if (!b.on || !on(pick)) return out;
  const helpers = helpersOf(core.projects, pick.id), made = runsOf(pick.session, helpers);
  // Added here and not in the runs themselves, so it can't end up on the person's own site.
  made.forEach((r, i) => { r.failed = failedRun({ name: pick.name, session: pick.session, helpers }, i ? r.at : 0, i + 1 < made.length ? made[i + 1].at : Infinity); });
  const runs = lead(made.reverse());
  out.session.count = runs.length; out.session.runs = runs.slice(0, 50);
  return out;
}

function create({ core, daily, key, mailbox = new Mailbox({ core, daily }), update = new Update(), next = handOver, exec, machine, onUse = () => {}, onStop = () => {} }) {
  let loading = null, ready = 0;
  const suggest = new Suggest({ core, daily }), share = new Share({ core, daily }), tools = new Tools({ core, daily, exec, machine });
  const isDay = v => v === null || /^\d{4}-\d\d-\d\d$/.test(v), isId = v => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v);
  const isLimit = v => ['idle', 'long', 'helpers'].includes(v.id) && (v.value === null || Number.isInteger(v.value));
  const isHabits = v => Array.isArray(v) && v.length > 0 && v.every(i => HABITS.some(h => h.id === i));
  const isPlaces = v => v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(x => PLACES.includes(x));
  // Everything the page can ask for. It names a session, never a folder or a file.
  const pickOf = id => { const all = sessionsOf(core.projects); return all.find(s => s.id === id) || (id ? null : latest(all)) || (() => { throw new Error('That session is no longer in the logs.'); })(); };
  const isIds = v => Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every(i => /^[0-9a-f]{12}$/.test(i));
  const need = (ok, v) => { if (!ok) throw Object.assign(new Error('That request isn’t valid.'), { code: 400 }); return v; };
  const get = {
    '/data': q => ({ ...report({ core, daily }, q.get('session')), check: suggest.job, comeBack: daily.settings().comeBack !== false, share: share.status(), mailbox: mailbox.status(), version: update.installed() }),
    '/steps': q => stepsOf(pickOf(q.get('session')).session, Number(q.get('at'))),
    '/time': q => { const from = q.get('from'), to = q.get('to'); need(isDay(from) && isDay(to)); const s = pickOf(q.get('session')); return overview({ core, daily }, s.project, { from, to, only: q.get('only') === '1' ? s.id : undefined }); },
    '/live': q => { const minutes = Number(q.get('minutes') || 10), b = breakdown(daily); need(WINDOWS.includes(minutes)); return live(core.projects, { minutes, want: q.get('session'), off: s => !b.on || b.off.includes(s.id) }); },
    '/cloud': () => { if (daily.live()) mailbox.pull(); return { ...mailbox.status(), chats: mailbox.chats() }; },
    '/replay': q => suggest.replay(pickOf(q.get('session')).project),
    '/habits': q => suggest.habits(pickOf(q.get('session')).project),
    '/tools': q => tools.list(pickOf(q.get('session')).project),
    '/tickets': q => tools.ticketList(pickOf(q.get('session')).project, need(isId(q.get('file')), q.get('file'))),
    '/still': () => ({ ok: true }), // keeps the page's server running while the page stands still
    '/keeping': () => tools.keeping(),
    '/suggest': q => ({ ...suggest.list(pickOf(q.get('session')).project), history: suggest.history() }),
  };
  const post = {
    '/switch': v => { need(typeof v.on === 'boolean' && (v.session === undefined || /^[\w-]{1,100}$/.test(v.session))); setBreakdown(daily, v); },
    '/checks': v => { need((v.when === undefined || WHEN.includes(v.when)) && (v.claude === undefined || typeof v.claude === 'boolean')); suggest.set({ ...(v.when && { when: v.when }), ...(v.claude !== undefined && { claude: v.claude }) }); },
    '/live/set': v => { need(typeof v.on === 'boolean'); daily.set({ live: v.on }); },
    '/update': async () => { daily.save(core.projects); await mailbox.pull(true); },
    '/version/check': () => update.check(),
    // The answer goes out first, as the new version closes this server.
    '/version/install': async () => { const { root, ...r } = await update.install(); if (r.updated) setTimeout(() => next(root, { home: path.dirname(daily.file), dir: core.dir }), 300); return r; },
    '/mailbox': async v => { need(v.repo === null || (typeof v.repo === 'string' && v.repo.length < 500)); if (v.repo === null) await mailbox.disconnect(); else await mailbox.connect(v.repo); },
    '/comeback': v => { need(typeof v.on === 'boolean'); daily.set({ comeBack: v.on }); },
    '/share': v => { need(typeof v.on === 'boolean'); share.turn(v.on); },
    '/check': v => { const { project } = pickOf(v.session); if (v.claude === true) suggest.start(project); else suggest.list(project, { check: true }); },
    '/preview': v => suggest.preview(pickOf(v.session).project, need(isIds(v.ids), v.ids)),
    '/apply': v => ({ id: suggest.apply(pickOf(v.session).project, need(isIds(v.ids), v.ids), String(v.code)) }),
    '/limits/preview': v => suggest.previewLimit(pickOf(v.session).project, need(isLimit(v), v.id), v.value),
    '/limits/apply': v => ({ id: suggest.applyLimit(pickOf(v.session).project, need(isLimit(v), v.id), v.value, String(v.code)) }),
    '/habits/preview': v => suggest.previewHabits(pickOf(v.session).project, need(isHabits(v.ids), v.ids)),
    '/habits/apply': v => ({ id: suggest.applyHabits(pickOf(v.session).project, need(isHabits(v.ids), v.ids), String(v.code)) }),
    '/tickets/preview': v => tools.previewSort(pickOf(v.session).project, need(isId(v.file) && isPlaces(v.states), v.file), v.states),
    '/tickets/apply': v => ({ id: tools.applySort(pickOf(v.session).project, need(isId(v.file) && isPlaces(v.states), v.file), v.states, String(v.code)) }),
    '/tickets/move': v => ({ id: tools.move(pickOf(v.session).project, need(typeof v.ticket === 'string' && v.ticket.length < 100, v.ticket), need(PLACES.includes(v.to), v.to)) }),
    '/keep': v => tools.keep(need(Number.isInteger(v.days), v.days), v.sure),
    '/copies': v => tools.keepCopies(need(v.days === null || Number.isInteger(v.days), v.days), v.sure),
    '/copies/delete': v => tools.deleteCopies(v.sure),
    '/collect': v => tools.at(need(v.at === null || typeof v.at === 'string', v.at), v.sure === true),
    '/undo': v => suggest.undo(String(v.id)),
  };
  // Long logs take a while to read, so a slow read isn't repeated at once.
  const load = () => loading || (Date.now() < ready ? Promise.resolve() : loading = (async () => {
    const t = Date.now();
    try { await core.load(); } finally { ready = Date.now() + 5 * (Date.now() - t); loading = null; }
  })());
  const good = given => { const a = Buffer.from(String(given || '')), b = Buffer.from(key); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type.startsWith('font/') ? type : type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      // Another website can point its own name at this address, so the name is checked.
      if (req.headers.host !== `${HOST}:${server.address().port}`) return send(403, { error: 'Open the page with its own link.' });
      const url = new URL(req.url, `http://${HOST}`), file = FILES[url.pathname];
      if (req.method === 'GET' && file) return send(200, fs.readFileSync(path.join(ASSETS, file[0])), file[1]);
      // No other site can send this header, so no other site can read or change anything.
      if (!good(req.headers['x-page-key'])) return send(403, { error: 'This link is out of date. Type /tokens-on-trial:stats-page in Claude Code to get a new one.' });
      if (req.method === 'GET' && url.pathname === '/ping') return send(200, { ok: true });
      if (req.method === 'POST' && url.pathname === '/stop') { send(200, { ok: true }); return onStop(); }
      onUse();
      if (req.method === 'GET' && Object.hasOwn(get, url.pathname)) { if (daily.live() || !core.projects) await load(); return send(200, get[url.pathname](url.searchParams)); }
      if (req.method === 'POST' && Object.hasOwn(post, url.pathname)) {
        let text = ''; for await (const c of req) { text += c; if (text.length > 200000) return send(413, { error: 'Too long.' }); }
        let v; try { v = JSON.parse(text); } catch { v = null; }
        need(v && typeof v === 'object'); if (url.pathname === '/update') ready = 0; await load(); return send(200, await post[url.pathname](v) || { ok: true });
      }
      send(404, { error: 'Nothing here.' });
    } catch (e) { if (!res.headersSent) send(e.code === 400 ? 400 : 409, { error: e.message }); else res.end(); }
  });
  return server;
}

const listen = (server, port) => new Promise((ok, no) => { server.once('error', no); server.listen(port, HOST, () => { server.off('error', no); ok(server.address().port); }); });

async function serve({ core, daily, idle = IDLE }) {
  const home = path.dirname(daily.file), key = readState(home).key || crypto.randomBytes(18).toString('base64url');
  const build = codeNow(); let used = Date.now();
  const end = () => { server.close(); server.closeAllConnections(); clearInterval(timer); };
  const server = create({ core, daily, key, onUse: () => { used = Date.now(); }, onStop: end });
  // The address it had last keeps an open page and a bookmark working, also after
  // an update. If nothing it knows is free, any port will do.
  let port = 0; for (const p of [readState(home).port, PORT, 0]) { if (p === undefined) continue; try { port = await listen(server, p); break; } catch (e) { if (!p) throw e; } }
  const timer = setInterval(() => { if (Date.now() - used > idle) end(); }, Math.min(idle, 60e3));
  writeFile(stateFile(home), JSON.stringify({ port, key, pid: process.pid, build }));
  try { fs.chmodSync(stateFile(home), 0o600); } catch { /* Windows keeps the home folder private */ }
  return server;
}

async function call(s, method, where) {
  if (!s.port || !s.key) return false;
  try { return (await fetch(`http://${HOST}:${s.port}${where}`, { method, headers: { 'X-Page-Key': s.key }, signal: AbortSignal.timeout(3000) })).ok; } catch { return false; }
}

function openLink(url) {
  const [cmd, ...a] = process.platform === 'win32' ? [system('rundll32'), 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  const p = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: true }); p.on('error', () => {}); p.unref();
}

async function start({ home, dir, open }) {
  let s = readState(home), up = await call(s, 'GET', '/ping');
  if (up && s.build !== codeNow()) { await stop(home); for (let i = 0; i < 30 && up; i++) { await wait(100); up = await call(s, 'GET', '/ping'); } }
  if (!up) {
    fs.mkdirSync(home, { recursive: true });
    const script = path.join(__dirname, 'cli.js');
    const run = `require(${JSON.stringify(script)}).main(['page','serve'],${JSON.stringify({ dir, historyDir: path.join(home, 'history') })}).catch(()=>process.exit(1))`;
    // It runs from its own folder, so it never keeps a project folder busy.
    spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home }).unref();
    for (let i = 0; i < 50 && !up; i++) { await wait(100); s = readState(home); up = await call(s, 'GET', '/ping'); }
    if (!up) throw new Error('The stats page didn’t start. Try again, or restart the computer if it keeps failing.');
  }
  if (open) openLink(link(s));
  return { link: link(s), opened: open, stops: 'by itself, 30 minutes after the page was last open' };
}
const stop = home => call(readState(home), 'POST', '/stop');

module.exports = { start, stop, serve, create, listen, report, breakdown, setBreakdown };
