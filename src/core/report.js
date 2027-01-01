'use strict';
// The measurements behind the plugin's skills. Everything here only reads.
const path = require('path'), os = require('os'), fs = require('fs');
const md = require('./markdown'), { isTickets, isTrim } = require('./history'), { placeOf, twin } = require('./trims');
const { SAYS } = require('./unknown'), MIN_SESSIONS = 5;
const { day, dayBefore, middle, opened, total, codeOf } = require('./daily');
const shown = (f, root) => { for (const r of [root, fs.realpathSync(root)]) if (f.startsWith(r + path.sep)) return f.slice(r.length + 1); return f.replace(os.homedir(), '~'); };
const newest = p => p.sessions.filter(opened).sort((a, b) => b.steps[0].at - a.steps[0].at);

// What each connector added to one session's opening, or later as well.
function servers(log, late = []) {
  const out = {};
  for (const p of [...log.opening, ...late]) for (const [k, v] of Object.entries(p.servers || {})) {
    const s = out[k] = out[k] || { name: k, tools: 0, listChars: 0, instructionChars: 0, toolNames: [], late: late.includes(p) };
    if (p.kind === 'tools') { s.tools += v.tools; s.listChars += v.chars; s.toolNames.push(...v.names); } else { s.name = v.name; s.about = s.about || v.about; s.named = s.named || v.named; s.instructionChars += v.chars; }
  }
  return out;
}

// Claude Code caps its skill list. Over the cap it drops descriptions, so a
// shorter or hidden one only makes room for another. A name without its
// description in the newest session gives that away, unless that was asked for.
function skillsOverLimit(p, setup, set = {}) {
  const last = newest(p).find(s => s.opening.some(o => o.kind === 'skills')); if (!last) return false;
  const meant = new Set([...Object.keys(set).filter(n => set[n] === 'name-only'), ...setup.skills.filter(s => !s.about).flatMap(s => s.names)]);
  return last.opening.filter(o => o.kind === 'skills').some(o => { const lines = ('\n' + o.text).split('\n- '); return o.names.some(n => !meant.has(n) && lines.some(l => l.trim().replace(/:$/, '') === n)); });
}
const OVER = 'Claude Code’s skill list is over its limit, so it already leaves out some descriptions. Hiding or shortening one makes room for another, and may save nothing.';

// The command that can act on an item. Anything else gets a reason instead, so
// nobody is sent to a command that has nothing to offer.
const FITS = { file: '/tokens-on-trial:trim-suggester', unused: '/tokens-on-trial:hide-or-cut', skill: '/tokens-on-trial:description-tuner', plugin: '/plugin', connector: '/tokens-on-trial:connector-check' };
const WORTH = 200;

