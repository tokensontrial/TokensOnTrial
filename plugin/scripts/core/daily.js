'use strict';
// A small summary of each day's token use, kept on this computer, because
// Claude Code deletes its own logs. It holds numbers, dates and the project
// folder. It never holds messages, file contents or skill names.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { stepCost, loadedOf } = require('./prices'), { split } = require('./runs');
const { writeFile, COPY_DAYS } = require('./history'), schedule = require('./schedule');
const HOUR = 36e5, WEEK = 168 * HOUR, DEFAULT_DAYS = 365, MOST_DAYS = 36500, GUESS_PER_DAY = 600;
const FIELDS = ['sessions', 'helpers', 'startup', 'reread', 'newInput', 'output', 'cost', 'startupCost', 'unpriced', 'opening', 'unknown', 'unknownCost', 'unchecked', 'uncheckedCost', 'uncheckedSessions', 'opens', 'openSteps'];
const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayBefore = (d, n) => { const [y, m, x] = d.split('-').map(Number); return day(new Date(y, m - 1, x - n, 12)); };
const total = r => r.startup + r.reread + r.newInput + r.output + (r.unknown || 0);
const middle = a => { const s = a.filter(Boolean).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const opened = s => !s.helper && s.fresh && s.steps.length;

// Works out each day of one log. A session counts on the day it started.
function fromLog(s) {
  const out = {}, get = d => out[d] = out[d] || Object.fromEntries(FIELDS.map(f => [f, 0])); if (!s.steps.length) return out;
  const first = get(day(s.steps[0].at)); first[s.helper ? 'helpers' : 'sessions']++;
  if (opened(s)) Object.assign(first, { opens: 1, openSteps: s.steps.length, opening: s.startup });
  if (!s.helper && s.steps.some(x => x.at > (s.checkedTo || 0))) first.uncheckedSessions++;
  for (const u of s.unknown || []) { const r = get(day(u.at)); r.unknown += u.tokens; if (u.cost === null) r.unpriced += u.tokens; else { r.unknownCost += u.cost; r.cost += u.cost; } }
  for (const x of s.steps) {
    const r = get(day(x.at)), k = split(x, loadedOf(s)), all = k.startup + k.reread + k.newInput, c = stepCost(x, loadedOf(s));
    r.startup += k.startup; r.reread += k.reread; r.newInput += k.newInput; r.output += k.output;
    if (c) { r.cost += c.total; r.startupCost += c.startup; } else r.unpriced += all + x.output;
    if (x.at > (s.checkedTo || 0)) { r.unchecked += all + x.output; if (c) r.uncheckedCost += c.total; }
  }
  return out;
}

// Adds up the days of several logs, and what an older version saved. How much a
// new session started with is a middle value, so it isn't added.
function together(list) {
  const out = {}, openings = {};
  for (const days of list) for (const d in days) {
    const v = days[d], r = out[d] = out[d] || Object.fromEntries(FIELDS.map(f => [f, 0]));
    for (const f of FIELDS) if (f !== 'opening') r[f] = r[f] === null || v[f] === null ? null : r[f] + v[f];
    if (v.opening) (openings[d] = openings[d] || []).push(...Array(Math.max(1, v.opens || 0)).fill(v.opening));
  }
  for (const d in out) { out[d].opening = middle(openings[d] || []); for (const f of FIELDS) if (out[d][f] < 0) out[d][f] = 0; }
  return out;
}
const fromLogs = sessions => together(sessions.map(fromLog));

// A day saved by a version that didn't look for unknown use was never checked.
function fromSaved(v) {
  const r = Object.fromEntries(FIELDS.map((f, i) => [f, v[i] || 0]));
  if (v.length <= FIELDS.indexOf('unknown')) { r.unchecked = total(r); r.uncheckedCost = r.cost; r.uncheckedSessions = r.sessions; }
  // The same goes for how many steps its new sessions took.
  if (!Number.isFinite(v[FIELDS.indexOf('opens')])) r.opens = r.openSteps = null;
  return r;
}

// Each log has its own numbers in the saved history, under a short code. So a log
// that changed replaces what it had, a log that is gone keeps what it had, and
// nothing counts twice, also when a day begins at another hour. The first 12
// letters stand for the log's name, the last 4 for the folder it's in, because
// that folder gets another name when a project moves.
const sha = t => crypto.createHash('sha1').update(t).digest('hex');
function codeOf(s) {
  const at = (s.file || `/at ${s.steps[0] && s.steps[0].at}`).split(/[\\/]projects[\\/]/).pop().replace(/\\/g, '/'), i = at.indexOf('/');
  return sha(at.slice(i + 1)).slice(0, 12) + sha(at.slice(0, Math.max(i, 0))).slice(0, 4);
}
const nameIn = code => code.slice(0, 12);
// Helpers whose logs were gone this long are put together under this name.
const GONE = 'gone', GONE_DAYS = 90;

// Every log that is here now, with the project it counts in. home is the project
// of a helper's own folder. Kept for as long as the projects are, as it's asked
// for once for each project.
const seen = new WeakMap();
function logsOf(projects) {
  if (seen.has(projects)) return seen.get(projects);
  const list = projects.flatMap(p => p.sessions.filter(s => s.steps.length || s.lastAt).map(s => ({ s, key: p.key, home: s.home || p.key, code: codeOf(s) }))), at = new Map(list.map(x => [x.code, x.key])), names = new Set(list.map(x => nameIn(x.code)));
  const out = { list, at, names }; seen.set(projects, out); return out;
}
// The saved logs of every project, by name and by the moment they began.
const savedLogs = new WeakMap();
function savedIn(was) {
  if (savedLogs.has(was)) return savedLogs.get(was);
  const code = new Map(), name = new Map(), began = new Map();
  for (const p of Object.values(was.projects)) for (const [c, l] of Object.entries(p.logs || {})) if (c !== GONE) { code.set(c, l); name.set(nameIn(c), [...name.get(nameIn(c)) || [], c]); if (l.at) began.set(l.at, c); }
  const out = { code, name, began }; savedLogs.set(was, out); return out;
}
const startOf = s => s.began || (s.steps[0] || {}).at;
// The code a log was saved under: its own, or the one from before its folder got
// another name. Another session can have the same name, but it began at another time.
function savedAs(x, was, here) {
  const kept = savedIn(was); if (kept.code.has(x.code)) return x.code;
  return (kept.name.get(nameIn(x.code)) || []).find(c => { const l = kept.code.get(c); return !here.at.has(c) && (l.at || l.first) === startOf(x.s); });
}
// The time up to which a fork holds another log's replies, while that log is gone.
const isHere = (c, x, here) => here.at.has(c) || here.list.some(y => y.code !== x.code && nameIn(y.code) === nameIn(c));
const cutOf = (x, had, here) => had && had.from && !(had.of && had.of.every(c => isHere(c, x, here))) ? had.from : 0;

// size: how many replies the log holds. at and to: when a new session began and its newest reply.
// from: a session that was forked begins with a copy of another log, and its own
// use begins after that. of: those logs, and for a fork of a fork the logs of
// both. While all of them are here they say what is whose, and the files can
// change places, as copies from a backup do.
// Once one is gone nothing else says so, so the time is kept. first: when any
// other log began.
function partOf(x, had, was, here) {
  const s = x.s, size = s.held || s.steps.length, own = !s.fresh && s.lastAt ? s.steps.length ? s.steps[0].at : s.lastAt + 1 : 0;
  const sources = new Map(); for (const c of s.copied || []) if (!sources.has(c.from)) { const code = codeOf({ file: c.from }), y = here.list.find(y => y.code === code), l = y && savedIn(was).code.get(savedAs(y, was, here)); sources.set(c.from, { code, of: l && l.of || [], cut: y ? cutOf(y, l, here) : 0 }); }
  let of = [...new Set([...had && had.of || [], ...[...sources.values()].flatMap(v => [v.code, ...v.of])])].filter(c => c !== x.code), from = Math.max(own, cutOf(x, had, here));
  // The log that comes first now leaves out what it copied from one that's gone. What this log had of that stays here.
  const back = had ? (s.copied || []).filter(c => c.step.at < sources.get(c.from).cut && c.step.at >= (had.from || 0)).map(c => c.step) : [];
  if (back.length) { const steps = [...back, ...s.steps.filter(y => y.at >= (had.from || 0))]; return { size, ...(had.at ? { at: had.at, to: s.lastAt } : { first: startOf(s) }), ...(had.from && { from: had.from, of }), days: fromLog({ ...s, steps, fresh: !!had.at }) }; }
  // A fork whose first log went before this one was ever saved: both began at the same moment.
  if (!had && !from && opened(s)) { const c = savedIn(was).began.get(s.steps[0].at), l = c && !here.names.has(nameIn(c)) && savedIn(was).code.get(c); if (l && l.to) { from = l.to + 1; of = [c]; } }
  const at = opened(s) && !from ? { at: s.steps[0].at, to: s.lastAt || s.steps[s.steps.length - 1].at } : { first: startOf(s) }, mine = !from ? s : { ...s, steps: s.steps.filter(x => x.at >= from), unknown: (s.unknown || []).filter(u => u.at >= from), fresh: false };
  return { size, ...at, ...(from && { from, ...(of.length && { of }) }), days: fromLog(mine) };
}
const count = (days, from, f) => Object.entries(days).reduce((n, [d, v]) => n + (d >= from ? v[f] : 0), 0);
// An older version saved one row for each day. What it says beyond the logs that
// are here now came from logs that are gone, or was counted twice. Claude Code
// keeps its logs for 30 days. So when every session it counted lately is still
// here, those days are worked out again. Everything else stays. Counting twice
// only moves use to the day before or after, so a day with more than those hold
// together shows that a log is gone.
function beyond(was, key, here, saved, now) {
  const began = s => Math.min(s.steps[0].at, (s.runs || []).length && s.runs[0].at || Infinity), sum = l => together(l.map(x => fromLog(x.s)));
  const home = here.list.filter(x => x.home === key), away = here.list.filter(x => x.home !== key && x.key === key), til = l => l.map(x => ({ ...x, s: { ...x.s, steps: x.s.steps.filter(y => y.at <= saved), unknown: (x.s.unknown || []).filter(u => u.at <= saved) } })).filter(x => x.s.steps.length);
  // The older version can have begun with a file of this one. Then the helpers from other folders are in its days as well.
  const both = sum(til([...home, ...away])), held = Object.keys(sum(til(away))), list = held.length && held.every(d => was[d] && total(was[d]) >= total(both[d])) ? [...home, ...away] : home;
  const mine = sum(list), from = dayBefore(day(Math.max(now, saved)), 28), had = sum(list.filter(x => x.s.steps.length && began(x.s) <= saved)), near = d => [dayBefore(d, 1), d, dayBefore(d, -1)].reduce((n, x) => n + (mine[x] ? total(mine[x]) : 0), 0);
  const whole = ['sessions', 'helpers'].every(f => count(had, from, f) >= count(was, from, f)) && Object.keys(was).every(d => d < from || total(was[d]) <= near(d)), out = {};
  for (const d in was) {
    const a = was[d], b = mine[d]; if (whole && d >= from || b && total(b) >= total(a)) continue;
    out[d] = b ? Object.fromEntries(FIELDS.map(f => [f, f === 'opening' ? a[f] : a[f] === null ? null : a[f] - b[f]])) : a;
  }
  return out;
}
// A project's saved history with the logs of today put in. was: the whole saved
// file. A log that counts in another project now, or has another code, goes from here.
function settle(was, key, here, now) {
  const old = was.projects[key], out = old && old.logs ? { ...old, logs: { ...old.logs } } : { logs: {}, old: [], rest: old ? beyond(old.days, key, here, was.saved, now) : {} }, folded = new Set(out.old.map(nameIn));
  const as = new Map(here.list.map(x => [savedAs(x, was, here), x])); as.delete(undefined);
  for (const c of Object.keys(out.logs)) if (c !== GONE && as.has(c) && (as.get(c).key !== key || as.get(c).code !== c)) delete out.logs[c];
  for (const x of here.list) {
    if (x.key !== key || folded.has(nameIn(x.code))) continue;
    const had = savedIn(was).code.get(savedAs(x, was, here)), part = partOf(x, had, was, here); out.logs[x.code] = !had || part.size >= had.size ? part : had;
  }
  out.days = daysOf(out); return out;
}
// starts and older go along for what a trim saved: every new session with its time
// and its steps, and the rows of an older version, which has neither.
function daysOf(p) {
  const out = together([p.rest, ...Object.values(p.logs).map(l => l.days)]), starts = Object.entries(p.logs).filter(([, l]) => l.at).map(([code, l]) => ({ code, at: l.at, steps: Object.values(l.days).reduce((n, d) => n + d.openSteps, 0) }));
  for (const [k, value] of [['starts', starts], ['older', p.rest]]) Object.defineProperty(out, k, { value }); return out;
}

// The object in a JSON file. Another program, such as a backup or a virus scan,
// can lock a file for a moment, so what decides about deleting or writing tries
// a few times. "locked" means the file is there but can't be opened, "damaged"
// that it doesn't hold an object.
function load(file, tries = 1) {
  for (let n = 1; ; n++) {
    let why = 'locked';
    try {
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); why = 'damaged';
      const value = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) return { value };
    } catch (e) { if (e.code === 'ENOENT') return { value: null, missing: true }; }
    if (n >= tries) return { value: null, [why]: true };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
  }
}
const SURE = 4, goodDays = n => Number.isInteger(n) && n >= 0 && n <= MOST_DAYS;
const cantOpen = what => new Error(`The file with your ${what} can’t be opened right now. Another program may be using it. Try again in a minute.`);

