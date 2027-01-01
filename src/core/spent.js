'use strict';
// What each trim used: the messages that made it, and the trials that tested it.
// All of it is counted by Claude Code, nothing is estimated. Claude Code deletes
// its logs, so what was found is kept in a small file: numbers, dates and ids.
const fs = require('fs'), path = require('path');
const { sessionsOf } = require('./runs'), { runsWith } = require('./log'), { writeFile, isTrim } = require('./history'), { lessIn } = require('./report'), { codeOf } = require('./daily');
const OWN = /^\/tokens-on-trial:/, MAKE = { starts: /^\/tokens-on-trial:(?:trim-suggester|duplicate-finder|hide-or-cut|description-tuner|connector-check)\b/, does: ['apply', 'cuts'] }, TEST = { starts: /^\/tokens-on-trial:trial-runner\b/, does: ['trial'] };
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }, time = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v), entries = v => isMap(v) ? Object.entries(v).filter(([, x]) => isMap(x)) : [], cost = v => isMap(v) && Number.isFinite(v.tokens) ? v : null, saidBy = v => isMap(v) && v.unclear ? { unclear: true } : cost(v);

// Finds the message that did something at one moment, and adds up the ones that
// led to it: from the command that began it, only those that ran the plugin.
// A message is counted once, so two trims made together don't both pay for it.
// partial: the beginning wasn't found, so there may be more.
function finder(p) {
  let all = null; const used = new Set();
  const read = () => all = all || sessionsOf([p]).filter(s => s.session.steps.some(x => x.did.some(d => d.tot))).map(s => ({ id: s.id, runs: runsWith(s, [p]) }));
  const ran = (r, does) => r.calls.some(c => c.tot && (!does || !c.tot.length || c.tot.some(n => does.includes(n))));
  // The message at that moment, and the command it goes back to. With two that fit equally well, neither is taken.
  // When the change names its chat, no other will do, also when that chat's log is gone.
  const find = (at, kind, session) => {
    let l = []; for (const s of read()) { const j = s.runs.findLastIndex(r => r.at <= at); if (j < 0 || at > s.runs[j].end || !ran(s.runs[j], kind.does)) continue; let i = j; while (i >= 0 && !kind.starts.test(s.runs[i].name)) i--; l.push({ s, i, j }); }
    if (session) l = l.filter(x => x.s.id === session); else if (l.some(x => x.i >= 0)) l = l.filter(x => x.i >= 0);
    return l.length > 1 ? 'unclear' : l[0] || null;
  };
  const add = list => { let tokens = 0, fresh = 0; for (const [s, r] of list) { const key = `${s.id} ${r.at}`; if (used.has(key)) continue; used.add(key); tokens += r.total; fresh++; } return { tokens, fresh }; };
  const chain = ({ s, i, j }, kind) => { const out = []; let mine = true; for (let k = i < 0 ? j : i; k <= j; k++) { const r = s.runs[k], own = OWN.test(r.name); if (own) mine = kind.starts.test(r.name); if (k === j || mine && (own || ran(r))) out.push([s, r]); } return out; };
  return {
    made(at, session) { const f = find(at, MAKE, session); if (!f) return null; if (f === 'unclear') return { unclear: true }; const a = add(chain(f, MAKE)); return { tokens: a.tokens, chat: f.s.id, ...(!a.fresh && { shared: true }), ...(f.i < 0 && { partial: true }) }; },
    // A trial can be stopped and started again, also in another chat, so everything that ran it from start to end counts.
    tested(from, to) {
      const [a, b] = [from, to].map(t => { const f = find(t, TEST); return f === 'unclear' ? null : f; }); if (!a && !b) return null;
      const main = [...new Set([a, b].filter(Boolean).map(f => f.s.id))], runs = r => r.calls.some(c => c.tot && c.tot.includes('trial'));
      // Another chat counts only when it ran a trial itself, together with what led to that.
      const between = read().flatMap(s => s.runs.flatMap((r, j) => {
        if (r.at <= from || r.at > to) return []; if (main.includes(s.id)) return TEST.starts.test(r.name) || runs(r) ? [[s, r]] : []; if (!runs(r)) return [];
        let i = j; while (i >= 0 && !TEST.starts.test(s.runs[i].name)) i--; return chain({ s, i, j }, TEST);
      }));
      return { tokens: add([...(a ? chain(a, TEST) : []), ...between, ...(b ? chain(b, TEST) : [])]).tokens, chat: main.join(' '), ...((!a || !b || a.i < 0) && { partial: true }) };
    },
  };
}

// The trials of one change. Their sessions leave no logs, so each result says what it used.
function trialsOf(home, id) {
  const top = path.join(home, 'trials'); let all; try { all = fs.readdirSync(top); } catch { return []; }
  return all.filter(d => d.startsWith(id + '-') && /^[0-9a-f]{10}$/.test(d.slice(id.length + 1))).map(d => {
    const dir = path.join(top, d), done = json(path.join(dir, 'outcome.json')), from = time(path.join(dir, 'key.json'));
    if (isMap(done)) { const n = Number.isFinite(done.tokens); return { name: d, from, at: time(path.join(dir, 'outcome.json')), done: true, tokens: n ? done.tokens : null, missing: !n || !!done.tokensMissing }; }
    return { name: d, from, at: Math.max(from, time(path.join(dir, 'results')), time(path.join(dir, 'open'))), done: false, ...require('./trial').used(dir) };
  });
}

