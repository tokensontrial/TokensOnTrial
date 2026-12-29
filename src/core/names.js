'use strict';
// Finds the files and folders an instruction file names that aren't there, so
// Claude can ask about a rule that points at nothing.
const fs = require('fs'), path = require('path'), md = require('./markdown'), { sets } = require('./examples');
const NAMED = /`([^`\n]+)`|\]\(([^)\s]+)\)/g;

// Only text with a slash, ending in a folder's slash or a file's ending, is
// surely a path. A bare name is often an example, and so is one with a gap in it.
function asPath(text) {
  const t = text.trim().replace(/#.*$/, '').replace(/:\d+(?:[-:]\d+)?$/, '');
  if (!t.includes('/') || /[\s<>*{}$|"'=]|:\/\/|\.\.\./.test(t) || /^[/~@-]/.test(t)) return null;
  return t.endsWith('/') || /\.\w{1,8}$/.test(t) ? t : null;
}

// A build or a later task may make a folder. A file missing from a folder that
// is there is more likely a mistake.
const later = (p, dirs) => p.endsWith('/') || !dirs.some(d => fs.existsSync(path.dirname(path.join(d, p))));

function names(file, root) {
  const text = fs.readFileSync(file, 'utf8'), dirs = [root, path.dirname(file)], lines = md.splitLines(text), kinds = md.annotate(lines), by = new Map();
  lines.forEach((l, i) => {
    if (kinds[i] !== 'text') return;
    for (const m of l.matchAll(NAMED)) { const p = asPath(m[1] || m[2]); if (p) by.set(p, (by.get(p) || new Set()).add(i + 1)); }
  });
  const there = p => dirs.some(d => fs.existsSync(path.join(d, p)));
  const all = [...by].map(([p, at]) => ({ path: p, lines: [...at] }));
  const gone = all.filter(x => !there(x.path));
  // How many examples of one rule a passage holds, so a set of them isn't overlooked.
  const many = new Map(sets(text).map(s => [s.lines, s.examples.length]));
  return { missing: gone.filter(x => !later(x.path, dirs)), maybeMadeLater: gone.filter(x => later(x.path, dirs)), found: all.filter(x => there(x.path)).map(x => x.path), passages: md.passages(text).map(p => ({ ...p, examples: many.get(p.lines) })) };
}
module.exports = { names };
