'use strict';
// The stats page. A small server that answers only this computer, and only
// someone who has the key from the link. It stops by itself when unused.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { remove: wipe } = require('./remove');
const { writeFile } = require('./history'), { runsOf, sessionsOf, helpersOf, lead, latest, isReal } = require('./runs'), { Daily, total } = require('./daily'), { Suggest, WHEN } = require('./suggest'), { Share } = require('./share'), { overview, wide } = require('./overview'), { Tools } = require('./tools'), { log } = require('./log'), { recent } = require('./recent'), { stack } = require('./stack'), { walkAll } = require('./walk'), { detailOf, filesOf } = require('./detail'), online = require('./online'), { Ways, isPlace } = require('./ways'), live = require('./live'), plan = require('./plan'), { HABITS } = require('./habits'), { failedRun } = require('./fails');
const { PLACES } = require('./tickets'), { system } = require('./program');
const { App } = require('./app'), { VERSION, later, newer } = require('./version'), { lock } = require('./lock');
const PORT = 47821, HOST = '127.0.0.1', ASSETS = __dirname;
const FILES = { '/': ['page/index.html', 'text/html'], '/more.js': ['page/more.js', 'text/javascript'], '/walk.js': ['page/walk.js', 'text/javascript'], '/stack.js': ['page/stack.js', 'text/javascript'], '/view.js': ['page/view.js', 'text/javascript'], '/ways.js': ['page/ways.js', 'text/javascript'], '/card.js': ['page/card.js', 'text/javascript'], '/live.js': ['page/live.js', 'text/javascript'], '/picker.js': ['page/picker.js', 'text/javascript'], '/page.js': ['page/page.js', 'text/javascript'], '/page.css': ['page/page.css', 'text/css'],
  '/about.js': ['page/about.js', 'text/javascript'], '/look.css': ['look/look.css', 'text/css'], '/manrope.woff2': ['look/manrope.woff2', 'font/woff2'],
  '/tot-logo.svg': ['look/tot-logo.svg', 'image/svg+xml'], '/tot-icon.svg': ['look/tot-icon.svg', 'image/svg+xml'] };
const stateFile = home => path.join(home, 'page.json');
const readState = home => { try { return JSON.parse(fs.readFileSync(stateFile(home), 'utf8')); } catch { return {}; } };
// Tells one version's code from another's, so an update doesn't leave the old page running.
// Git can write the same file with other line endings, and that isn't another version.
const TEXT = /\.(js|json|css|html|svg|md|txt)$/;
const codeNow = (dir = __dirname) => { const h = crypto.createHash('sha256'), walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const b = fs.readFileSync(f); h.update(e.name).update(TEXT.test(e.name) ? b.toString('latin1').replace(/\r\n/g, '\n') : b); } } }; walk(dir); return h.digest('hex').slice(0, 12); };
const link = s => `http://${HOST}:${s.port}/#${s.key}`;
const wait = ms => new Promise(r => setTimeout(r, ms));

// The zone that times are shown in. Null follows the computer.
const isZone = z => { try { return typeof z === 'string' && /^[A-Za-z][\w+/-]{1,60}$/.test(z) && !!new Intl.DateTimeFormat('en-US', { timeZone: z }); } catch { return false; } };
const zoneOf = daily => { const z = daily.settings().timeZone; return isZone(z) ? z : null; };
// The same settings will drive the overlay, so both always agree.
const breakdown = (daily, s = daily.settings()) => { const b = s.breakdown || {}; return { on: b.on !== false, off: Array.isArray(b.off) ? b.off : [] }; };
function setBreakdown(daily, { session, on }) {
  daily.set(s => {
    const b = breakdown(daily, s);
    if (session) b.off = [...b.off.filter(x => x !== session), ...(on ? [] : [session])].slice(-500); else b.on = on;
    return { breakdown: b };
  });
}

