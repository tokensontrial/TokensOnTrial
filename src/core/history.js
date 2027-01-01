'use strict';
// Applies planned changes and puts them back. An exact copy of an instruction
// file is written before the file itself is touched. A settings file gets a note
// of what changed instead, because it can hold passwords and keys.
const fs = require('fs'), path = require('path');
const { remove } = require('./remove');
const { sha } = require('./trims'), md = require('./markdown');
const COPY_DAYS = 90, DAY = 864e5;

const readFile = f => {
  let buf; try { buf = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const text = buf.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buf)) throw new Error(path.basename(f) + ' isn’t saved as UTF-8 text, so the app won’t edit it.');
  return text;
};

function writeFile(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  let mode; try { mode = fs.statSync(f).mode; } catch { /* new file */ }
  const tmp = f + '.tot-' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, text, mode === undefined ? {} : { mode });
    fs.renameSync(tmp, f);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* never created */ }
    // Windows refuses the rename while another program has the file open.
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
    fs.writeFileSync(f, text);
  }
}

// Only the owner can open the folder. On Windows it's inside the person's own
// folder, which Windows already keeps from other people.
// Copies a folder file by file. On Windows, Node's own way to do it goes wrong
// when a name has a letter such as é or ’ in it, as a user's folder can.
function copyFolder(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) { const a = path.join(from, e.name), b = path.join(to, e.name); if (e.isDirectory()) copyFolder(a, b); else fs.copyFileSync(a, b); }
}

function ownFolder(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); if (process.platform !== 'win32') try { fs.chmodSync(dir, 0o700); } catch { /* not ours to change */ } }

// A settings file can hold passwords and keys, so no copy of it is kept. The
// record says which settings were changed and what they were, and how the file
// was laid out, which is enough to put it back.
const plainJson = t => JSON.parse(t.replace(/^\uFEFF/, ''));
const write = (json, l) => (l.bom ? '\uFEFF' : '') + JSON.stringify(json, null, l.indent).replace(/\n/g, l.eol) + l.end;
function layoutOf(text) {
  if (text === null) return null;
  const l = { bom: text.startsWith('\uFEFF'), indent: (/^\uFEFF?\{\r?\n([ \t]+)/.exec(text) || [, ''])[1], eol: text.includes('\r\n') ? '\r\n' : '\n', end: /\s*$/.exec(text)[0] };
  try { return write(plainJson(text), l) === text ? l : null; } catch { return null; }
}
// The outermost folder that has to be made for a new file, and the way back:
// folders that were made for it go again, from the inside out, while empty.
function toMake(f) { let made = null; for (let d = path.dirname(f); !fs.existsSync(d) && path.dirname(d) !== d; d = path.dirname(d)) made = d; return made || undefined; }
function dropEmpty(f, made) { if (!made) return; for (let d = path.dirname(f); d === made || d.startsWith(made + path.sep); d = path.dirname(d)) try { fs.rmdirSync(d); } catch { return; } }
const has = (o, n) => o && Object.hasOwn(o, n) ? o[n] : null;
// Takes the plugin's own entries back out of the settings.
function takeOut(json, keys) {
  for (const k of keys) {
    if (k.list) { if (Array.isArray(json[k.key])) json[k.key] = json[k.key].filter(x => k.field ? !x || x[k.field] !== k.name : x !== k.name); continue; }
    // The value sits in a map such as "env", or at the top of the file.
    const m = k.top ? json : json[k.key] || (k.was === null ? null : json[k.key] = {}), n = k.top ? k.key : k.name;
    if (!m || has(m, n) !== k.now) continue; if (k.was === null) delete m[n]; else m[n] = k.was;
  }
  for (const key of new Set(keys.filter(k => !k.top).map(k => k.key))) if (json[key] && !Object.keys(json[key]).length) delete json[key];
  return json;
}
// The settings file as it was before the change, worked out from the one now.
function settingsBefore(text, f) {
  const l = f.layout || { indent: (/^\uFEFF?\{\r?\n([ \t]+)/.exec(text) || [, '  '])[1], eol: text.includes('\r\n') ? '\r\n' : '\n' };
  return write(takeOut(plainJson(text), f.keys), { end: l.eol, ...l });
}
const fileSize = f => { try { return fs.statSync(f).size; } catch { return 0; } };
const sizeOf = d => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); n += e.isDirectory() ? sizeOf(f) : fs.lstatSync(f).size; } } catch { /* gone */ } return n; };