// The days it ran on fall into stretches, with more than a week between them.
// A stretch counts once it has four days or more over two weeks or more, so a
// wrong clock is put right before it does. Someone who uses it now and then has
// no such stretch: a day then counts once three others and two weeks follow it.
function trustedTime(seen, now) {
  const stretches = []; let best = null;
  for (const t of seen) { const s = stretches[stretches.length - 1]; if (s && t - s[s.length - 1] <= WEEK) s.push(t); else stretches.push([t]); }
  for (const s of stretches) if (s.length > 3 && s[s.length - 1] - s[0] >= 2 * WEEK) best = s[s.length - 1];
  const single = seen.filter((t, i) => i <= seen.length - 4 && now - t >= 2 * WEEK).pop(); if (single !== undefined) best = Math.max(best === null ? single : best, single);
  return best === null ? null : Math.min(best, now);
}

class Daily {
  constructor(home) { this.file = path.join(home, 'daily-usage.json'); this.config = path.join(home, 'settings.json'); this.clock = path.join(home, 'clock.json'); }

  settings(from = load(this.config)) {
    const s = from.value || {};
    const keep = s.historyDays;
    return { ...s, historyDays: goodDays(keep) ? keep : DEFAULT_DAYS };
  }

  // Days that saved originals are kept. Null keeps them until they're deleted.
  // They're kept as well while the settings can't be read or make no sense.
  copyDays() { const from = load(this.config, SURE), n = from.locked || from.damaged ? null : this.settings(from).copyDays; return n === undefined ? COPY_DAYS : goodDays(n) && n ? n : null; }

