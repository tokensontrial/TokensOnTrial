'use strict';
// Turns a list of wording changes into exact file changes, for the plugin's
// skills. Nothing is written here. A change that was shown to the person gets a
// code, and only that same change can then be applied.
const fs = require('fs'), path = require('path');
const { readFile } = require('./history');
const { sha } = require('./trims');
const md = require('./markdown');

const real = f => { try { return fs.realpathSync(f); } catch { const up = path.dirname(f); return up === f ? f : path.join(real(up), path.basename(f)); } };
const inside = (f, dir) => { const r = path.relative(real(dir), f); return r !== '' && !r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r); };
const fail = m => { throw new Error(m); };

function resolve(file, { root, dir }) {
  const f = real(path.resolve(root, file.replace(/^~(?=[\\/])/, require('os').homedir())));
  if (inside(f, path.join(dir, 'plugins')) || inside(f, path.join(dir, 'skills', 'synced'))) fail(`${file} belongs to an installed plugin, so it can only be changed through that plugin.`);
  if (inside(f, path.join(root, '.git'))) fail(`${file} is part of git’s own data, so it’s left alone.`);
  if (!inside(f, root) && !inside(f, dir)) fail(`${file} is outside this project and your Claude Code folder.`);
  // These can hold passwords and keys, and an edit is shown and copied.
  if (/^(settings(\..+)?\.json|\.?mcp\.json|\.claude\.json|\.credentials\.json|\.env(\..*)?)$/i.test(path.basename(f))) fail(`${file} can hold passwords and keys, so its text is never shown or copied. Use the commands for connectors, skills and limits instead.`);
  return f;
}

const lineAt = (text, n) => { let i = 0; for (let l = 1; l < n; l++) { i = text.indexOf('\n', i) + 1; if (!i) return -1; } return i; };

// edits: [{ file, old, new, line? }]. line picks one copy when old appears more than once.
function planEdits(edits, where) {
  const files = new Map();
  for (const e of edits) {
    if (!e || typeof e.file !== 'string' || typeof e.old !== 'string' || typeof e.new !== 'string' || !e.old) fail('Each edit needs "file", "old" and "new" as text, and "old" can’t be empty.');
    const p = resolve(e.file, where);
    if (!files.has(p)) { const before = readFile(p); if (before === null) fail(`${e.file} doesn’t exist.`); files.set(p, { path: p, name: e.file, before, cuts: [] }); }
    const f = files.get(p), eol = f.before.includes('\r\n') ? '\r\n' : '\n', fix = s => s.replace(/\r?\n/g, eol);
    const was = fix(e.old), now = fix(e.new);
    let at;
    if (e.line) { at = lineAt(f.before, e.line); if (at < 0 || !f.before.startsWith(was, at)) fail(`Line ${e.line} of ${e.file} doesn’t hold the old text.`); }
    else {
      at = f.before.indexOf(was);
      if (at < 0) fail(`The old text isn’t in ${e.file} word for word: “${e.old.slice(0, 60)}”`);
      if (f.before.indexOf(was, at + 1) >= 0) fail(`The old text is in ${e.file} more than once. Add "line" to say which: “${e.old.slice(0, 60)}”`);
    }
    f.cuts.push({ at, end: at + was.length, was, now });
  }
  return [...files.values()].map(f => {
    f.cuts.sort((a, b) => a.at - b.at);
    f.cuts.forEach((c, i) => { if (i && c.at < f.cuts[i - 1].end) fail(`Two edits to ${f.name} overlap.`); });
    let after = '', i = 0;
    for (const c of f.cuts) { after += f.before.slice(i, c.at) + c.now; i = c.end; }
    return { path: f.path, before: f.before, after: after + f.before.slice(i), cuts: f.cuts };
  }).filter(c => c.before !== c.after);
}