// A whole session, and the project's total with it in, for every folder that has
// the project's name. The total is worked out
// from the same logs, so the session is in it once.
// everywhere: with every other session on this computer, whatever project it's in.
function sumOf({ core, daily }, pick, everywhere) {
  const mine = core.projects.filter(p => everywhere || codeOf(p) === codeOf(pick.project)), runs = runsOf(pick.session, helpersOf(core.projects, pick)), whole = runs.reduce((n, r) => n + r.total, 0) + (pick.session.unknown || []).reduce((n, u) => n + u.tokens, 0);
  const days = daily.daysOfAll(core.projects, name => everywhere || name === pick.project.name), all = Object.values(days).reduce((n, d) => n + total(d), 0);
  return { session: whole, runs: runs.length, others: Math.max(0, all - whole), all: Math.max(all, whole), since: Object.keys(days).sort()[0], everywhere: !!everywhere, byProject: sessionsOf(mine).some(s => s.byProject && s.id !== pick.id) };
}

// Folders with the same name are one line in the project list, which stands for
// all their sessions. The page never names the folders themselves.
const codeOf = p => crypto.createHash('sha256').update(p.name).digest('hex').slice(0, 12);

function report({ core, daily }, want, place) {
  const b = breakdown(daily), every = sessionsOf(core.projects), projects = new Map(); for (const s of every) { const id = codeOf(s.project), p = projects.get(id) || { id, name: s.project.name, roots: new Set() }; projects.set(id, p); p.roots.add(s.project.key); }
  const own = place && every.filter(s => codeOf(s.project) === place), all = own && own.length ? own : every, pick = all.find(s => s.id === want) || latest(all);
  const on = s => !b.off.includes(s.id);
  const out = { every: b.on, projects: [...projects.values()].map(({ id, name, roots }) => ({ id, name, folders: roots.size })), count: all.length, session: null };
  const here = p => !(own && own.length) || codeOf(p) === place, now = Date.now(), stacked = (l, one) => stack(core.projects.filter(here), l.filter(on), { now, all: one, sent: (core.sent || []).filter(x => here(x.project)), off: id => b.off.includes(id) });
  // The first message ever has no session with numbers yet.
  if (!pick) return b.on ? { ...out, stack: stacked([], false) } : out;
  // A session that went on in another folder has two logs with one name.
  const picked = want && pick.id === want ? all.filter(s => s.id === want) : null;
  out.session = { id: pick.id, name: pick.name, began: (pick.session.runs[0] || {}).at || pick.session.steps[0].at, last: pick.last, project: pick.project.name, from: pick.from, titled: pick.titled, on: on(pick), byProject: pick.byProject, runs: null };
  // Trims and tools work on one project's folder. With everything shown that's the newest session's that has one.
  const at = want === pick.id || own && own.length || pick.project.root ? pick : latest(all.filter(s => s.project.root)) || pick; out.edits = { session: at.id, project: at.project.name };
  // What a Claude project did here since then, so it's clear why the page shows an older run.
  const other = all.find(s => s.byProject && s.id !== pick.id && s.last > pick.last);
  const mine = pick.byProject && all.find(s => !s.byProject && isReal(s)); if (mine) out.ownLast = mine.last;
  if (other) out.newer = { last: other.last, working: (runsOf(other.session).pop() || {}).working === true };
  // The slider: the picked session, or every session in the list above.
  if (b.on) { const l = picked || all; out.recent = recent(core.projects, l.filter(on), now, p => filesOf(core, p)); out.recentHidden = picked ? Number(!on(pick)) : l.filter(s => !on(s)).length; }
  // Beside it on the left: the runs of the same sessions.
  if (b.on) { out.stack = stacked(picked || all, !!picked); }
  if (!b.on || !on(pick)) return out;
  const helpers = helpersOf(core.projects, pick), made = runsOf(pick.session, helpers, Date.now(), detailOf(pick.session, filesOf(core, pick.project)));
  // Added here and not in the runs themselves, so it can't end up on the person's own site.
  made.forEach((r, i) => { r.failed = failedRun({ name: pick.name, session: pick.session, helpers }, i ? r.at : 0, i + 1 < made.length ? made[i + 1].at : Infinity); });
  const runs = lead(made.reverse());
  // Counted by Claude Code for the whole session, with no step to put it on.
  out.session.unknown = (pick.session.unknown || []).reduce((n, u) => n + u.tokens, 0);
  out.session.sum = sumOf({ core, daily }, pick, !(own && own.length) && pick.id !== want);
  out.session.count = runs.length; out.session.runs = runs.slice(0, 50);
  return out;
}