  // projects: { key: { name, days: { date: [numbers in FIELDS order] }, logs, rest, old } }
  // logs holds the days of each log, rest what an older version saved beyond
  // them, and old the logs that were put together. An older version reads days.
  read(tries) {
    const from = load(this.file, tries), j = from.value, projects = {};
    if (from.locked) return { saved: 0, projects, locked: true };
    if (from.missing) return { saved: 0, projects };
    try {
      for (const [k, p] of Object.entries(j.projects)) {
        const rows = o => Object.fromEntries(Object.entries(o).map(([d, v]) => [d, fromSaved(v)]));
        if (!p.logs) { projects[k] = { name: p.name, days: rows(p.days) }; continue; }
        const q = projects[k] = { name: p.name, logs: Object.fromEntries(Object.entries(p.logs).map(([c, l]) => [c, { ...l, days: rows(l.days) }])), rest: rows(p.rest || {}), old: p.old || [] }; q.days = daysOf(q);
      }
      return { saved: j.saved || 0, projects };
    } catch { return { saved: 0, projects: {}, broken: true }; }
  }

  write(data) {
    const projects = {};
    const tidy = n => typeof n === 'number' ? +n.toFixed(8) : n, rows = o => Object.fromEntries(Object.keys(o).sort().map(d => [d, FIELDS.map(f => tidy(o[d][f]))]));
    for (const [k, p] of Object.entries(data.projects)) if (Object.keys(p.days).length) projects[k] = { name: p.name, days: rows(p.days), ...(p.logs && { logs: Object.fromEntries(Object.entries(p.logs).map(([c, l]) => [c, { ...l, days: rows(l.days) }])), rest: rows(p.rest), old: p.old }) };
    writeFile(this.file, JSON.stringify({ version: 1, saved: data.saved, fields: FIELDS, projects }));
  }

