'use strict';
const path = require('path'), crypto = require('crypto');
const md = require('./markdown');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const short = s => sha(s).slice(0, 12);
const MIN_SESSIONS = 5;

// What the two places are called. The last heading is enough to tell them apart,
// unless both have the same one. Then it starts at the first that differs.
function namesOf(a, b) {
  const last = x => x.place[x.place.length - 1]; let from = 0;
  while (a.place[from] !== undefined && a.place[from] === b.place[from]) from++;
  return [a, b].map(x => !x.place.length ? 'no heading' : `“${last(a) === last(b) ? x.place.slice(Math.min(from, x.place.length - 1)).join(' > ') : last(x)}”`);
}
// Why a second copy of the same words may not be spare. Words introduced by
// different lines, such as “Never:” and “Ask first:”, are different rules, so
// both stay. Under different headings they may be, so a person has to look.
function placeOf(was, b) {
  const lead = l => l ? `“${l.charAt(0).toUpperCase() + l.slice(1)}”` : 'nothing';
  if (!md.sameLead(was, b)) return { keepBoth: `One copy comes under ${lead(was.lead)} and the other under ${lead(b.lead)}, so they are two different rules.` };
  if (!md.sameHeading(was, b)) { const [one, two] = namesOf(was, b); return { check: `One copy is under ${one} and the other under ${two}. It may mean something else there, so read both before cutting one.` }; }
  return {};
}
// The earlier copy that a later one repeats: one in the same place if there is
// one, otherwise one under another heading. Null when every earlier copy is
// introduced by other words.
function twin(earlier, b) {
  const same = earlier.filter(w => md.sameLead(w, b));
  return same.find(w => md.sameHeading(w, b)) || same[0] || null;
}