function audit(p, setup, all = p.sessions) {
  const runs = newest(p), last = runs[0], items = [], groups = [], tokens = (chars, kind) => md.estimate(chars, kind, last ? last.steps[0].model : undefined), used = s => (s.scope === 'personal' ? all : p.sessions).some(x => (x.skills || []).some(k => s.names.includes(k)));
  // A skill nobody used can be hidden, unless a helper agent asks for it by name.
  const fits = s => used(s) ? { command: FITS.skill } : s.neededBy ? { why: `the helper agent ${s.neededBy.join(', ')} loads it by name, so hiding it could break that agent` } : { command: FITS.unused };
  const add = (type, name, n, how, extra) => { if (n) items.push({ type, name, tokens: n, how, ...extra }); return n; };
  const files = setup.files.reduce((n, f) => n + add('file', shown(f.path, p.root), (f.tokens === undefined ? md.loadedTokens(f.text) : f.tokens), 'estimated', { ...(f.editable ? { command: FITS.file } : { why: 'it’s in a folder above, so change it from there' }), ...(f.from ? { scope: `only in sessions opened in ${f.from}, as the newest one was` } : f.scope === 'personal' ? { scope: 'every project' } : f.scope === 'import' ? { scope: 'pulled in by another file' } : f.scope === 'above' ? { scope: 'in a folder above this project' } : {}) }), 0)
    // Files only the log knows about, such as Claude's own memory.
    + (last ? last.opening.flatMap(o => o.files || []) : []).filter(f => fs.existsSync(f.path) && !setup.files.some(x => x.path === fs.realpathSync(f.path)))
      .reduce((n, f) => n + add('file', shown(f.path, p.root), tokens(f.chars, 'prose'), 'estimated from the newest log', /[\\/]memory[\\/]MEMORY\.md$/.test(f.path) ? { scope: 'Claude’s own memory for this project', command: FITS.file } : { scope: 'outside the usual places', why: 'no command here can change it' }), 0);
  groups.push({ name: 'CLAUDE.md, rules and memory', tokens: files, how: 'estimated' });
  const listing = last && last.opening.filter(o => o.kind === 'skills'), notes = [];
  if (listing && listing.length) {
    const text = listing.map(o => o.text).join('\n'), by = new Map(), own = new Map([...setup.skills, ...(setup.hidden || [])].flatMap(s => s.names.map(n => [n, s])));
    // A description can run over several lines, so each entry runs to the next name.
    const names = listing.flatMap(o => o.names), at = names.map(n => ({ n, i: ('\n' + text).indexOf('\n- ' + n) })).filter(x => x.i >= 0).sort((a, b) => a.i - b.i);
    at.forEach((x, i) => {
      const n = (i + 1 < at.length ? at[i + 1].i : text.length) - x.i, plugin = x.n.includes(':') ? x.n.split(':')[0] : null, s = own.get(x.n);
      const key = plugin ? 'plugin ' + plugin : s ? x.n : 'other', v = by.get(key) || { chars: 0, count: 0, plugin, s };
      v.chars += n; v.count++; by.set(key, v);
    });
    for (const [k, v] of by) add('skills', v.plugin ? `Skills from the ${v.plugin} plugin (${v.count})` : v.s ? `Skill ${k}` : `Built-in and account skills (${v.count})`, tokens(v.chars, 'list'), 'estimated from the newest log', v.plugin ? { command: FITS.plugin } : v.s ? v.s.hidden ? { scope: 'hidden now, so new sessions won’t load it', why: 'it’s already hidden' } : fits(v.s) : { why: 'they come with Claude Code or the account, and no command here can hide them' });
    groups.push({ name: 'Skill descriptions', tokens: tokens(text.length, 'list'), count: names.length, how: 'estimated from the newest log' });
    if (names.length && at.some((x, i) => (i + 1 < at.length ? at[i + 1].i : text.length) - x.i <= x.n.length + 4)) notes.push('Some skills are listed without a description, which happens when the skill list is over Claude Code’s limit. Removing one skill may then save nothing.');
  } else if (setup.skills.length) {
    setup.skills.forEach(s => add('skills', `Skill ${s.name}`, s.tokens, 'estimated', fits(s)));
    groups.push({ name: 'Skill descriptions', tokens: setup.skills.reduce((n, s) => n + s.tokens, 0), count: setup.skills.length, how: 'estimated' });
    notes.push('The logs don’t show the full skill list, so skills from plugins and built-in skills aren’t counted here.');
  }
  if (last) {
    const con = Object.values(servers(last)), title = s => !ID.test(s.name) ? `Connector ${s.name}` : s.named ? `Connector ${s.named}` : unnamed(s), sum = con.reduce((n, s) => n + tokens(s.listChars + s.instructionChars, 'connector'), 0);
    con.forEach(s => add('connector', title(s), tokens(s.listChars + s.instructionChars, 'connector'), 'estimated from the newest log', { command: FITS.connector }));
    if (sum) groups.push({ name: 'Connectors', tokens: sum, count: con.length, how: 'estimated from the newest log' });
    for (const [kind, name] of [['agents', 'List of helper agents'], ['hooks', 'Text added by hooks']]) {
      const n = tokens(last.opening.filter(o => o.kind === kind).reduce((x, o) => x + o.text.length, 0), kind === 'agents' ? 'list' : 'prose');
      if (n) { groups.push({ name, tokens: n, how: 'estimated from the newest log' }); add(kind, name, n, 'estimated from the newest log', { why: kind === 'hooks' ? 'the hooks in the settings add it' : 'the agents that are installed add it' }); }
    }
  }
  const change = groups.reduce((n, g) => n + g.tokens, 0), total = last ? last.startup : null;
  if (last) groups.push({ name: 'Can’t be trimmed: Claude Code’s own instructions and tools, and the first message', tokens: Math.max(0, total - change), how: 'what is left over' });
  if (!last) notes.push('There are no session logs for this project on this computer, so nothing is measured and Claude Code’s own share is unknown.');
  items.sort((a, b) => b.tokens - a.tokens); const best = items.find(i => i.command);
  return { project: p.name, folder: p.root, sessions: runs.length, opening: last ? { tokens: total, how: 'measured', session: day(last.steps[0].at), model: last.steps[0].model } : null,
    changeable: items.filter(i => i.command).reduce((n, i) => n + i.tokens, 0), changeableHow: 'estimated', next: best && best.tokens >= WORTH ? { command: best.command, item: best.name, tokens: best.tokens } : null, groups, items, notes };
}

