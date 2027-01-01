'use strict';
// The Log tab: every run, newest first, and what Claude did in it. It's read
// from Claude Code's own logs, so nothing is written down twice and no tokens
// are used. Changes made with this plugin are in the same list.
const path = require('path');
const { runsOf, placeOf, sessionsOf, helpersOf, label } = require('./runs'), { stateOf } = require('./stack');
const MOST = 40, EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']), LOOKS = new Set(['Grep', 'Glob', 'LS']), SHELL = new Set(['Bash', 'PowerShell']);

// One list for each kind of thing. A file counts once, however often it was used.
function doneIn(calls, short) {
  const changed = new Map(), read = new Map(), ran = [], helpers = [], web = [], apps = new Map(), skills = []; let searches = 0, failed = 0;
  const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const c of calls) {
    if (EDITS.has(c.name)) { if (c.file && !c.failed) add(changed, short(c.file)); }
    else if (c.name === 'Read') { if (c.file && !c.failed) add(read, short(c.file)); }
    else if (LOOKS.has(c.name)) searches++;
    else if (SHELL.has(c.name)) { ran.push({ name: c.what || 'A command', failed: c.failed }); if (c.failed) failed++; }
    else if (/^(Agent|Task)$/.test(c.name)) helpers.push({ name: c.what || 'A helper agent', failed: c.failed });
    else if (/^Web/.test(c.name)) web.push({ name: c.what || 'A web page' });
    else if (c.name === 'Skill') skills.push({ name: c.skill || 'A skill' });
    else if (c.name.startsWith('mcp__')) add(apps, label(c.name));
  }
  const files = m => ({ count: m.size, list: [...m].slice(0, MOST).map(([name, times]) => ({ name, times })) }), all = l => ({ count: l.length, list: l.slice(0, MOST) });
  return { changed: files(changed), ran: { ...all(ran), failed }, helpers: all(helpers), read: files(read), searches, web: all(web), apps: { ...files(apps), count: [...apps.values()].reduce((a, b) => a + b, 0) }, skills: all(skills) };
}

function shorter(root) {
  const same = f => process.platform === 'win32' ? f.toLowerCase() : f;
  return f => { const n = f.replace(/\\/g, '/'), r = root ? root.replace(/\\/g, '/').replace(/\/$/, '') + '/' : null; return r && same(n).startsWith(same(r)) ? n.slice(r.length) : path.posix.basename(n); };
}

function runsWith(s, projects) {
  const helpers = helpersOf(projects, s), runs = runsOf(s.session, helpers), calls = runs.map(() => []), at = new Map(runs.map((r, i) => [r.at, i]));
  for (const x of s.session.steps) { const i = at.get((s.session.runs[x.run] || {}).at || x.at); calls[i === undefined ? runs.length - 1 : i].push(...x.did); }
  // What a helper did belongs to the run it was started in, as its tokens do.
  const place = placeOf(s.session, helpers, runs);
  for (const h of helpers) if (h.steps.length && runs.length) for (const x of h.steps) calls[place(h)].push(...x.did);
  const short = shorter(s.project.root);
  return runs.map((r, i) => ({ kind: 'run', byProject: s.byProject, id: `${s.id} ${r.at}`, project: s.project.name, ...r, state: stateOf(s.session, runs, i, Date.now()), name: r.text, text: undefined, cost: null, calls: calls[i], short }));
}

// only: one project. session: one session, which a change isn't part of.
function log({ core, off = () => false, only, session }, count) {
  const all = sessionsOf(only ? core.projects.filter(only) : core.projects).filter(s => !session || s.id === session), keys = only && new Set(core.projects.filter(only).map(p => p.key)), shown = all.filter(s => !off(s.id)), rows = shown.flatMap(s => runsWith(s, core.projects));
  if (!session) for (const h of core.history.list()) if (!keys || keys.has(h.project)) rows.push({ kind: 'change', id: 'change ' + h.id, at: Date.parse(h.at), name: h.titles.join('. '), project: path.basename((h.project || '').replace(/\\/g, '/')), undone: h.undone ? Date.parse(h.undone) : null, saves: h.tokens > 0 ? h.tokens : 0 });
  rows.sort((a, b) => b.at - a.at);
  return { count: rows.length, hidden: all.length - shown.length, list: rows.slice(0, count).map(({ calls, short, ...r }) => calls ? { ...r, did: doneIn(calls, short) } : r) };
}
module.exports = { log, doneIn, runsWith };