const fileOf = home => path.join(home, 'trim-costs.json');
// Null when the file is there but can't be read, so it's never written over then.
function readSaved(home) {
  let t; try { t = fs.readFileSync(fileOf(home), 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { trims: {} } : null; }
  try { return { trims: Object.fromEntries(entries(JSON.parse(t).trims).map(([k, v]) => [k, { make: saidBy(v.make), tests: Object.fromEntries(entries(v.tests).map(([n, x]) => [n, { ...x, tokens: Number.isFinite(x.tokens) ? x.tokens : null, chat: cost(x.chat) }])), edges: isMap(v.edges) ? Object.fromEntries(Object.entries(v.edges).filter(([, e]) => Array.isArray(e) && e.length === 2 && e.every(Number.isFinite))) : {}, less: isMap(v.less) ? Object.fromEntries(Object.entries(v.less).filter(([, n]) => Number.isFinite(n))) : {} }])) }; } catch { return { trims: {}, broken: true }; }
}
// less: the sessions that didn't load what a trim changed. One whose log is gone keeps what was found.
function lessOf(p, r, was) { const here = new Set(p.sessions.map(codeOf)); return { ...Object.fromEntries(Object.entries(was).filter(([c]) => !here.has(c))), ...lessIn(p, r) }; }
// Once the right chat's log is gone, another one can seem to fit, so the chat that was found first stays.
const most = (now, was) => !was ? now || null : !now || was.unclear || now.chat !== was.chat ? was : now.unclear || was.tokens > now.tokens || was.tokens === now.tokens && now.partial ? was : now;

function look(core, p) {
  const home = path.dirname(core.history.dir), list = core.history.list().filter(r => isTrim(r) && (r.project === p.key || r.project === p.root)), saved = (readSaved(home) || { trims: {} }).trims, chat = finder(p), found = {}, checks = new Set(), events = [], trials = [];
  for (const r of list) {
    const was = saved[r.id] || { make: null, tests: {}, edges: {}, less: {} }, f = found[r.id] = { make: null, tests: {}, edges: was.edges, less: lessOf(p, r, was.less) };
    events.push({ at: Date.parse(r.at), go: () => {
      // The page itself uses no tokens. A check with Claude does, and the first trim from it carries that.
      if (r.via === 'page') { const c = r.check; f.make = !c ? { tokens: 0, page: true } : checks.has(c.at) ? { tokens: 0, shared: true } : cost(c) ? { tokens: c.tokens } : null; if (c) checks.add(c.at); }
      else f.make = most(chat.made(Date.parse(r.at), r.session), was.make);
    } });
    for (const t of trialsOf(home, r.id)) { trials.push(t); events.push({ at: t.at, go: () => { f.tests[t.name] = { ...t, chat: t.done ? most(chat.tested(t.from, t.at), (was.tests[t.name] || {}).chat) : null }; } }); }
    // One whose folder was deleted before it was done.
    for (const [n, t] of Object.entries(was.tests)) if (!trials.some(x => x.name === n)) f.tests[n] = t.done ? t : { ...t, done: true, missing: true };
  }
  events.sort((a, b) => a.at - b.at).forEach(e => e.go());
  // Two trials at the same time can't be told apart in the chats.
  for (const f of Object.values(found)) for (const [n, t] of Object.entries(f.tests)) if (t.chat && trials.some(x => x.name !== n && x.from < t.at && x.at > t.from)) t.chat.partial = true;
  return found;
}

// { [change id]: { make, test, ... } } for one project. make and test are tokens, or null when
// nothing says how many. makeWhole and testWhole are false when there may be more.
function spent(core, p) {
  return Object.fromEntries(Object.entries(look(core, p)).map(([id, { make: m, tests, edges, less }]) => {
    const make = cost(m);
    const l = Object.values(tests), known = l.filter(t => t.tokens !== null || t.chat), makeWhole = !!make && !make.partial, testWhole = l.every(t => t.done && !t.missing && t.chat && !t.chat.partial);
    const test = !l.length ? 0 : known.length ? known.reduce((n, t) => n + (t.tokens || 0) + (t.chat ? t.chat.tokens : 0), 0) : null;
    return [id, { make: make ? make.tokens : null, test, trials: l.length, running: l.some(t => !t.done), makeWhole, testWhole, complete: makeWhole && testWhole, shared: !!(make && make.shared), page: !!(make && make.page), how: 'measured', edges, less }];
  }));
}

// Runs with the daily numbers, and stops when those are turned off.
function keep(core, projects) {
  const home = path.dirname(core.history.dir), was = readSaved(home); if (!was) return;
  const ids = new Set(core.history.list().map(r => r.id)), now = Object.fromEntries(Object.entries(was.trims).filter(([id]) => ids.has(id)));
  for (const p of projects) if (p.root) Object.assign(now, look(core, p));
  // A damaged file is set aside, never written over.
  if (was.broken) fs.renameSync(fileOf(home), fileOf(home).replace(/\.json$/, `-damaged-${Date.now()}.json`));
  if (JSON.stringify(now) !== JSON.stringify(was.trims)) writeFile(fileOf(home), JSON.stringify({ version: 1, trims: now }));
}

module.exports = { spent, keep };