// Every session there is to pick, newest first. The page asks for it when the list is opened.
function sessionList(core, place) {
  const every = sessionsOf(core.projects), own = place ? every.filter(s => codeOf(s.project) === place) : every;
  return own.map(s => ({ id: s.id, name: s.name, titled: s.titled, project: s.project.name, from: s.from, began: (s.session.runs[0] || {}).at || s.session.steps[0].at, last: s.last, byProject: s.byProject }));
}
// What the days to a year are about: everything here, a project in all the
// folders that have its name, or the one folder of a picked session.
function spanOf({ core, daily }, place, pick) {
  if (!place) return wide(core, 'All projects', core.projects, () => true);
  const parts = core.projects.filter(p => codeOf(p) === place), name = parts.length ? parts[0].name : pick.project.name;
  return parts.length > 1 || parts.length && daily.gone(core.projects).some(p => p.name === name && Object.keys(p.days).length) ? wide(core, name, parts, n => n === name) : parts[0] || pick.project;
}

function create({ core, daily, mailbox = new Ways({ core, daily }), key, build = codeNow(), exec, machine, onUse = () => {}, onSeen = () => {}, onLeave = () => {}, onStart = () => {}, onStop = () => {} }) {
  // Asked for here, because the shortcut needs this file too.
  const shortcut = require('./shortcut'), at = { home: path.dirname(daily.file), core, daily, exec, machine };
  // Read once, so a page that's open keeps working while its folder is replaced.
  const files = Object.fromEntries(Object.entries(FILES).map(([k, [f, type]]) => [k, [k === '/' ? fs.readFileSync(path.join(ASSETS, f), 'utf8').replace('{{version}}', VERSION) : fs.readFileSync(path.join(ASSETS, f)), type]]));
  let loading = null, ready = 0, paused = null; const app = new App(machine && machine.appDir), readsApp = () => daily.settings().appFiles === true; core.app = () => readsApp() ? app.read() : null;
  const suggest = new Suggest({ core, daily }), share = new Share({ core, daily }), tools = new Tools({ core, daily, exec, machine });
  const isDay = v => v === null || /^\d{4}-\d\d-\d\d$/.test(v), isId = v => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v);
  const isLimit = v => ['idle', 'long', 'helpers'].includes(v.id) && (v.value === null || Number.isInteger(v.value));
  const isHabits = v => Array.isArray(v) && v.length > 0 && v.every(i => HABITS.some(h => h.id === i));
  const isPlaces = v => v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(x => PLACES.includes(x));
  // Everything the page can ask for. It names a session, never a folder or a file.
  const pickOf = id => { const all = sessionsOf(core.projects); return all.find(s => s.id === id) || (id ? null : latest(all)) || (() => { throw new Error('That session is no longer in the logs.'); })(); };
  // Cowork, and a session whose folder isn't known, have no project files to change.
  // A change always says which session it's for, so it can't land on whichever is newest.
  const folderOf = id => { need(typeof id === 'string' && id); const p = pickOf(id).project; if (!p.root) throw new Error(`${p.name} has no project folder, so there’s nothing to change there. Pick another project at the top.`); return p; };
  const isIds = v => Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every(i => /^[0-9a-f]{12}$/.test(i));
  const need = (ok, v) => { if (!ok) throw Object.assign(new Error('That request isn’t valid.'), { code: 400 }); return v; };
  // A newer copy than this one, and whether the icon opens it already.
  const updateOf = () => { const v = newer(at.home); return v && { version: v, icon: shortcut.status(daily, machine).on && shortcut.opens(at.home) === v }; };
  const get = {
    '/data': q => ({ ...report({ core, daily }, q.get('session'), q.get('project')), check: suggest.job, comeBack: daily.settings().comeBack !== false, openDone: daily.settings().openDone !== false, share: share.status(), shortcut: shortcut.status(daily, machine), live: live.status(daily), plan: plan.status(at), zone: zoneOf(daily), app: { on: readsApp(), found: app.found(), ...core.seenInApp }, online: online.show(path.dirname(daily.file), Date.now(), mailbox.chats()), mailbox: mailbox.status(), signing: mailbox.signing(), build, version: VERSION, update: updateOf() }),
    '/walk': q => { const p = pickOf(q.get('session')), b = breakdown(daily); need(b.on && !b.off.includes(p.id)); return walkAll({ projects: core.projects, wordsOf: core.adapter.wordsOf, files: x => filesOf(core, x.project) }, [p, ...sessionsOf(core.projects).filter(x => x.id === p.id && x.session !== p.session)], Number(q.get('at'))); },
    '/time': q => { const from = q.get('from'), to = q.get('to'); need(isDay(from) && isDay(to)); const pick = pickOf(q.get('session')); return overview({ core, daily }, q.get('wide') === '1' ? spanOf({ core, daily }, q.get('project'), pick) : pick.project, { from, to }); },
    '/sessions': q => sessionList(core, q.get('project')),
    '/log': q => { const n = Number(q.get('count')), b = breakdown(daily); need(Number.isInteger(n) && n > 0 && n <= 5000); const project = q.get('project') || null, session = q.get('session') || null; return b.on ? log({ core, off: id => b.off.includes(id), only: project && (p => codeOf(p) === project), session }, n) : { turnedOff: true, count: 0, hidden: 0, list: [] }; },
    '/replay': q => { const p = pickOf(q.get('session')).project; return p.root ? suggest.replay(p) : { none: true }; },
    '/habits': q => suggest.habits(pickOf(q.get('session')).project),
    '/tools': q => tools.list(pickOf(q.get('session')).project),
    '/tickets': q => tools.ticketList(pickOf(q.get('session')).project, need(isId(q.get('file')), q.get('file'))),
    '/keeping': () => tools.keeping(),
    '/suggest': q => ({ ...suggest.list(pickOf(q.get('session')).project), history: suggest.history() }),
  };
  const post = {
    // The logs were read just now, so what the page asks for next is up to date.
    '/now': () => { const pick = latest(sessionsOf(core.projects)); if (!pick) throw new Error('There’s no session to count yet. Send Claude Code a message on this computer first.'); return sumOf({ core, daily }, pick, true); },
    '/switch': v => { need(typeof v.on === 'boolean' && (v.session === undefined || /^[\w-]{1,100}$/.test(v.session))); setBreakdown(daily, v); },
    '/checks': v => { need((v.when === undefined || WHEN.includes(v.when)) && (v.claude === undefined || typeof v.claude === 'boolean')); suggest.set({ ...(v.when && { when: v.when }), ...(v.claude !== undefined && { claude: v.claude }) }); },
    '/comeback': v => { need(typeof v.on === 'boolean'); daily.set({ comeBack: v.on }); },
    '/appfiles': v => { need(typeof v.on === 'boolean'); daily.set({ appFiles: v.on }); },
    '/opendone': v => { need(typeof v.on === 'boolean'); daily.set({ openDone: v.on }); },
    '/live': v => { need((v.on === undefined || typeof v.on === 'boolean') && (v.wait === undefined || live.isWait(v.wait))); return live.set(daily, { ...(v.on !== undefined && { on: v.on }), ...(v.wait !== undefined && { wait: v.wait }) }); },
    '/hours': v => { need(v.hours === null || (v.hours && typeof v.hours.from === 'string' && typeof v.hours.to === 'string')); return live.setHours(at, v.hours, v.sure === true); },
    '/plan/preview': v => { need(typeof v.on === 'boolean'); return plan.preview(at, v.on); },
    '/plan/apply': v => { need(typeof v.on === 'boolean'); return plan.apply(at, v.on, String(v.code)); },
    '/zone': v => { need(v.zone === null || isZone(v.zone)); daily.set({ timeZone: v.zone }); },
    '/shortcut': v => { need(typeof v.on === 'boolean'); return v.on ? shortcut.add(at) : shortcut.remove(at); },
    '/share': v => { need(typeof v.on === 'boolean'); share.turn(v.on); },
    '/online/connect': v => { need(isPlace(v.place) && ['repo', 'address', 'client', 'secret'].every(k => v[k] === undefined || typeof v[k] === 'string' && v[k].length < 1000)); return mailbox.connect(v); },
    '/online/code': v => mailbox.code(need(typeof v.code === 'string' && v.code.length < 3000, v.code)),
    '/online/cancel': () => mailbox.stop(),
    // These hold a key, so they're only given when the person presses Copy.
    '/online/settings': v => ({ text: mailbox.settings(need(isPlace(v.place), v.place)) }),
    '/online/disconnect': async v => ({ done: await mailbox.disconnect(need(isPlace(v.place), v.place)) }),
    '/check': v => { const project = folderOf(v.session); if (v.claude === true) return suggest.start(project); if (suggest.job && !suggest.job.running && suggest.job.error) suggest.job = null; suggest.list(project, { check: true }); },
    '/preview': v => suggest.preview(folderOf(v.session), need(isIds(v.ids), v.ids)),
    '/apply': v => ({ id: suggest.apply(folderOf(v.session), need(isIds(v.ids), v.ids), String(v.code)) }),
    '/limits/preview': v => suggest.previewLimit(folderOf(v.session), need(isLimit(v), v.id), v.value),
    '/limits/apply': v => ({ id: suggest.applyLimit(folderOf(v.session), need(isLimit(v), v.id), v.value, String(v.code)) }),
    '/habits/preview': v => suggest.previewHabits(folderOf(v.session), need(isHabits(v.ids), v.ids)),
    '/habits/apply': v => ({ id: suggest.applyHabits(folderOf(v.session), need(isHabits(v.ids), v.ids), String(v.code)) }),
    '/tickets/preview': v => tools.previewSort(folderOf(v.session), need(isId(v.file) && isPlaces(v.states), v.file), v.states),
    '/tickets/apply': v => ({ id: tools.applySort(folderOf(v.session), need(isId(v.file) && isPlaces(v.states), v.file), v.states, String(v.code)) }),
    '/tickets/move': v => ({ id: tools.move(folderOf(v.session), need(typeof v.ticket === 'string' && v.ticket.length < 100, v.ticket), need(PLACES.includes(v.to), v.to)) }),
    '/keep': v => tools.keep(need(Number.isInteger(v.days), v.days), v.sure),
    '/copies': v => tools.keepCopies(need(v.days === null || Number.isInteger(v.days), v.days), v.sure),
    '/copies/delete': v => tools.deleteCopies(v.sure),
    '/collect': v => tools.at(need(v.at === null || typeof v.at === 'string', v.at), v.sure === true),
    '/undo': v => suggest.undo(String(v.id)),
  };
  // Long logs take a while to read, so a slow read isn't repeated at once.
  // Someone who asks for the count right now gets a read that started after they asked.
  const load = async now => { if (now) { await Promise.resolve(loading).catch(() => {}); ready = 0; } if (!paused) return read(); };
  const read = () => loading || (Date.now() < ready ? Promise.resolve() : loading = (async () => {
    const t = Date.now();
    try { await core.load(); } finally { ready = Date.now() + 5 * (Date.now() - t); loading = null; }
  })());
  // Stopped from the page: nothing is read or changed any more. It only keeps
  // listening for Start, because a web page can't start a program that has ended.
  const pause = (why = 'you') => {
    if (!paused) { paused = { at: Date.now(), why }; suggest.stop(); const now = paused; Promise.resolve(loading).catch(() => {}).then(() => { if (paused === now) core.forget(); }); }
    return paused;
  };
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
      const url = new URL(req.url, `http://${HOST}`), file = Object.hasOwn(files, url.pathname) && files[url.pathname];
      if (req.method === 'GET' && file) return send(200, file[0], file[1]);
      // No other site can send this header, so no other site can read or change anything.
      if (!good(req.headers['x-page-key'])) return send(403, { error: 'This link doesn’t work any more. Open the page with the Tokens On Trial icon if you added one, or type /tokens-on-trial:stats-page in Claude Code.' });
      // A command asks too, and only the page can press Start.
      const tab = String(req.headers['x-page-open'] || '').slice(0, 40);
      if (tab && req.method === 'POST' && (url.pathname === '/closed' || url.pathname === '/asleep')) { onLeave(tab, url.pathname === '/asleep'); return send(200, { ok: true }); }
      if (tab) onSeen(tab);
      const rest = () => send(423, { error: 'The stats page is stopped. Press Start first.', paused });
      if (req.method === 'GET' && url.pathname === '/ping') return send(200, { ok: true, live: live.status(daily), ...(paused && { paused }) });
      if (req.method === 'POST' && url.pathname === '/stop') { send(200, { ok: true }); return onStop(); }
      if (req.method === 'POST' && url.pathname === '/pause') return send(200, { ok: true, stopped: pause() });
      if (req.method === 'POST' && url.pathname === '/start') { const was = !!paused; if (was) { paused = null; ready = 0; } onStart(was); onUse(); return send(200, { ok: true }); }
      if (paused) return rest();
      onUse();
      if (req.method === 'GET' && Object.hasOwn(get, url.pathname)) { if (url.pathname === '/data') mailbox.pull(url.searchParams.get('now') === '1').catch(() => {}); await load(url.searchParams.get('now') === '1'); if (paused) return rest(); return send(200, get[url.pathname](url.searchParams)); }
      if (req.method === 'POST' && Object.hasOwn(post, url.pathname)) {
        let text = ''; for await (const c of req) { text += c; if (text.length > 200000) return send(413, { error: 'Too long.' }); }
        let v; try { v = JSON.parse(text); } catch { v = null; }
        need(v && typeof v === 'object');
        // The Claude app's files can be turned off again even when reading them fails.
        if (url.pathname === '/appfiles') ready = 0; else await load(url.pathname === '/now'); if (paused) return rest(); return send(200, await post[url.pathname](v) || { ok: true });
      }
      send(404, { error: 'Nothing here.' });
    } catch (e) { if (!res.headersSent) send(e.code === 400 ? 400 : 409, { error: e.message }); else res.end(); }
  });
  server.on('close', () => { suggest.stop(); mailbox.stop(); });
  return Object.assign(server, { pause, paused: () => paused, asking: () => !!(suggest.job && suggest.job.running) });
}

