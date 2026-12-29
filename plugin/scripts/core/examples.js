'use strict';
// Counts the examples of a rule in an instruction file, and how many of them a
// shorter draft still quotes, so that check doesn't rest on Claude's counting.
const md = require('./markdown');

const LEAST = 3;
// "right", not "wrong". The words between the two halves say they're a pair.
const VERSUS = /^[\s,;:.()|–—-]*(?:(?:and|but|or)\s+)?(?:not|never|instead of|rather than|over|versus|vs\.?|bad|wrong|avoid|don['’]t(?:\s+\w+)?|do not(?:\s+\w+)?|good|right|better|do|yes|no|✗|✘|❌|✓|✔|✅|→|->|=>)[\s:,*_]*$/i;
const NEXT = /(?:for (?:example|instance)|e\.g\.|such as|like|good|bad|right|wrong|better|do|don['’]t|yes|no|write|say|use|prefer|not|instead of|and|or|✓|✔|✅|✗|✘|❌)[\s:,.*_]*$/i;
const QUOTED = /"([^"\n]+)"|“([^”\n]+)”|`([^`\n]+)`|(?<![\p{L}\p{N}])['‘]([^'’\n]+)['’](?![\p{L}\p{N}])/gu;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
const COLUMNS = /\s{2,}(?:(?:not|never|instead of|rather than|becomes|stays|→|->|=>|✗|❌)\s+|(?:\/\/|#)\s*(?:not|never|instead of|bad|wrong)\b:?\s*)/i;
const count = s => (s.match(/[\p{L}\p{N}]+/gu) || []).length;
const tidy = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim().toLowerCase();
const bare = s => { const t = tidy(s).replace(/^[`"*_]+|[`"*_]+$/g, '').trim(); return t.replace(/(?<=[\p{L}\p{N})])[.,;:!?]+$/u, '') || t; };
const quotes = s => [...s.matchAll(QUOTED)].map(m => ({ text: m[1] || m[2] || m[3] || m[4], at: m.index, end: m.index + m[0].length }));
const cells = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim());
const isRule = l => /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(l);

// Examples in running text or in one list item: pairs, and single quotes that
// follow "for example". One that comes after words of its own may hold a rule
// of its own, so it isn't counted.
function inText(text) {
  const q = quotes(text), out = []; let from = 0;
  for (let i = 0; i < q.length; i++) {
    const lead = text.slice(from, q[i].at), last = lead.trim().split(/(?<=[.!?:;])\s+/).pop(), starts = !lead.replace(BULLET, '').trim() || count(last) <= 3 && NEXT.test(last.trim());
    const pair = q[i + 1] && VERSUS.test(text.slice(q[i].end, q[i + 1].at)), marked = /(?:for (?:example|instance)|e\.g\.)[\s:,]*$/i.test(last);
    if (pair) { if (starts || !out.length && !/^\s*(?:[-*+]|\d+[.)])\s/.test(text) && count(last) > 3) out.push([q[i].text, q[i + 1].text]); from = q[++i].end; continue; }
    // A lone quote is one only when nothing but the end of its sentence follows.
    if (marked && /^[.!?]?\s*(?:$|\p{Lu}|e\.g\.|for )/u.test(text.slice(q[i].end))) out.push([q[i].text]);
    from = q[i].end;
  }
  return out;
}

function inTable(lines) {
  const rows = lines.filter(l => !isRule(l)).map(cells), at = lines.findIndex(isRule), body = at > 0 ? rows.slice(at) : rows;
  if (!body.length || body.some(r => r.length !== 2)) return [];
  // Two columns are only examples when the top says one of them is the wrong way.
  if (at > 0 && !rows[at - 1].some(c => /^\W*(?:not|never|avoid|bad|wrong|instead(?: of)?|don['’]t(?: \w+)?|do not(?: \w+)?|no|before)\W*$/i.test(c))) return [];
  if (at <= 0) return [];
  const long = body.map(r => count(r[0])).sort((a, b) => a - b), usual = long[Math.floor(long.length / 2)];
  return body.filter(r => count(r[0]) < Math.max(6, usual * 3));
}

function sets(text) {
  const lines = md.splitLines(text), starts = []; let n = 0; for (const l of lines) { starts.push(n); n += l.length; } starts.push(n);
  return md.passages(text).map(p => {
    const [a, b = a] = p.lines.split('-').map(Number), own = lines.slice(a - 1, b); let found;
    if (p.kind === 'table') found = inTable(own.filter(l => l.trim()));
    else if (p.kind === 'code') found = own.map(l => l.trim().split(COLUMNS)).filter(x => x.length === 2 && x[0] && x[1]);
    else if (p.kind === 'list') { const items = []; for (const l of own) if (BULLET.test(l) || !items.length) items.push(l); else items[items.length - 1] += l; found = items.flatMap(inText); }
    else found = inText(own.join('').replace(/^\s*(?:>\s?)+/gm, '').replace(/\s+/g, ' ').trim());
    return { lines: p.lines, heading: p.heading, start: starts[a - 1], end: starts[b], examples: found };
  }).filter(s => s.examples.length >= LEAST);
}

// Everything a text quotes: quotes, code, table cells and the halves of a line of code.
function shown(text) {
  const out = new Set(quotes(text).map(q => bare(q.text)));
  for (const l of md.splitLines(text)) { const t = l.trim(); if (/^\|/.test(t)) cells(t).forEach(c => out.add(bare(c))); const c = t.split(COLUMNS); if (c.length === 2) c.forEach(x => out.add(bare(x))); }
  return out;
}
// A few words, or a name no sentence would hold by chance, count without quotes.
const telling = s => count(s) >= 3 || /\d|_|\p{Ll}\p{Lu}|[^\s]\(/u.test(s);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function stillIn(half, text, all) {
  const h = bare(half); if (!h) return false;
  // `{ why: 'full' }` cut down to `full` still tells the reader the same thing.
  const inner = quotes(half).map(q => bare(q.text)); if (inner.length && inner.every(q => all.has(q))) return true;
  return all.has(h) || telling(half) && new RegExp(`(?<![\\p{L}\\p{N}_])${escape(h)}(?![\\p{L}\\p{N}_])`, 'u').test(tidy(text));
}

// The examples a text still quotes. One counts if either half is there.
function quoted(examples, text) { const all = shown(text); return examples.map(e => e.filter(h => stillIn(h, text, all))).filter(e => e.length); }

// changes: what edits.planEdits returns. One entry for each set that an edit touches.
function left(changes) {
  const out = [];
  for (const c of changes) if (c.before !== null && c.cuts && /\.md$/i.test(c.path)) for (const s of sets(c.before)) {
    const cuts = c.cuts.filter(x => x.at < s.end && x.end > s.start); if (!cuts.length) continue;
    let now = '', i = s.start; for (const x of cuts) { now += c.before.slice(i, Math.max(i, x.at)) + x.now; i = Math.max(i, x.end); } now += c.before.slice(i, Math.max(i, s.end));
    // A set that was moved into another edit of the same file is still there.
    now += c.cuts.filter(x => !cuts.includes(x)).map(x => '\n\n' + x.now).join('');
    const still = quoted(s.examples, now);
    out.push({ path: c.path, lines: s.lines, heading: s.heading || undefined, examples: s.examples.length, stillQuoted: still.length, quotes: still.map(e => e.join(' / ')), cutMore: still.length * 2 > s.examples.length || undefined });
  }
  return out;
}

module.exports = { sets, left, quoted, LEAST };
