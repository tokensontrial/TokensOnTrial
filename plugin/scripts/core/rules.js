'use strict';
// Finds the rules in instruction files: sentences with must, never, always or
// another strong word, such as "under no circumstances" or "only ... may", orders that start with "do not", and list items under a "Never:" line. Each
// one is then marked as kept, changed or missing after a trim.
const md = require('./markdown');

const STRONG = /(?<![\w-])(must|mustn't|never|always|should not|shouldn't|under no circumstances|on no account|at no time|in no case|not allowed|not permitted|forbidden|prohibited|required)(?![\w-])/gi;
// "Only the owner may delete it." The words between can be anything.
const ONLY = /(?<![\w-])only(?![\w-])[^.;]{1,100}?(?<![\w-])(?:may|allowed|permitted)(?![\w-])/g;
// "Don't push" is a rule. "Visitors don't see it" isn't.
const DONT = /(?:^|[,;:(]\s*|\b(?:and|but|so|then|or|also|please)\s+)(do not|don't|avoid)\b/gi;
// Words that say what may not be done.
const BAN = /(?<![\w-])(?:no|not|never|only|avoid|without|forbidden|prohibited|\w+n't)(?![\w-])/i;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
const straight = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const plain = s => straight(s).replace(/\*\*|(?<!\w)__|__(?!\w)/g, '').replace(/\s+/g, ' ').trim();
const force = s => { const t = plain(s); return [...t.matchAll(STRONG), ...t.matchAll(DONT)].map(m => m[1].toLowerCase()).concat([...t.replace(/^Only\b/, 'only').matchAll(ONLY)].map(() => 'only may')).sort().join(' '); };
const same = s => { const t = plain(s).replace(/[.,;:!]+$/, ''); return t.charAt(0).toLowerCase() + t.slice(1); };
const sentences = s => s.split(/(?<=[.!?]["'”’)\]*`]*)\s+(?=["'“‘(\[`*]*[\p{Lu}\p{N}])/u).filter(x => x.trim());

// Every sentence of a file, with the "Never:" line or heading it sits under.
// Text that Claude Code strips before sending is left out.
function units(text) {
  const lines = md.splitLines(text), kinds = md.annotate(lines), out = [];
  const top = /^\uFEFF?---\s*$/.test(lines[0] || '') ? lines.findIndex((l, i) => i && l.trim() === '---') : -1;
  let heading = '', lead = '', block = null;
  const add = (t, under, example = '', prose = false) => { for (const s of sentences(t.replace(/\s+/g, ' ').trim())) out.push({ was: s, under, prose, key: `${example}${under && force(under)}|${same(s)}` }); };
  const flush = () => {
    if (!block) return;
    const t = block.text.trim(); add(t, block.item ? lead || heading : '', block.example ? 'example ' : '', !block.alone);
    if (/:[*_]*$/.test(t) && force(t)) lead = t.replace(/[*_]/g, ''); else if (!block.item) lead = '';
    block = null;
  };
  lines.forEach((raw, i) => {
    const l = raw.replace(/^\uFEFF/, '').replace(kinds[i] === 'text' ? /^\s*(?:>\s?)+/ : /$^/, ''), h = kinds[i] === 'text' && /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    if (kinds[i] === 'comment' || !l.trim()) return flush();
    if (h) { flush(); lead = ''; heading = force(h[1]) && h[1].split(/\s+/).length <= 6 ? h[1] : ''; return add(h[1], ''); }
    const item = kinds[i] === 'text' && BULLET.test(l), t = l.replace(BULLET, '');
    // Code and table rows stand alone. A folded setting at the top runs on.
    const alone = kinds[i] === 'code' ? !(i < top && /^\s/.test(l)) : /^\s*\|/.test(l);
    if (item || alone || !block || block.alone && kinds[i] === 'text') { flush(); block = { text: item || kinds[i] === 'code' ? t : l, item, alone, example: kinds[i] === 'code' && i > top }; } else block.text += ' ' + l;
  });
  flush();
  return out;
}

const SMALL = new Set("a an the and or but of to in on at for with by is are be it its this that you your we our i as if when then so not do does don't must never always should can will please make sure any all".split(' '));
const words = s => new Set((plain(s).toLowerCase().match(/[\p{L}\p{N}_](?:[\p{L}\p{N}_./'-]*[\p{L}\p{N}_])?/gu) || []).filter(w => !SMALL.has(w)));
// How much of the shorter sentence is in the longer one.
function alike(a, b) { let n = 0; for (const w of a) if (b.has(w)) n++; return n < 2 ? 0 : n / Math.min(a.size, b.size) + n / 1000; }
const LEAST = 0.6;
// What a ban is about: the words after it. New wording that shares none of them
// is about the rest of the sentence, so the ban itself is gone.
const banned = s => { const t = plain(s), m = BAN.exec(t), w = m && words(t.slice(m.index + m[0].length)); return w && w.size > 2 ? w : null; };
const bans = r => BAN.test(plain(`${r.under || ''} ${r.was}`));

// changes: [{ path, before, after }]. others: [{ path, text }], files that load
// too and stay as they are. Null when the changed text held no rules.
function compare(changes, others = []) {
  const files = changes.filter(c => /\.md$/i.test(c.path) && c.before !== null).map(c => ({ path: c.path, was: units(c.before), now: units(c.after) }));
  const old = new Set(files.flatMap(f => f.was.map(u => u.key))), rest = others.filter(o => !changes.some(c => c.path === o.path)).map(o => ({ path: o.path, now: units(o.text) }));
  const left = [...files, ...rest].map(f => ({ path: f.path, keys: new Set(f.now.map(u => u.key)) }));
  // Only a sentence the trim wrote can be a rule's new wording.
  const fresh = files.flatMap(f => f.now.filter(u => !old.has(u.key)).map(u => ({ ...u, path: f.path, words: words(u.was) })));
  const r = { kept: [], changed: [], missing: [], alsoGone: [] };
  for (const f of files) for (const u of new Map(f.was.map(x => [x.key, x])).values()) {
    if (!u.under && !force(u.was)) {
      // Not marked as a rule, but it may still tell Claude to do something.
      if (u.prose && !left.some(x => x.keys.has(u.key)) && !fresh.some(x => alike(words(u.was), x.words) >= LEAST)) r.alsoGone.push({ path: f.path, was: u.was });
      continue;
    }
    if (u.key.startsWith('example ') && f.was.some(x => x.key === u.key.slice(8))) continue;
    const rule = { path: f.path, under: u.under, was: u.was }, at = left.find(x => x.path === f.path && x.keys.has(u.key)) || left.find(x => x.keys.has(u.key));
    if (at) { r.kept.push({ ...rule, in: at.path }); continue; }
    const mine = words(u.was), ban = banned(u.was), best = fresh.filter(x => !ban || [...ban].filter(w => x.words.has(w)).length > 1).map(x => ({ x, n: alike(mine, x.words) })).sort((a, b) => b.n - a.n)[0];
    if (best && best.n >= LEAST) r.changed.push({ ...rule, now: best.x.was, nowUnder: best.x.under, in: best.x.path, weaker: bans(rule) && !bans({ was: best.x.was, under: best.x.under }) || undefined }); else r.missing.push(rule);
  }
  return r.kept.length + r.changed.length + r.missing.length + r.alsoGone.length ? r : null;
}

const MOST = 30;
// The same result, short enough to show. show turns a path into a name.
function summary(r, show) {
  if (!r) return null;
  const full = (under, s) => under ? `${under.replace(/:$/, '')}: ${s}` : s, away = r.kept.filter(x => x.in !== x.path);
  return { kept: r.kept.length, keptIn: away.length ? away.map(x => ({ file: show(x.path), rule: full(x.under, x.was), nowIn: show(x.in) })) : undefined,
    changed: r.changed.map(x => ({ file: show(x.path), was: full(x.under, x.was), now: full(x.nowUnder, x.now), weaker: x.weaker })), missing: r.missing.map(x => ({ file: show(x.path), rule: full(x.under, x.was) })),
    alsoGone: r.alsoGone.length ? r.alsoGone.slice(0, MOST).map(x => ({ file: show(x.path), text: x.was })) : undefined, alsoGoneMore: Math.max(0, r.alsoGone.length - MOST) || undefined };
}

module.exports = { compare, summary };