function duplicates(p, setup) {
  const first = new Map(), out = [];
  const names = md.projectNames(setup.files);
  for (const f of setup.files) {
    const lines = md.splitLines(f.text);
    for (const b of md.blocks(f.text, names)) {
      const text = lines.slice(b.start, b.end).join(''), here = { file: shown(f.path, p.root), line: b.start + 1, heading: b.heading, scope: f.scope }, me = { ...b, here };
      const earlier = first.get(b.key) || [], near = twin(earlier, b), other = near || earlier[0], place = other ? placeOf(other, b) : {};
      first.set(b.key, [...earlier, me]);
      if (!other) continue;
      const was = other.here;
      const blank = i => i < 0 || i >= lines.length || !lines[i].trim();
      const old = blank(b.start - 1) && b.end < lines.length && blank(b.end) ? text + lines[b.end] : text;
      // A copy that reaches other projects too isn't spare, so it gets no edit.
      const sameReach = was.scope === f.scope, keepBoth = place.keepBoth || (sameReach ? undefined : [was.scope, f.scope].includes('personal') ? 'One copy is personal and applies to every project. Without it, the rule is gone everywhere else.' : 'The two copies don’t reach the same people or projects.');
      out.push({ text: text.trim(), tokens: md.estimateTokens(text), keep: was, repeat: here, sameReach, keepBoth, check: keepBoth ? undefined : place.check, edit: f.editable && !keepBoth ? { file: here.file, line: here.line, old, new: '' } : null });
    }
  }
  return { project: p.name, folder: p.root, filesRead: setup.files.map(f => shown(f.path, p.root)), wordForWord: out, tokens: out.reduce((n, d) => n + d.tokens, 0), how: 'estimated' };
}

// The person's own skills, longest description first. Ones that run only when
// typed cost nothing at startup, so they're just named.
function ownSkills(p, setup) {
  return { project: p.name, folder: p.root, how: 'estimated', skills: setup.skills.map(s => ({ name: s.name, file: shown(s.file, p.root), tokens: s.tokens, description: s.about, everyProject: s.scope === 'personal' || undefined, loadedByAgents: s.neededBy })).sort((a, b) => b.tokens - a.tokens),
    onlyWhenTyped: setup.hidden.map(s => s.name) };
}

