'use strict';
// A small summary of each day's token use, kept on this computer, because
// Claude Code deletes its own logs. It holds numbers, dates and the project
// folder. It never holds messages, file contents or skill names.
const fs = require('fs'), path = require('path');
const { stepCost, loadedOf } = require('./prices'), { split } = require('./runs');
const { writeFile, COPY_DAYS } = require('./history'), schedule = require('./schedule');
const HOUR = 36e5, WEEK = 168 * HOUR, DEFAULT_DAYS = 365, MOST_DAYS = 36500, GUESS_PER_DAY = 600;
const FIELDS = ['sessions', 'helpers', 'startup', 'reread', 'newInput', 'output', 'cost', 'startupCost', 'unpriced', 'opening', 'unknown', 'unknownCost', 'unchecked', 'uncheckedCost', 'uncheckedSessions', 'opens', 'openSteps'];
const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayBefore = (d, n) => { const [y, m, x] = d.split('-').map(Number); return day(new Date(y, m - 1, x - n, 12)); };
const total = r => r.startup + r.reread + r.newInput + r.output + (r.unknown || 0);
const middle = a => { const s = a.filter(Boolean).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const opened = s => !s.helper && s.fresh && s.steps.length;

// Works out each day from the logs. A session counts on the day it started.
function fromLogs(sessions) {
  const out = {}, openings = {};
  const get = d => out[d] = out[d] || Object.fromEntries(FIELDS.map(f => [f, 0]));
  for (const s of sessions) {
    if (!s.steps.length) continue;
    const first = day(s.steps[0].at);
    get(first)[s.helper ? 'helpers' : 'sessions']++;
    if (opened(s)) { get(first).opens++; get(first).openSteps += s.steps.length; }
    if (opened(s)) (openings[first] = openings[first] || []).push(s.startup);
    if (!s.helper && s.steps.some(x => x.at > (s.checkedTo || 0))) get(first).uncheckedSessions++;
    for (const u of s.unknown || []) { const r = get(day(u.at)); r.unknown += u.tokens; if (u.cost === null) r.unpriced += u.tokens; else { r.unknownCost += u.cost; r.cost += u.cost; } }
    for (const x of s.steps) {
      const r = get(day(x.at)), k = split(x, loadedOf(s)), all = k.startup + k.reread + k.newInput, c = stepCost(x, loadedOf(s));
      r.startup += k.startup; r.reread += k.reread; r.newInput += k.newInput; r.output += k.output;
      if (c) { r.cost += c.total; r.startupCost += c.startup; } else r.unpriced += all + x.output;
      if (x.at > (s.checkedTo || 0)) { r.unchecked += all + x.output; if (c) r.uncheckedCost += c.total; }
    }
  }
  for (const d in out) { out[d].opening = middle(openings[d] || []); out[d].cost = +out[d].cost.toFixed(4); for (const k of ['startupCost', 'unknownCost', 'uncheckedCost']) out[d][k] = +out[d][k].toFixed(4); }
  return out;
}

// A day saved by a version that didn't look for unknown use was never checked.
function fromSaved(v) {
  const r = Object.fromEntries(FIELDS.map((f, i) => [f, v[i] || 0]));
  if (v.length <= FIELDS.indexOf('unknown')) { r.unchecked = total(r); r.uncheckedCost = r.cost; r.uncheckedSessions = r.sessions; }
  // The same goes for how many steps its new sessions took.
  if (!Number.isFinite(v[FIELDS.indexOf('opens')])) r.opens = r.openSteps = null;
  return r;
}

// Once logs are being deleted a day can only shrink, so the fuller copy is kept.
const merge = (a = {}, b = {}) => { const out = { ...a }; for (const d in b) if (!out[d] || total(b[d]) >= total(out[d])) out[d] = b[d]; return out; };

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

  // projects: { key: { name, days: { date: [numbers in FIELDS order] } } }
  read(tries) {
    const from = load(this.file, tries), j = from.value, projects = {};
    if (from.locked) return { saved: 0, projects, locked: true };
    if (from.missing) return { saved: 0, projects };
    try {
      for (const [k, p] of Object.entries(j.projects)) projects[k] = { name: p.name, days: Object.fromEntries(Object.entries(p.days).map(([d, v]) => [d, fromSaved(v)])) };
      return { saved: j.saved || 0, projects };
    } catch { return { saved: 0, projects: {}, broken: true }; }
  }

  write(data) {
    const projects = {};
    for (const [k, p] of Object.entries(data.projects)) if (Object.keys(p.days).length) projects[k] = { name: p.name, days: Object.fromEntries(Object.keys(p.days).sort().map(d => [d, FIELDS.map(f => p.days[d][f])])) };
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
    for (const p of projects) if (p.root) { const was = data.projects[p.key]; data.projects[p.key] = { name: p.name, days: merge(was && was.days, fromLogs(p.sessions)) }; }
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
    for (const p of Object.values(data.projects)) for (const d in p.days) if (d < oldest) { n.add(d); delete p.days[d]; }
    return n.size;
  }

  days(p) { const was = this.read().projects[p.key]; return merge(was && was.days, fromLogs(p.sessions)); }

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

module.exports = { Daily, fromLogs, day, dayBefore, middle, opened, total, megabytes, FIELDS };