class History {
  constructor(dir) { this.dir = dir; }
  recordPath(id) { return path.join(this.dir, id, 'record.json'); }
  save(r) { writeFile(this.recordPath(r.id), JSON.stringify(r, null, 2)); }

  list() {
    let ids; try { ids = fs.readdirSync(this.dir); } catch { return []; }
    return ids.map(i => { try { return JSON.parse(fs.readFileSync(this.recordPath(i), 'utf8')); } catch { return null; } }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  }

  apply(changes, info) {
    if (!changes.length) throw new Error('Nothing to change.');
    for (const c of changes) if (readFile(c.path) !== c.before) throw Object.assign(new Error(path.basename(c.path) + ' has changed since you reviewed it. Refresh, then pick again.'), { code: 'stale' });
    const at = new Date().toISOString();
    let id = at.replace(/[:.]/g, '-'); for (let n = 2; fs.existsSync(path.join(this.dir, id)); n++) id = at.replace(/[:.]/g, '-') + '-' + n;
    const rec = { id, at, ...info, undone: null, files: changes.map((c, i) => ({ path: c.path, copy: c.before === null || c.keys ? null : i + '-' + path.basename(c.path), created: c.before === null, madeFolder: c.before === null ? toMake(c.path) : undefined, after: sha(c.after), cut: /\.md$/i.test(c.path) && c.before !== null ? Math.max(0, md.loadedTokens(c.before) - md.loadedTokens(c.after)) : undefined, keys: c.keys || null, layout: c.keys ? layoutOf(c.before) : undefined, restored: false })) };
    ownFolder(path.dirname(this.dir)); fs.mkdirSync(path.join(this.dir, id), { recursive: true });
    changes.forEach((c, i) => { if (rec.files[i].copy) fs.writeFileSync(path.join(this.dir, id, rec.files[i].copy), c.before, { mode: 0o600 }); });
    this.save(rec);
    const done = [];
    try { for (const c of changes) { writeFile(c.path, c.after); done.push(c); } }
    catch (e) {
      for (const c of done) { if (c.before === null) fs.unlinkSync(c.path); else writeFile(c.path, c.before); }
      remove(path.join(this.dir, id), { recursive: true, force: true });
      throw e;
    }
    return rec;
  }

  // For a trim that was put back by a later edit: neither is left to undo.
  close(...ids) { for (const r of this.list()) if (ids.includes(r.id) && !r.undone) { this.save({ ...r, undone: new Date().toISOString() }); this.drop(r.id); } }

  // Restores each file that still holds what the app wrote. A settings file that
  // was edited since then only has the app's own entries taken back out.
  undo(id) {
    const rec = this.list().find(r => r.id === id);
    if (!rec || rec.undone) throw new Error('That change can’t be undone, because it’s already been put back or its record is missing.');
    if (rec.cleared) throw new Error('That change can’t be undone any more, because its saved original was deleted.');
    const blocked = [];
    for (const f of rec.files) {
      if (f.restored) continue;
      const now = readFile(f.path);
      if (now !== null && sha(now) === f.after) {
        if (isNew(f)) { fs.unlinkSync(f.path); dropEmpty(f.path, f.madeFolder); }
        else if (f.keys) writeFile(f.path, settingsBefore(now, f));
        else writeFile(f.path, fs.readFileSync(path.join(this.dir, id, f.copy), 'utf8'));
      } else if (f.keys && now !== null) {
        let text; try { text = settingsBefore(now, { keys: f.keys }); } catch { blocked.push(f.path); continue; }
        writeFile(f.path, text);
      } else if (f.keys) { /* settings file is gone, so there is nothing left to take out */ }
      else { blocked.push(f.path); continue; }
      f.restored = true;
    }
    if (!blocked.length) rec.undone = new Date().toISOString();
    this.save(rec); if (rec.undone) this.drop(id);
    return { record: rec, blocked, folder: path.join(this.dir, id) };
  }

  // Deletes the copies of one change. The record stays, as it holds no file text.
  drop(id, r = this.list().find(x => x.id === id)) {
    if (!r) return;
    for (const f of r.files) if (f.copy) remove(path.join(this.dir, id, path.basename(f.copy)), { force: true });
    this.save({ ...r, cleared: r.undone || !r.files.some(f => f.copy) ? r.cleared : new Date().toISOString(), files: r.files.map(f => ({ ...f, copy: null, created: isNew(f) })) });
  }
  // Copies of settings files that versions before 0.9.12 kept.
  scrub() {
    for (const r of this.list()) if (r.files.some(f => f.copy && f.keys)) {
      for (const f of r.files) if (f.copy && f.keys) { const c = path.join(this.dir, r.id, path.basename(f.copy)); try { f.layout = layoutOf(readFile(c)); } catch { /* laid out as the file is now */ } remove(c, { force: true }); f.copy = null; f.created = false; }
      this.save(r);
    }
  }
  // Trials keep Claude's answers and code beside the history. Only the result
  // stays after a clean-up. One that may still be running is left alone.
  trials(before, now) {
    const top = path.join(path.dirname(this.dir), 'trials'); let all; try { all = fs.readdirSync(top); } catch { return []; }
    return all.map(n => path.join(top, n)).filter(d => { try {
      const done = fs.existsSync(path.join(d, 'outcome.json')), at = fs.statSync(path.join(d, 'key.json')).mtimeMs;
      return at < before && (done || at < now - DAY) && (!done || fs.existsSync(path.join(d, 'results')));
    } catch { return false; } });
  }
  // What a clean-up would delete: everything, or only what is older than some days.
  old(days = 0, now = Date.now()) {
    const before = days ? now - days * DAY : Infinity, changes = this.list().filter(r => r.files.some(f => f.copy) && Date.parse(r.at) < before), trials = this.trials(before, now);
    const bytes = changes.reduce((n, r) => n + r.files.reduce((m, f) => m + (f.copy ? fileSize(path.join(this.dir, r.id, path.basename(f.copy))) : 0), 0), 0) + trials.reduce((n, d) => n + sizeOf(d), 0);
    return { changes: changes.map(r => r.id), trials, count: changes.length + trials.length, bytes };
  }
  clear(days = 0, now = Date.now()) {
    const o = this.old(days, now), by = new Map(this.list().map(r => [r.id, r])); o.changes.forEach(i => this.drop(i, by.get(i)));
    for (const d of o.trials) if (fs.existsSync(path.join(d, 'outcome.json'))) for (const n of ['results', 'copies', 'tasks.json', 'run-settings.json', 'scores.json', 'proof.json']) remove(path.join(d, n), { recursive: true, force: true }); else remove(d, { recursive: true, force: true });
    return o;
  }
}

// Records made before 0.9.12 have no copy only when the change made the file.
const isNew = f => f.created === undefined ? f.copy === null : f.created;

// Sorting tickets is kept here too, so it can be undone, but it isn't a trim.
// Records made before 0.6.2 are told apart by their title.
const isTickets = r => r.kind === 'tickets' || (r.kind === undefined && !r.tokens && (r.titles || []).some(t => /^(Tickets (sorted|split) from |Ticket .+ moved to (current|backlog|finished)$|Ticket index rebuilt$)/.test(t)));

// A changed limit or an added rule isn't a trim that a trial could compare.
const isTrim = r => !isTickets(r) && r.kind !== 'limit' && r.kind !== 'rule';

module.exports = { copyFolder, COPY_DAYS, ownFolder, settingsBefore, isNew, isTickets, isTrim, History, readFile, writeFile };
