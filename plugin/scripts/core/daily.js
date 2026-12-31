'use strict';
// A small summary of each day's token use, kept on this computer, because
// Claude Code deletes its own logs. It holds numbers, dates and the project
// folder. It never holds messages, file contents or skill names.
const fs = require('fs'), path = require('path');
const { stepCost, loadedOf } = require('./prices'), { split } = require('./runs');
const { writeFile, COPY_DAYS } = require('./history'), schedule = require('./schedule');
const HOUR = 36e5, DEFAULT_DAYS = 365, GUESS_PER_DAY = 600;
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

class Daily {
  constructor(home) { this.file = path.join(home, 'daily-usage.json'); this.config = path.join(home, 'settings.json'); }

  settings() {
    let s = {}; try { s = JSON.parse(fs.readFileSync(this.config, 'utf8')); } catch { /* not set yet */ }
    const keep = s.historyDays;
    return { ...s, historyDays: keep === 0 || (Number.isInteger(keep) && keep > 0) ? keep : DEFAULT_DAYS };
  }

  // Days that saved originals are kept. Null keeps them until they're deleted.
  copyDays() { const n = this.settings().copyDays; return n === null || (Number.isInteger(n) && n > 0) ? n : COPY_DAYS; }

  // projects: { key: { name, days: { date: [numbers in FIELDS order] } } }
  read() {
    let text; try { text = fs.readFileSync(this.file, 'utf8'); } catch { return { saved: 0, projects: {} }; }
    try {
      const j = JSON.parse(text), projects = {};
      for (const [k, p] of Object.entries(j.projects)) projects[k] = { name: p.name, days: Object.fromEntries(Object.entries(p.days).map(([d, v]) => [d, fromSaved(v)])) };
      return { saved: j.saved || 0, projects };
    } catch { return { saved: 0, projects: {}, broken: true }; }
  }

  write(data) {
    const projects = {};
    for (const [k, p] of Object.entries(data.projects)) if (Object.keys(p.days).length) projects[k] = { name: p.name, days: Object.fromEntries(Object.keys(p.days).sort().map(d => [d, FIELDS.map(f => p.days[d][f])])) };
    writeFile(this.file, JSON.stringify({ version: 1, saved: data.saved, fields: FIELDS, projects }));
  }

  // With a set time, it's due once that time has passed since the last save.
  due(now = Date.now()) {
    const s = this.settings(), saved = this.read().saved;
    return s.historyDays > 0 && (s.collectAt ? saved < schedule.lastRun(s.collectAt, now) : now - saved > 12 * HOUR);
  }

  save(projects, now = Date.now()) {
    const keep = this.settings().historyDays;
    if (!keep) return false;
    const data = this.read();
    // A damaged file is set aside, never written over.
    if (data.broken) fs.renameSync(this.file, this.file.replace(/\.json$/, `-damaged-${now}.json`));
    for (const p of projects) if (p.root) { const was = data.projects[p.key]; data.projects[p.key] = { name: p.name, days: merge(was && was.days, fromLogs(p.sessions)) }; }
    this.prune(data, keep, now);
    this.write({ saved: now, projects: data.projects });
    return true;
  }

  prune(data, keep, now = Date.now()) {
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

  set(v) { writeFile(this.config, JSON.stringify({ ...this.settings(), ...v }, null, 2)); }
}

const megabytes = b => b < 1e4 ? 'under 0.01 MB' : `about ${(b / 1e6).toFixed(b < 1e5 ? 2 : b < 1e7 ? 1 : 0)} MB`;

module.exports = { Daily, fromLogs, day, dayBefore, middle, opened, total, megabytes, FIELDS };
