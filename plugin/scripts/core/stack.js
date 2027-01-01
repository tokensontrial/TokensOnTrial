'use strict';
// The stack of runs beside the time slider: what Claude is working on now, then
// every run that finished, newest first. It's read from Claude Code's own logs.
const { runsOf, sessionsOf, helpersOf, isWorking, nameOf } = require('./runs'), { WINDOWS } = require('./recent');
const DAY = 864e5, WAIT = 6e5, MOST = 300, OLDER = 20;
const STOPPED = 'You stopped Claude', isOwn = t => /^\/tokens-on-trial:/.test(t || '');
// Claude Code answers these itself, so no tokens will come for them.
const LOCAL = /^\/(?:add-dir|agents|bug|clear|color|compact|config|context|copy|cost|diff|doctor|effort|exit|export|extra-usage|fast|feedback|help|hooks|ide|keybindings|login|logout|mcp|memory|mobile|model|permissions|plugins?|privacy-settings|quit|reload-plugins|release-notes|remote-control|rename|resume|rewind|sandbox|skills|stats|status|statusline|tasks|terminal-setup|theme|upgrade|usage|vim)\b/;

// A message that was sent, but whose first step hasn't finished. The log has the
// message at once, and the tokens only when a step is done.
function waitingIn(s, now = Date.now()) {
  const r = s.runs[s.runs.length - 1], n = s.runs.length - 1; if (!r || !r.text || r.text === STOPPED || LOCAL.test(r.text) || s.lastRun >= n || s.steps.some(x => x.run >= n)) return null;
  if (now - Math.max(r.at, s.changed || 0) > WAIT || (s.gaveUp || []).some(g => g.at >= r.at) || (s.stops || []).some(t => t >= r.at)) return null;
  return r;
}
// The last step of each run, in the order of runsOf. Worked out once for each reading of a log.
const known = new WeakMap(), lastSteps = steps => { let l = known.get(steps); if (!l) { const m = new Map(); for (const x of steps) m.set(x.run, x); known.set(steps, l = [...m]); } return l; };
// done, or working, or stopped by the person, or quiet: it ended in the middle of
// something, which can also mean that it waits for an answer.
// A stopped run also gets the time of that, which can be long after its last step.
// runs: the session's runs, as runsOf gives them. i: which of them.
function stateOf(s, runs, i, now) {
  const r = runs[i], [no, x] = lastSteps(s.steps)[i];
  // What was said next, also when it has no step yet.
  const next = s.runs.slice(no + 1).find(r => r.text !== STOPPED), until = next ? next.at : Infinity;
  const halt = (s.stops || []).find(t => t >= r.at && t <= until); if (halt) { r.stopped = halt; return 'stopped'; }
  // Someone can write while Claude works, and it goes on from there. After a long silence, it was left.
  if (next || runs[i + 1]) return x.stop === 'tool_use' && until - x.at > WAIT ? 'quiet' : 'done';
  if (isWorking(s, now)) return 'working';
  // A reply is written to the log piece by piece, and only the last piece says how it ended.
  if (!x.stop) return now - Math.max(x.at, s.changed || 0) < 6e4 ? 'working' : 'done';
  return x.stop === 'tool_use' ? 'quiet' : 'done';
}

// A session that went on in another folder has two logs with one name, and a run can be in both.
// Each holds other steps of it, so they're one row with the tokens of both, in the state of the one with the newest step of its own.
function merged(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.session} ${r.at}`, o = by.get(k); if (!o) { by.set(k, r); continue; }
    const [x, y] = r.lastOwn > o.lastOwn ? [r, o] : [o, r], steps = x.steps + y.steps;
    by.set(k, { ...x, steps, helperCount: x.helperCount + y.helperCount, total: x.total + y.total, end: Math.max(x.end, y.end), last: Math.max(x.last, y.last), state: x.state === 'waiting' && steps ? 'working' : x.state, used: x.used && y.used ? x.used.map((n, i) => n + y.used[i]) : x.used || y.used });
  }
  return [...by.values()];
}
// used in a row: its tokens in each of the slider's windows, if it has any there.
// list: the sessions to show, as sessionsOf gives them. all: every run of them, for one picked session.
function stack(projects, list, { now = Date.now(), all = false, sent = [], off = () => false } = {}) {
  const rows = [], since = now - DAY, late = [{ sessions: projects.flatMap(p => p.sessions).filter(h => h.helper && h.steps.some(x => x.at > since && x.at <= now)) }], row = (id, project, s, r) => ({ session: id, project: project.name, byProject: !!s.byProject, app: !!(s.cowork || s.session && s.session.cowork), from: s.from || undefined, name: s.name, own: isOwn(r.text), at: r.at, end: r.end, text: r.text, steps: r.steps, helperCount: r.helperCount || 0, total: r.total, state: r.state, used: r.used, stopped: r.stopped, last: Math.max(r.end, r.last || 0), lastOwn: r.lastOwn || r.at }); let older = 0;
  for (const s of list) {
    const w = waitingIn(s.session, now); if (w) rows.push(row(s.id, s.project, s, { ...w, end: w.at, steps: 0, total: 0, state: 'waiting' }));
    if (!all && s.last <= since && older >= OLDER && !helpersOf(late, s).length) continue;
    const runs = runsOf(s.session, helpersOf(projects, s), now, null, WINDOWS);
    runs.forEach((r, i) => { r.state = stateOf(s.session, runs, i, now); if (r.end <= since) older++; rows.push(row(s.id, s.project, s, r)); });
  }
  // A new session has no steps yet, so it isn't in the list above.
  const begun = [...sent, ...projects.flatMap(p => p.sessions.filter(s => !s.helper && !s.steps.length).map(session => ({ session, project: p })))];
  if (!all) for (const { session: s, project } of begun) { const id = nameOf(s.file), w = off(id) ? null : waitingIn(s, now); if (w) rows.push(row(id, project, { byProject: s.byProject, cowork: s.cowork, from: s.from, name: s.title }, { ...w, end: w.at, steps: 0, total: 0, state: 'waiting' })); }
  const live = r => r.state === 'waiting' || r.state === 'working', one = merged(rows), a = one.filter(live).sort((x, y) => y.at - x.at), b = one.filter(r => !live(r)).sort((x, y) => y.last - x.last || y.at - x.at);
  const inDay = b.filter(r => r.last > since).length;
  return [...a, ...b.slice(0, all ? MOST : Math.min(MOST, inDay + OLDER))].map(({ lastOwn, ...r }) => r);
}
module.exports = { stack, waitingIn, stateOf };