  // With a set time, it's due once that time has passed since the last save. A
  // last save in the future means the clock was wrong then, so it's due too.
  due(now = Date.now()) {
    const s = this.settings(), saved = this.read().saved;
    return s.historyDays > 0 && (saved > now || (s.collectAt ? saved < schedule.lastRun(s.collectAt, now) : now - saved > 12 * HOUR));
  }

  save(projects, now = Date.now()) {
    const from = load(this.config, SURE), keep = this.settings(from).historyDays, given = (from.value || {}).historyDays;
    if (!keep || from.locked) return false;
    const data = this.read(SURE);
    // Saving now would lose every day in a file that can't be opened.
    if (data.locked) return false;
    // A damaged file is set aside, never written over.
    if (data.broken) fs.renameSync(this.file, this.file.replace(/\.json$/, `-damaged-${now}.json`));
    const here = logsOf(projects), old = dayBefore(day(now), GONE_DAYS), next = {};
    for (const [k, v] of Object.entries(data.projects)) if (!projects.some(p => p.key === k)) {
      const r = v.logs || here.list.some(x => x.home === k) ? { name: v.name, ...settle(data, k, here, now) } : v; if (Object.keys(r.days).length) next[k] = r;
    }
    for (const p of projects) if (p.root) next[p.key] = { name: p.name, ...settle(data, p.key, here, now) };
    data.projects = next;
    for (const p of Object.values(data.projects)) if (p.logs) {
      const gone = Object.entries(p.logs).filter(([c, l]) => c !== GONE && !here.at.has(c) && !Object.values(l.days).some(d => d.sessions || d.opens) && !l.from && Object.keys(l.days).every(d => d < old)); if (!gone.length) continue;
      p.logs[GONE] = { size: 0, days: together([...gone.map(([, l]) => l.days), ...(p.logs[GONE] ? [p.logs[GONE].days] : [])]) };
      for (const [c] of gone) { delete p.logs[c]; p.old.push(c); }
    }
    // Nothing goes while the days to keep, or the time, aren't sure.
    const time = this.ageFrom(now); if (time !== null && !from.damaged && (given === undefined || goodDays(given))) this.prune(data, keep, time);
    this.write({ ...data, saved: now });
    return true;
  }