const listen = (server, port) => new Promise((ok, no) => { server.once('error', no); server.listen(port, HOST, () => { server.off('error', no); ok(server.address().port); }); });

async function serve({ core, daily, idle, grace = 10e3 }) {
  const home = path.dirname(daily.file), key = readState(home).key || crypto.randomBytes(18).toString('base64url');
  const build = codeNow(); let over = live.watch(daily, idle), used = Date.now(), quiet = Infinity;
  // Counted in checks and not by the clock, so a page gets the time to ask again after the computer slept.
  const every = Math.min(idle || 20e3, 20e3);
  const end = () => { server.close(); server.closeAllConnections(); clearInterval(timer); };
  const server = create({ core, daily, key, build, onUse: () => { used = Date.now(); }, onStop: end, onStart: was => { if (was) over = live.watch(daily, idle); opened = tabs.size > 0; },
    // A request can come in after the word that its page has closed.
    onSeen: id => { quiet = 0; if (gone.has(id)) return; opened = true; lost = false; tabs.set(id, { quiet: 0 }); },
    onLeave: (id, asleep) => { if (asleep) { if (tabs.has(id)) tabs.get(id).asleep = true; } else { gone.add(id); if (!tabs.delete(id)) return; left = Date.now(); setTimeout(closed, grace).unref(); } } });
  // Live with nobody looking reads for nothing, and Claude Code keeps its logs
  // anyway. So it pauses when the last page is closed, with some time for a
  // reload, and once a check that the person asked Claude for is done. A program
  // that no page was opened for, such as one a set hour turned on, waits for one.
  const tabs = new Map(), gone = new Set(); let opened = false, left = 0, lost = false;
  const closed = () => { if (opened && !tabs.size && Date.now() - left >= grace && !server.paused() && !server.asking() && live.status(daily).on) server.pause(lost ? 'lost' : 'closed'); };
  // The usual port keeps a bookmark working. If it's taken, any free one will do.
  const port = await listen(server, PORT).catch(() => listen(server, 0));
  const timer = setInterval(() => { // Another program has taken over, and Stop would only reach that one.
    const other = readState(home).pid; if (other && other !== process.pid) return end();
    // Someone who left the page open can start it again from there. An open page is heard from about every minute.
    quiet += every; const p = server.paused();
    // A browser that crashed, or dropped a page to save memory, can't say so. One that put a page to sleep says so first.
    for (const [id, t] of tabs) if ((t.quiet += every) > (t.asleep ? 864e5 : 24e4)) { tabs.delete(id); lost = true; }
    closed();
    if (p ? p.why === 'time' && quiet > 864e5 : over(used)) { if (!p && quiet < 18e4) server.pause('time'); else end(); } }, every);
  writeFile(stateFile(home), JSON.stringify({ port, key, pid: process.pid, build, version: VERSION }));
  try { fs.chmodSync(stateFile(home), 0o600); } catch { /* Windows keeps the home folder private */ }
  return server;
}