function settingsIn(p, text) {
  if (text === null || !text.trim()) return {};
  let j; try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { j = null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) fail(path.basename(p) + ' isn’t valid JSON, so it’s left alone. Fix the file first.');
  return j;
}
function settingsText(json, before) {
  const indent = before ? (/^\{\r?\n([ \t]+)/.exec(before) || [, '  '])[1] : '  ', eol = before && before.includes('\r\n') ? '\r\n' : '\n';
  return JSON.stringify(json, null, indent).replace(/\n/g, eol) + eol;
}

// Adds names to a list in a settings file, and says which ones it added.
// With a field, each entry is an object that holds the name in that field.
function planList({ path: p, key, field }, names, read = readFile) {
  const before = read(p), json = settingsIn(p, before);
  const cur = Array.isArray(json[key]) ? json[key] : [], add = names.filter(n => !cur.some(x => field ? x && x[field] === n : x === n));
  if (!add.length) return [];
  json[key] = [...cur, ...add.map(n => field ? { [field]: n } : n)];
  return [{ path: p, before, after: settingsText(json, before), keys: add.map(name => ({ key, name, list: true, field })) }];
}

// Sets one value in a settings file, or takes it out when value is null.
function planValue(p, { key, name }, value, read = readFile) {
  const before = read(p), json = settingsIn(p, before); let was;
  if (name) {
    const map = json[key] && typeof json[key] === 'object' && !Array.isArray(json[key]) ? { ...json[key] } : {}; was = Object.hasOwn(map, name) ? map[name] : null;
    if (value === null) delete map[name]; else map[name] = value;
    if (Object.keys(map).length) json[key] = map; else delete json[key];
  } else { was = Object.hasOwn(json, key) ? json[key] : null; if (value === null) delete json[key]; else json[key] = value; }
  return was === value ? [] : [{ path: p, before, after: settingsText(json, before), keys: [{ key, name, was, now: value, top: !name || undefined }] }];
}

const codeOf = changes => sha(JSON.stringify(changes.map(c => [c.path, c.before, c.after]))).slice(0, 10);

// A settings file can hold keys next to the setting that changes, so only that
// setting is shown.
function settingRows(keys) {
  const say = (k, v) => k.list ? `"${k.key}": ${JSON.stringify(k.field ? { [k.field]: k.name } : k.name)}` : `${k.top ? '' : `"${k.key}" › `}"${k.top ? k.key : k.name}": ${JSON.stringify(v)}`;
  return [null, ...keys.flatMap(k => [...(!k.list && k.was !== null ? [['-', say(k, k.was)]] : []), ...(k.list || k.now !== null ? [['+', say(k, k.now)]] : [])]), null];
}

// Compares line by line and keeps one line around each change. A null is a gap.
function rowsOf(change) {
  if (change.keys) return settingRows(change.keys);
  const lines = t => t ? md.splitLines(t) : [], a = lines(change.before), b = lines(change.after);
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), rows = [];
  if (x.length * y.length > 4e6) { x.forEach(l => rows.push(['-', l])); y.forEach(l => rows.push(['+', l])); }
  else {
    const t = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { rows.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j === y.length || t[i + 1][j] >= t[i][j + 1])) rows.push(['-', x[i++]]);
      else rows.push(['+', y[j++]]);
    }
  }
  if (s) rows.unshift([' ', a[s - 1]]);
  if (e) rows.push([' ', a[a.length - e]]);
  const out = [];
  rows.forEach((r, i) => {
    if (r[0] !== ' ' || (rows[i - 1] || ' ')[0] !== ' ' || (rows[i + 1] || ' ')[0] !== ' ') out.push([r[0], r[1].replace(/\r?\n$/, '')]);
    else if (out[out.length - 1]) out.push(null);
  });
  return out;
}

const diff = (change, name) => [`--- ${name}${change.before === null ? ' (new file)' : ''}`, ...rowsOf(change).map(r => r ? r.join(' ') : '  ...')].join('\n');

// Only what loads at startup is saved in every session. The rest, such as a
// skill's body, is saved only when Claude reads that file.
function saved(changes, atStart) {
  const docs = changes.filter(c => /\.md$/i.test(c.path)), sum = f => docs.reduce((n, c) => n + f(c, c.before) - f(c, c.after), 0);
  const start = sum((c, t) => atStart(c.path, t)), all = sum((c, t) => t === null ? 0 : md.loadedTokens(t));
  // The two are estimated at different rates, so a small change can't be told apart from none.
  return { start, whenRead: Math.max(0, all - start) };
}

module.exports = { planEdits, planList, planValue, resolve, codeOf, diff, rowsOf, saved };