  // The time that age is counted from before anything is deleted, or null for
  // "delete nothing yet". A clock that jumped ahead makes everything look old, so
  // clock.json holds the last days this ran on, and trustedTime judges by those.
  // A day that is still to come was a wrong clock, so it's taken out again.
  ageFrom(now = Date.now()) {
    const from = load(this.clock, SURE); if (from.locked) return null;
    let seen = from.value && Array.isArray(from.value.seen) ? from.value.seen.filter(Number.isFinite) : null;
    // The first time, the days with use in the saved history stand in for it.
    if (!seen) { const had = this.read(SURE); if (had.locked) return null; seen = [...new Set(Object.values(had.projects).flatMap(p => Object.keys(p.days)))].map(d => new Date(d + 'T12:00').getTime()).filter(Number.isFinite); }
    seen = seen.filter(t => t <= now + 24 * HOUR && day(t) !== day(now)).concat(now).sort((a, b) => a - b).slice(-30);
    try { writeFile(this.clock, JSON.stringify({ seen })); } catch { /* this day isn't counted, which only makes it wait longer */ }
    return trustedTime(seen, now);
  }

  prune(data, keep, now = Date.now()) {
    if (data.locked) throw cantOpen('saved history');
    const oldest = dayBefore(day(now), keep - 1); let n = new Set();
    for (const p of Object.values(data.projects)) {
      for (const d in p.days) if (d < oldest) { n.add(d); delete p.days[d]; }
      if (p.logs) for (const days of [p.rest, ...Object.values(p.logs).map(l => l.days)]) for (const d in days) if (d < oldest) delete days[d];
      if (p.logs) for (const [c, l] of Object.entries(p.logs)) if (!Object.keys(l.days).length && !l.from) delete p.logs[c];
    }
    return n.size;
  }