async function reach(s, method, where) {
  if (!s.port || !s.key) return null;
  try { const r = await fetch(`http://${HOST}:${s.port}${where}`, { method, headers: { 'X-Page-Key': s.key }, signal: AbortSignal.timeout(3000) }); return r.ok ? r : null; } catch { return null; }
}
const call = async (...a) => !!await reach(...a);

function openLink(url) {
  const [cmd, ...a] = process.platform === 'win32' ? [system('rundll32'), 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  const p = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: true }); p.on('error', () => {}); p.unref();
}

// Two starts at once would leave two programs, and Stop knows only one of them.
// So one starts it and the other waits.
const running = home => call(readState(home), 'GET', '/ping');
// On, and not just waiting for Start.
const awake = async home => { const r = await reach(readState(home), 'GET', '/ping'); return !!r && !(await r.json().catch(() => ({}))).paused; };

async function start({ home, dir, open }) {
  const daily = new Daily(home); let free = lock(home);
  for (let i = 0; i < 260 && !free; i++) { await wait(100); free = lock(home); }
  try { return await startOnce({ home, dir, open, daily }); } finally { if (free) free(); }
}
async function startOnce({ home, dir, open, daily }) {
  let s = readState(home), up = await call(s, 'GET', '/ping');
  // An older copy of the plugin, such as the Claude app's own, leaves a newer page running.
  if (up && s.build !== codeNow() && !later(s.version)) { await stop(home); for (let i = 0; i < 30 && up; i++) { await wait(100); up = await call(s, 'GET', '/ping'); } }
  if (!up) {
    fs.mkdirSync(home, { recursive: true });
    const script = path.join(__dirname, 'cli.js');
    const run = `require(${JSON.stringify(script)}).main(['page','serve'],${JSON.stringify({ dir, historyDir: path.join(home, 'history') })}).catch(()=>process.exit(1))`;
    // It runs from its own folder, so it never keeps a project folder busy.
    spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home }).unref();
    for (let i = 0; i < 150 && !up; i++) { await wait(100); s = readState(home); up = await call(s, 'GET', '/ping'); }
    if (!up) throw new Error('The stats page didn’t start. Try again, or restart the computer if it keeps failing.');
  }
  await call(s, 'POST', '/start');
  if (open) openLink(link(s));
  return { link: link(s), version: s.version, opened: open, stops: live.stops(live.status(daily)) };
}
// Keeps one that is on from pausing for a page that was closed just before.
const keep = home => call(readState(home), 'POST', '/start');
const stop = home => call(readState(home), 'POST', '/stop');

module.exports = { sessionList, codeOf, start, keep, stop, serve, running, awake, codeNow, openLink, create, listen, report, breakdown, setBreakdown };