const ID = /^[0-9a-f]{8}([-_][0-9a-f]{4}){3}[-_][0-9a-f]{12}$/i;
// Parts of the desktop app's own that load like connectors. The plain names
// count only beside a ccd_ one, because anyone's own server could have them.
const APP_PARTS = ['terminal', 'mcp-registry', 'scheduled-tasks'];
// An id says nothing to a person, so its first words or tools stand in.
function unnamed({ about, toolNames = [] }) {
  const some = toolNames.slice(0, 3);
  return `Unnamed connector${about ? `: “${about.length > 75 ? about.slice(0, 75).replace(/\s+\S*$/, '') + '…' : about}”` : some.length ? ` with ${some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}` : some[0]}` : ''}`;
}
const COVERS = 'Every session opened in this folder on this computer counts, including ones that worked on something else. So “never used” is a hint, not proof.';

function connectors(p, adapter, dir) {
  const runs = newest(p), own = adapter.projectServers(p.root), off = adapter.serversOff(dir, p.root), known = adapter.outsideServers(dir, p.root), by = new Map();
  const get = k => { if (!by.has(k)) by.set(k, { key: k, name: k, calls: 0, lastUsed: null, sessionsLoaded: 0, tools: 0, tokens: 0, instructionTokens: 0 }); return by.get(k); };
  for (const s of p.sessions) for (const [k, c] of Object.entries(s.calls)) { const v = get(k); v.calls += c.times; if (c.last && (!v.lastUsed || day(c.last) > v.lastUsed)) v.lastUsed = day(c.last); }
  runs.forEach((s, i) => {
    for (const [k, c] of Object.entries(servers(s, s.late))) {
      const v = get(k); v.sessionsLoaded++;
      if (v.sessionsLoaded === 1) Object.assign(v, { name: c.name, named: c.named, about: c.about, tools: c.tools, toolNames: c.toolNames.slice(0, 12), tokens: md.estimate(c.listChars + c.instructionChars, 'connector', s.steps[0].model), instructionTokens: md.estimate(c.instructionChars, 'connector', s.steps[0].model), inNewest: i === 0, joinedLate: c.late || undefined });
    }
  });
  for (const n of own) get(adapter.serverKey(n)).name = n;
  // A short session can end before a slow connector has started. That says
  // nothing about whether it still loads here.
  runs.forEach((s, i) => { const got = servers(s, s.late); for (const k of s.pending || []) { const v = by.get(k); if (!v || got[k]) continue; v.stillStarting = (v.stillStarting || 0) + 1; if (i === 0 && v.sessionsLoaded) v.inNewest = true; } });
  const inApp = [...by.keys()].some(k => /^ccd_/.test(k));
  const list = [...by.values()].map(v => { const mine = own.find(n => adapter.serverKey(n) === v.key); const name = mine || adapter.nameOf(v.key, v.name, known); const id = !name && ID.test(v.name), appPart = !name && (/^ccd_/.test(v.key) || inApp && APP_PARTS.includes(v.key)), odd = id && !v.named;
    return { ...v, enough: v.sessionsLoaded >= MIN_SESSIONS, named: undefined, appPart: appPart || undefined, viaApp: id || undefined, about: odd ? v.about : undefined, nameUnknown: odd || undefined, label: odd ? unnamed(v) : undefined, name: name || id && v.named || v.name, alreadyOff: name && off.includes(name) || undefined, switchOff: name ? { connectorsOff: [name] } : appPart ? 'part of the Claude app: we don’t know a way to turn it off' : id ? `by hand: in the Claude app, open Customize or Plugins in the sidebar, find Connectors, and disconnect ${v.named ? `“${v.named}”` : 'it'}. That removes it from every project and chat, not only this one` : 'by hand: type /mcp in Claude Code in a terminal, in this project, pick it, and turn it off' }; });
  return { project: p.name, folder: p.root, sessions: runs.length, enough: runs.length >= MIN_SESSIONS, covers: COVERS, how: 'calls are measured; tokens are estimated from the text in the logs',
    connectors: list.sort((a, b) => a.calls - b.calls || b.tokens - a.tokens) };
}

function period(days, from, to) {
  const r = { from, to, sessions: 0, helpers: 0, tokens: 0, startup: 0, reread: 0, newInput: 0, output: 0, cost: 0, startupCost: 0, unpricedTokens: 0 }, u = { unknown: 0, unknownCost: 0, unchecked: 0, uncheckedCost: 0, uncheckedSessions: 0 };
  for (const [d, x] of Object.entries(days)) {
    if (d < from || d > to) continue;
    for (const k of ['sessions', 'helpers', 'startup', 'reread', 'newInput', 'output', 'cost', 'startupCost']) r[k] += x[k];
    for (const k in u) u[k] += x[k];
    r.tokens += total(x); r.unpricedTokens += x.unpriced;
  }
  r.perSession = r.sessions ? Math.round(r.tokens / r.sessions) : null;
  // Shares are of the part that could be checked. With nothing to check, they aren't known, which isn't the same as zero.
  const part = (n, whole) => whole > 0 ? +(100 * n / whole).toFixed(1) : null;
  r.unknown = { tokens: u.unknown, percent: part(u.unknown, r.tokens - u.unchecked), cost: +u.unknownCost.toFixed(2), costPercent: part(u.unknownCost, r.cost - u.uncheckedCost), says: SAYS, notChecked: { sessions: u.uncheckedSessions, tokens: u.unchecked } };
  r.cost = +r.cost.toFixed(2); r.startupCost = +r.startupCost.toFixed(2);
  return r;
}

// The folder whose sessions load an instruction file by itself, as a path inside
// the project. Null when it isn't known, or when it's every folder.
const within = (f, p) => { const win = process.platform === 'win32', low = x => win ? x.toLowerCase() : x; let real = p.root; try { real = fs.realpathSync(p.root); } catch { /* gone */ } for (const r of [p.root, real]) if (f && (low(f) === low(r) || low(f).startsWith(low(r + path.sep)))) return low(f.slice(r.length + 1)).replace(/\\/g, '/'); return null; };
function folderOf(f, p) {
  const inside = within(f, p); if (inside === null) return null;
  const m = /^(?:(.*?)\/)?(?:\.claude\/)?(?:claude\.md|claude\.local\.md|agents\.md)$/i.exec(inside) || /^(?:(.*?)\/)?\.claude\/rules\/.*\.md$/i.exec(inside); return m && m[1] || null;
}
// Sessions in which a trim saved less than it says, because they don't load a
// file it changed: { code of the log: tokens }. Nothing for the others.
function lessIn(p, h) {
  const out = {}, files = (h.files || []).filter(f => f.path), sub = files.map(f => [f, folderOf(f.path, p)]).filter(x => x[1]); if (!sub.length) return out;
  for (const s of p.sessions.filter(opened)) {
    const from = within(s.cwd, p), listed = (s.opening || []).filter(o => o.kind === 'files').flatMap(o => o.files.map(f => within(f.path, p)));
    const not = sub.filter(([f, dir]) => !(from === dir || (from || '').startsWith(dir + '/')) && !listed.includes(within(f.path, p))); if (!not.length) continue;
    const left = not.length === files.length ? 0 : Math.max(0, (h.tokens || 0) - not.reduce((n, [f]) => n + (f.cut || 0), 0)); if (left !== (h.tokens || 0) || !left) out[codeOf(s)] = left;
  }
  return out;
}

// days: every known day, from the logs and from the saved daily summary.
// spent: what each trim used, as spent.js gives it.
function usage(p, count, history, days, now = Date.now(), spent = {}) {
  const today = day(now), from = dayBefore(today, count - 1), known = Object.keys(days).sort(), live = p.sessions.flatMap(s => s.steps.map(x => x.at)).filter(Boolean);
  const main = p.sessions.filter(opened), shown = known.filter(d => d >= from && d <= today), byMonth = {};
  for (const d of shown) byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + total(days[d]);
  const trims = history.filter(h => h.project === p.key || h.project === p.root).map(h => {
    const at = Date.parse(h.at), until = h.undone ? Date.parse(h.undone) : Infinity, on = day(at), off = h.undone ? day(until) : '9999';
    const after = main.filter(s => s.steps[0].at > at && s.steps[0].at < until), before = main.filter(s => s.steps[0].at <= at).slice(-10);
    // Each new session counts from the moment of the trim, also once its log is gone.
    const u = spent[h.id], less = u && u.less || lessIn(p, h), later = known.filter(d => d > on && d < off), says = s => Object.hasOwn(less, s.code) ? less[s.code] : h.tokens || 0;
    const since = (days.starts || main.map(s => ({ code: codeOf(s), at: s.steps[0].at, steps: s.steps.length }))).filter(s => s.at > at && s.at < until && !(says(s) === 0 && h.tokens));
    // An older version saved no more than how many there were on a day. On the day of the trim and the day
    // it was undone, it saved how many came after it. A file in a subfolder may not have loaded in any of them.
    // A day saved without its steps counts as one step for each session.
    const unsure = (h.files || []).some(f => folderOf(f.path, p)), rows = days.older || {}, o = { starts: 0, steps: 0 }; let short = false;
    for (const d in rows) {
      const r = rows[d], e = u && u.edges[d], n = r.opens === null ? r.sessions : r.opens; if (d < on || d > off || !(n > 0)) continue;
      if (unsure) { short = true; continue; }
      if (d === on || d === off) { if (e) { const here = since.filter(s => day(s.at) === d); o.starts += Math.max(0, e[0] - here.length); o.steps += Math.max(0, e[1] - here.reduce((k, s) => k + s.steps, 0)); } continue; }
      o.starts += n; o.steps += r.opens === null ? n : Math.max(n, r.openSteps); if (r.opens === null) short = true;
    }
    const starts = o.starts + since.length, steps = o.steps + since.reduce((n, s) => n + s.steps, 0), once = o.starts * (h.tokens || 0) + since.reduce((n, s) => n + says(s), 0), every = o.steps * (h.tokens || 0) + since.reduce((n, s) => n + says(s) * s.steps, 0);
    return { id: h.id, date: on, what: h.titles, tickets: isTickets(h) || undefined, other: !isTrim(h) || undefined, undone: !!h.undone, savedPerStart: h.tokens || 0, someLess: since.some(s => says(s) < (h.tokens || 0)) || undefined, startsSince: starts, savedSoFar: once, how: 'estimated', stepsSince: steps, stepsMissing: short || undefined, savedAtEveryStep: every, used: isTrim(h) && u ? { ...u, edges: undefined, less: undefined } : undefined,
      openingBefore: middle(before.map(s => s.startup)) || middle(known.filter(d => d < on).slice(-10).map(d => days[d].opening)) || null,
      openingAfter: middle(after.map(s => s.startup)) || middle(later.map(d => days[d].opening)) || null, openingHow: 'measured, middle value' };
  });
  return { project: p.name, folder: p.root, days: count, firstDay: known[0] || null, logsStart: live.length ? day(live.reduce((a, b) => Math.min(a, b))) : null,
    now: period(days, from, today), before: period(days, dayBefore(from, count), dayBefore(from, 1)), beforeIsWhole: !!known.length && known[0] <= dayBefore(from, count),
    costHow: 'list prices, not a bill', byDay: count > 92 ? undefined : Object.fromEntries(shown.map(d => [d, total(days[d])])), byMonth: count > 31 ? byMonth : undefined, trims };
}

module.exports = { lessIn, COVERS, skillsOverLimit, OVER, shown, audit, duplicates, ownSkills, connectors, usage };