  // p.all: every project that was read with it, as a log that counts in another one doesn't count here.
  days(p, now = Date.now()) { return settle(this.read(), p.key, logsOf(p.all || [p]), now).days; }

  // Every day of several projects together, also of those with no log left here.
  // wanted: says by its name whether a project belongs to them.
  daysOfAll(projects, wanted = () => true, now = Date.now()) {
    const was = this.read(), here = logsOf(projects), names = new Map([...Object.entries(was.projects).map(([k, v]) => [k, v.name]), ...projects.map(p => [p.key, p.name])]);
    const out = together([...names].filter(([, n]) => wanted(n)).map(([k]) => settle(was, k, here, now).days));
    for (const [k, value] of [['starts', []], ['older', {}]]) Object.defineProperty(out, k, { value }); return out;
  }

  // The days of projects with no log left here. What one of their helpers used
  // may count in a project that is, and then it isn't in here.
  gone(projects, now = Date.now()) {
    const was = this.read(), here = logsOf(projects);
    return Object.entries(was.projects).filter(([k]) => !projects.some(p => p.key === k)).map(([k, v]) => ({ name: v.name, days: settle(was, k, here, now).days }));
  }

  // Size is worked out from what is already saved, once there is a week of it.
  size(now = Date.now()) {
    const all = [...new Set(Object.values(this.read().projects).flatMap(p => Object.keys(p.days)))].sort();
    let bytes = 0; try { bytes = fs.statSync(this.file).size; } catch { /* nothing saved yet */ }
    const span = all.length ? Math.round((new Date(day(now) + 'T12:00') - new Date(all[0] + 'T12:00')) / 864e5) + 1 : 0, known = span >= 7;
    return { bytes, daysSaved: all.length, firstDay: all[0] || null, perDay: known ? bytes / span : GUESS_PER_DAY, how: known ? 'estimated from the size of what is saved so far' : 'a guess, until a week is saved' };
  }

  // Takes the new values, or a function that makes them from the settings now.
  // Damaged settings are set aside. The days to keep were lost with them, so
  // nothing is deleted for its age until they're chosen again.
  set(v) {
    const from = load(this.config, SURE); if (from.locked) throw cantOpen('settings');
    const was = this.settings(from), given = (from.value || {}).historyDays;
    if (from.damaged) Object.assign(was, { historyDays: MOST_DAYS, copyDays: null }); else if (given !== undefined) was.historyDays = given;
    const text = JSON.stringify({ ...was, ...(typeof v === 'function' ? v(was) : v) }, null, 2);
    if (from.damaged) fs.copyFileSync(this.config, this.config.replace(/\.json$/, `-damaged-${Date.now()}.json`));
    writeFile(this.config, text);
  }

  // Asked before a change that has more than one step, so it isn't left half done.
  check() {
    if (load(this.config, SURE).locked) throw cantOpen('settings');
    if (load(this.file, SURE).locked) throw cantOpen('saved history');
  }
  // The settings, or null when what they say can't be known.
  known() { const f = load(this.config, SURE); return f.locked || f.damaged ? null : this.settings(f); }
}

const megabytes = b => b < 1e4 ? 'under 0.01 MB' : `about ${(b / 1e6).toFixed(b < 1e5 ? 2 : b < 1e7 ? 1 : 0)} MB`;

module.exports = { codeOf, Daily, fromLogs, day, dayBefore, middle, opened, total, megabytes, FIELDS };
