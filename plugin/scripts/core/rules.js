'use strict';
// Finds the rules in instruction files: sentences with must, never, always or
// another strong word, such as "under no circumstances" or "only ... may", orders that start with "do not", and list items under a "Never:" line. Each
// one is then marked as kept, changed or missing after a trim.
const md = require('./markdown'), { namesOf } = require('./trims');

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
const same = s => md.fold(plain(s).replace(/[.,;:!]+$/, ''));
const sentences = s => s.split(/(?<=[.!?]["'”’)\]*`]*)\s+(?=["'“‘(\[`*]*[\p{Lu}\p{N}])/u).filter(x => x.trim());

// Two lists are the same only when their "Never:" lines say the same: "Never on a
// Friday:" and "Never without a review:" hold different rules.
const over = u => u && force(u) ? same(u.replace(/[*_]/g, '')).toLowerCase() : '';

// Every sentence of a file, with the "Never:" line or heading it sits under.
// isLead marks such a line, because the items under it are the rules. An item's
// list is the line it sits under.
// Text that Claude Code strips before sending is left out.
function units(text, names) {
  const lines = md.splitLines(text), kinds = md.annotate(lines), out = [], heads = md.headsOf(lines, kinds, names);
  const top = /^\uFEFF?---\s*$/.test(lines[0] || '') ? lines.findIndex((l, i) => i && l.trim() === '---') : -1;
  let heading = '', intros = [], after = false, skip = 0, lead = '', block = null, leadAt = null, headAt = null, deep = -1;
  const add = (t, under, example = '', prose = false) => { for (const s of sentences(t.replace(/\s+/g, ' ').trim())) out.push({ was: s, under, place: [...heads.place(), ...intros.map(x => x.text)], prose, list: over(under), key: `${example}${over(under)}|${same(s)}` }); };
  const flush = () => {
    if (!block) return;
    intros = block.item ? intros.filter(x => x.indent < block.indent) : block.indent > 0 || after ? intros : []; after = false;
    const t = block.text.trim(), by = block.item ? lead ? leadAt : heading ? headAt : null : null;
    // A heading that says something itself is a rule too, and so is a list item with more items beside it.
    if (by && (lead ? block.indent > deep : !words(by.was).size)) by.isLead = true;
    add(t, block.item ? lead || heading : '', block.example ? 'example ' : '', !block.alone);
    if (/:[*_]*$/.test(t) && force(t)) { const last = out[out.length - 1]; lead = (force(last.was) ? last.was : t).replace(/[*_]/g, ''); leadAt = last; deep = block.item ? block.indent : -1; } else if (!block.item) lead = '';
    // A line with a strong word, such as “Never:”, is kept with its items in another way.
    if (md.INTRO.test(t) && !force(t)) { intros = [...(block.item ? intros : []), { indent: block.item ? block.indent : -1, text: md.leadName(t) }]; after = !block.item; }
    block = null;
  };
  lines.forEach((raw, i) => {
    if (i < skip) return;
    const l = raw.replace(/^\uFEFF/, '').replace(kinds[i] === 'text' ? /^\s*(?:>\s?)+/ : /$^/, '');
    // So does a line across the page.
    if (kinds[i] === 'comment' || !l.trim() || kinds[i] === 'text' && /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(l)) return flush();
    const h = heads.at(i, l, flush);
    if (h) { lead = ''; intros = []; skip = i + h.lines; heading = !h.tag && force(h.title) && h.title.split(/\s+/).length <= 6 ? h.title : ''; add(h.title, ''); headAt = out[out.length - 1] || null; return; }
    const item = kinds[i] === 'text' && BULLET.test(l), t = l.replace(BULLET, '');
    // Code and table rows stand alone. A folded setting at the top runs on.
    const alone = kinds[i] === 'code' ? !(i < top && /^\s/.test(l)) : /^\s*\|/.test(l);
    if (item || alone || !block || block.item && kinds[i] === 'text' && md.introOf(lines, kinds, i) || block.alone && kinds[i] === 'text') { flush(); block = { text: item || kinds[i] === 'code' ? t : l, item, alone, indent: l.search(/\S/), example: kinds[i] === 'code' && i > top }; } else block.text += ' ' + l;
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

// The same words in two sections can be two rules, so a copy that stays in one
// doesn't stand in for a copy that goes from another. Gives each place that lost
// its copy, with one that still has it. A new place stands for one that went,
// because the rule may have moved, or the heading over it may have a new name.
function placesLost(files, rest) {
  const spot = u => JSON.stringify(u.place.map(md.fold)), by = new Map(), get = k => { if (!by.has(k)) by.set(k, { was: new Map(), now: new Map() }); return by.get(k); };
  const note = (list, when) => { for (const f of list) for (const u of f[when]) { const m = get(u.key)[when]; if (!m.has(spot(u))) m.set(spot(u), { path: f.path, u }); } };
  note(files, 'was'); note([...files, ...rest], 'now');
  const out = [], stood = new Set(rest.flatMap(f => f.now.map(u => u.key + spot(u))));
  for (const [key, { was, now }] of by) {
    if (!now.size) continue;
    const gone = [...was].filter(([s]) => !now.has(s)).map(x => x[1]);
    for (const [s, n] of now) if (!was.has(s) && !stood.has(key + s)) { const i = gone.findIndex(g => g.path === n.path); gone.splice(i < 0 ? 0 : i, 1); }
    for (const g of gone) out.push({ key, ...g, stays: [...now.values()].find(n => n.path === g.path) || [...now.values()][0] });
  }
  return out;
}

// changes: [{ path, before, after }]. others: [{ path, text }], files that load
// too and stay as they are. A rule that is in several files is one rule. Null when
// the changed text held no rules.
function compare(changes, others = []) {
  const titles = md.projectNames(others);
  const files = changes.filter(c => /\.md$/i.test(c.path) && c.before !== null).map(c => ({ path: c.path, was: units(c.before, titles), now: units(c.after, titles) }));
  const old = new Set(files.flatMap(f => f.was.map(u => u.key))), rest = others.filter(o => !changes.some(c => c.path === o.path)).map(o => ({ path: o.path, now: units(o.text, titles) }));
  const left = [...files, ...rest].map(f => ({ path: f.path, keys: new Set(f.now.map(u => u.key)) }));
  const has = (k, own) => left.find(x => x.path === own && x.keys.has(k)) || left.find(x => x.keys.has(k)), body = k => k.slice(k.indexOf('|'));
  // An item that left its list and now stands under another "Never:" line has
  // moved there. Each item that is there now can stand for one old item.
  const names = new Set([...files, ...rest].flatMap(f => f.now.flatMap(u => [u.list, over(u.was)])));
  const lists = (key, skip) => { const m = new Map(); for (const f of files) for (const u of f[key]) if (u.list && !skip(u.key)) { if (!m.has(u.list)) m.set(u.list, { force: force(u.under), words: words(u.under), items: new Map() }); m.get(u.list).items.set(body(u.key), u.key); } return [...m.values()]; };
  const into = lists('now', k => old.has(k)), pairs = [], went = new Map(), held = new Set();
  for (const a of lists('was', k => has(k))) for (const b of into) if (a.force === b.force) { const both = [...a.items.keys()].filter(x => b.items.has(x)); if (both.length) pairs.push({ a, b, both, n: both.length + [...a.words].filter(w => b.words.has(w)).length / 1000 }); }
  for (const p of pairs.sort((x, y) => y.n - x.n)) for (const x of p.both) { const k = p.a.items.get(x), to = p.b.items.get(x); if (!went.has(k) && !held.has(to)) { went.set(k, to); held.add(to); } }
  // When the old line is gone, that line is what gets shown, and its items stay.
  const at = (u, own) => went.has(u.key) && !names.has(u.list) ? has(went.get(u.key), own) : undefined;
  // Only a sentence the trim wrote can be a rule's new wording.
  const wrote = files.flatMap(f => f.now.filter(u => !old.has(u.key)).map(u => ({ ...u, path: f.path, words: words(u.was) })));
  const fresh = wrote.filter(u => !held.has(u.key));
  // An item that only got one more copy is no new wording for a plain sentence.
  const items = new Set(files.flatMap(f => f.was.filter(u => u.list).map(u => body(u.key)))), newer = fresh.filter(x => !x.list || !items.has(body(x.key)));
  const r = { kept: [], changed: [], missing: [], alsoGone: [] };
  const seen = new Map();
  for (const f of files) for (const u of new Map(f.was.map(x => [x.key, x])).values()) {
    const example = u.key.startsWith('example '), twin = example ? u.key.slice(8) : '';
    if (example && f.was.some(x => x.key === twin)) continue;
    const stays = has(u.key, f.path) || example && has(twin, f.path) || at(u, f.path), key = stays && example && has(twin) ? twin : u.key;
    if (u.isLead && stays) continue;
    // A second file's copy adds nothing, unless it is the copy that was cut.
    const first = seen.get(key); if (first) { if (first.in && first.in === first.path && stays && stays.path !== f.path) Object.assign(first, { path: f.path, under: u.under, was: u.was }); continue; }
    if (!u.under && !force(u.was)) {
      // Not marked as a rule, but it may still tell Claude to do something.
      if (u.prose && !stays && !newer.some(x => alike(words(u.was), x.words) >= LEAST)) { seen.set(key, {}); r.alsoGone.push({ path: f.path, was: u.was }); }
      continue;
    }
    const rule = { path: f.path, under: u.under, was: u.was }; seen.set(key, rule);
    if (stays) { rule.in = stays.path; r.kept.push(rule); continue; }
    const to = went.has(u.key) && wrote.find(x => x.key === went.get(u.key)); if (to) { r.changed.push({ ...rule, now: to.was, nowUnder: to.under, in: to.path }); continue; }
    const mine = words(u.was), ban = banned(u.was), best = fresh.filter(x => !ban || [...ban].filter(w => x.words.has(w)).length > 1).map(x => ({ x, n: alike(mine, x.words) })).sort((a, b) => b.n - a.n)[0];
    if (best && best.n >= LEAST) r.changed.push({ ...rule, now: best.x.was, nowUnder: best.x.under, in: best.x.path, weaker: bans(rule) && !bans({ was: best.x.was, under: best.x.under }) || undefined }); else r.missing.push(rule);
  }
  for (const { key, path, u, stays } of placesLost(files, rest)) {
    if (key.startsWith('example ') || u.isLead) continue;
    const [here, there] = namesOf(u, stays.u).map(n => n.replace(/^“|”$/g, '')), full = at => [at.replace(/^no/, 'No'), u.under && u.under.replace(/:$/, '')].filter(Boolean).join(': ');
    if (!u.under && !force(u.was)) { if (u.prose) r.alsoGone.push({ path, was: `${here}: ${u.was}` }); continue; }
    r.changed.push({ path, under: full(here), was: u.was, nowUnder: full(there), now: stays.u.was, in: stays.path });
  }
  // A whole list that goes is as many rules as it has items. Each is shown with its line.
  const gone = new Set(r.missing), lost = k => { const own = files.flatMap(f => f.was.filter(x => x.list === k)); return own.length && own.every(x => !x.isLead && gone.has(seen.get(x.key))); };
  const spare = new Set(files.flatMap(f => f.was.filter(u => u.isLead && gone.has(seen.get(u.key)) && lost(over(u.was))).map(u => seen.get(u.key))));
  r.missing = r.missing.filter(x => !spare.has(x));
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