// Turns what a project loads into a list of trims a person can tick.
// used: Map of skill name to times used. sessions: how many sessions that covers.
function findTrims(setup, usage = () => ({})) {
  const out = [], names = md.projectNames(setup.files);
  for (const scope of ['project', 'personal']) {
    const first = new Map();
    for (const f of setup.files.filter(x => x.scope === scope && x.editable)) {
      const sure = [], unsure = [], lines = md.splitLines(f.text);
      for (const b of md.blocks(f.text, names)) {
        const earlier = first.get(b.key) || [], was = twin(earlier, b);
        first.set(b.key, [...earlier, { ...b, path: f.path }]);
        if (!was) continue;
        const why = placeOf(was, b).check;
        (why ? unsure : sure).push({ start: b.start, end: b.end, heading: b.heading, check: why, keep: { path: was.path, start: was.start, end: was.end, heading: was.heading } });
      }
      // A copy in another place is never suggested. It's listed for the person to judge.
      for (const [cuts, group] of [[sure, 'suggested'], [unsure, 'yours']]) {
        if (!cuts.length) continue;
        out.push({ id: short((group === 'yours' ? 'dup?' : 'dup') + f.path), kind: 'repeat', group, scope, path: f.path, sha: sha(f.text), cuts, count: cuts.length, check: group === 'yours' ? cuts[0].check : undefined,
          where: [...new Set(cuts.map(c => c.keep.path))], tokens: md.estimateTokens(cuts.map(c => lines.slice(c.start, c.end).join('')).join('')) });
      }
    }
  }
  for (const s of setup.skills) {
    const u = usage(s), enough = u.sessions >= MIN_SESSIONS;
    // A helper agent that names the skill gets its whole text, listed or not.
    if (u.times || s.neededBy) continue;
    out.push({ id: short('skill' + s.file), kind: 'skill', group: enough ? 'suggested' : 'yours', scope: s.scope, name: s.name, names: s.names, about: s.about, tokens: s.tokens, sessions: u.sessions, set: s.off });
  }
  for (const f of setup.files.filter(x => x.editable))
    for (const s of md.sections(f.text))
      out.push({ id: short('sec' + f.path + s.start + s.title), kind: 'section', group: 'yours', scope: f.scope, path: f.path, sha: sha(f.text), title: s.title, cuts: [{ start: s.start, end: s.end }], tokens: s.tokens });
  // A repeat can sit in a section that can be cut too, and so can the copy it
  // repeats. With such a section picked, this much of it isn't saved on top.
  for (const t of out.filter(x => x.kind === 'repeat')) {
    const size = c => md.splitLines(setup.files.find(f => f.path === t.path).text).slice(c.start, c.end).join('').length, all = t.cuts.reduce((n, c) => n + size(c), 0), holds = (path, c) => out.filter(s => s.kind === 'section' && s.path === path && s.cuts.some(x => overlaps(x, c))).map(s => s.id);
    t.parts = t.cuts.map(c => ({ tokens: t.tokens * size(c) / all, in: [...holds(t.path, c), ...holds(c.keep.path, c.keep)] })).filter(x => x.in.length);
  }
  return out.sort((a, b) => b.tokens - a.tokens);
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// What the picks save together. The page's bar adds them up in the same way.
function saving(picks) { const on = new Set(picks.map(x => x.id)); return picks.reduce((n, x) => n + Math.round(x.tokens - (x.parts || []).filter(a => a.in.some(i => on.has(i))).reduce((m, a) => m + a.tokens, 0)), 0); }

// Works out the exact new content of every file for the ticked trims.
// readFile returns a string, or null when the file does not exist.
function plan(trims, readFile) {
  const files = new Map(), sections = trims.filter(t => t.kind === 'section');
  const cut = trims.filter(t => t.cuts);
  for (const t of cut) {
    const text = readFile(t.path);
    if (text === null || sha(text) !== t.sha) throw Object.assign(new Error(path.basename(t.path) + ' has changed since the app read it. Refresh, then pick again.'), { code: 'stale' });
    if (!files.has(t.path)) files.set(t.path, { path: t.path, before: text, lines: md.splitLines(text), drop: new Set() });
    const f = files.get(t.path);
    for (const c of t.cuts) {
      // Never remove the second copy of a line whose first copy is going too.
      if (c.keep && sections.some(s => s.path === c.keep.path && s.cuts.some(x => overlaps(x, c.keep)))) continue;
      for (let i = c.start; i < c.end; i++) f.drop.add(i);
      const blank = i => i < 0 || i >= f.lines.length || !f.lines[i].trim();
      if (t.kind === 'repeat' && c.end < f.lines.length && blank(c.start - 1) && blank(c.end)) f.drop.add(c.end);
    }
  }
  const out = [...files.values()].filter(f => f.drop.size).map(f => ({
    path: f.path, before: f.before, after: f.lines.filter((_, i) => !f.drop.has(i)).join(''), hunks: hunks(f.lines, f.drop), }));
  const bySettings = new Map();
  for (const t of trims.filter(x => x.set)) bySettings.set(t.set.path, [...(bySettings.get(t.set.path) || []), t]);
  for (const [p, list] of bySettings) {
    const before = readFile(p);
    let json = {};
    if (before !== null && before.trim()) {
      try { json = JSON.parse(before.replace(/^\uFEFF/, '')); } catch { throw Object.assign(new Error(path.basename(p) + ' isn’t valid JSON, so the app won’t edit it. Fix the file, then refresh.'), { code: 'json' }); }
      if (!json || typeof json !== 'object' || Array.isArray(json)) throw Object.assign(new Error(path.basename(p) + ' doesn’t hold settings the app can edit.'), { code: 'json' });
    }
    const keys = [], cur = json[list[0].set.key], map = cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...cur } : {};
    for (const t of list) for (const n of t.names) { keys.push({ key: t.set.key, name: n, was: Object.hasOwn(map, n) ? map[n] : null, now: t.set.value }); map[n] = t.set.value; }
    json[list[0].set.key] = map;
    const indent = before ? (/^\{\r?\n([ \t]+)/.exec(before) || [, '  '])[1] : '  ', eol = before && before.includes('\r\n') ? '\r\n' : '\n';
    out.push({ path: p, before, after: JSON.stringify(json, null, indent).replace(/\n/g, eol) + eol, keys,
      hunks: [{ line: null, rows: keys.map(k => ({ t: '+', s: `"${k.name}": "${k.now}"` })) }] });
  }
  return out;
}

function hunks(lines, drop) {
  const out = []; let h = null, last = -9;
  for (const i of [...drop].sort((a, b) => a - b)) {
    if (i > last + 3 || !h) {
      if (h) for (let k = last + 1; k < Math.min(lines.length, last + 2); k++) h.rows.push({ t: ' ', s: lines[k].trimEnd() });
      h = { line: i + 1, rows: [] }; out.push(h);
      if (i > 0 && i - 1 > last) h.rows.push({ t: ' ', s: lines[i - 1].trimEnd() });
    } else for (let k = last + 1; k < i; k++) h.rows.push({ t: ' ', s: lines[k].trimEnd() });
    h.rows.push({ t: '-', s: lines[i].trimEnd() }); last = i;
  }
  if (h && last + 1 < lines.length) h.rows.push({ t: ' ', s: lines[last + 1].trimEnd() });
  return out;
}

module.exports = { saving, namesOf, findTrims, plan, sha, placeOf, twin };
