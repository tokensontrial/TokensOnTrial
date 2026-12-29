'use strict';
// Splits one long ticket file into current, backlog and finished files, with an
// index. Ticket text is moved in whole pieces and never rewritten.
const path = require('path');
const md = require('./markdown');
const PLACES = ['current', 'backlog', 'finished'];
const ID = /^\W*((?:[A-Za-z][A-Za-z0-9]*-|#|(?:ticket|issue|task|story|bug)\s+#?)\d+(?:\.\d+)*)\b/i;
const fail = m => { throw new Error(m); };

const heads = text => {
  const lines = md.splitLines(text), kinds = md.annotate(lines), out = [];
  lines.forEach((l, i) => { const m = kinds[i] === 'text' && /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l.replace(/^\uFEFF/, '')); if (m) out.push({ level: m[1].length, title: m[2], line: i }); });
  return { lines, out };
};

function markOf(text, title) {
  const status = /^\W*(?:status|state)\W*:\W*(.+)$/im.exec(text), word = ((status && status[1]) || '').toLowerCase() + ' ' + (/[[(](done|finished|closed|shipped|in progress|wip|started|backlog|todo|to do)[\])]/i.exec(title) || ['', ''])[1].toLowerCase() + (/✅/.test(title) ? ' done' : '');
  const boxes = text.match(/^\s*[-*+]\s+\[[ xX]\]/gm) || [], ticked = boxes.filter(b => /x\]$/i.test(b)).length;
  const say = (state, why) => ({ state, why, boxes: boxes.length, ticked });
  if (/\b(not started|not done|to ?do|backlog|planned|later|future)\b/.test(word)) return say('backlog', 'marked as not started');
  if (/\b(in progress|wip|doing|started|in review|current)\b/.test(word)) return say('current', 'marked as in progress');
  if (/^\W*(done|finished|closed|complete|completed|shipped|merged)\b/.test(word.trim())) return say('finished', 'marked as done');
  if (word.trim()) return say('unclear', 'its status isn’t one of the usual words');
  if (boxes.length && ticked === boxes.length) return say('finished', 'every box is ticked');
  if (ticked) return say('unclear', `${ticked} of ${boxes.length} boxes are ticked`);
  return say('backlog', boxes.length ? 'no box is ticked' : 'it has no status or boxes');
}

// Pieces in order. A piece without an id is text that belongs to no ticket.
function read(text, level) {
  const { lines, out } = heads(text), byLevel = {};
  for (const h of out) if (ID.test(h.title)) byLevel[h.level] = (byLevel[h.level] || 0) + 1;
  const best = level || +Object.keys(byLevel).sort((a, b) => byLevel[b] - byLevel[a])[0];
  if (!best) fail('No ticket headings found. A ticket needs a heading that starts with its number, such as “## APP-12 Fix the button”.');
  const cuts = out.filter(h => h.level <= best), pieces = [], ids = new Map();
  if (!cuts.length || cuts[0].line) pieces.push({ id: null, title: '', level: 0, text: lines.slice(0, cuts.length ? cuts[0].line : lines.length).join('') });
  cuts.forEach((h, i) => {
    const body = lines.slice(h.line, i + 1 < cuts.length ? cuts[i + 1].line : lines.length).join(''), m = h.level === best && ID.exec(h.title);
    if (!m) return pieces.push({ id: null, title: h.title, level: h.level, text: body });
    const base = m[1].replace(/\s+/g, ' '), n = (ids.get(base.toLowerCase()) || 0) + 1;
    ids.set(base.toLowerCase(), n);
    pieces.push({ id: n > 1 ? `${base} (${n})` : base, title: h.title, level: h.level, line: h.line + 1, text: body, ...markOf(body, h.title) });
  });
  return pieces;
}

const cell = s => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const indexText = (rows, eol) => ['# Ticket index', '', 'One line per ticket. Read only the ticket you need from the file named here.', '', '| Ticket | File | Note |', '|---|---|---|', ...rows.map(r => `| ${cell(r.title)} | ${r.place}.md | ${cell(r.note || '')} |`), ''].join(eol);

// states: { id: place }. Text before the first ticket is shared rules, so it
// opens current.md. Loose text beside the tickets stays with the next one.
function split(text, states, unclear = [], level) {
  const pieces = read(text, level), tickets = pieces.filter(p => p.id), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const known = new Set(tickets.map(t => t.id)), odd = Object.keys(states).concat(unclear).filter(i => !known.has(i));
  if (odd.length) fail('These tickets aren’t in the file: ' + odd.join(', '));
  const missing = tickets.filter(t => !(t.id in states)).map(t => t.id);
  if (missing.length) fail('No place was given for: ' + missing.join(', '));
  const wrong = Object.values(states).filter(s => !PLACES.includes(s));
  if (wrong.length) fail('A ticket can only go in current, backlog or finished, not ' + wrong[0] + '.');
  const files = { current: [], backlog: [], finished: [] }, first = pieces.findIndex(p => p.id), top = pieces[first].level;
  // A heading above a group of tickets goes to every file that gets one of them.
  let open = [];
  pieces.forEach((p, i) => {
    if (p.id) { const to = states[p.id]; for (const g of open) if (!g.in.has(to)) { files[to].push(g.text); g.in.add(to); } return files[to].push(p.text); }
    if (i < first && !(p.level < top && i === first - 1)) return files.current.push(p.text);
    if (p.level < top) { open = open.filter(g => g.level < p.level).concat({ level: p.level, text: p.text, in: new Set() }); if (pieces[i + 1] && (pieces[i + 1].id || pieces[i + 1].level > p.level)) return; }
    const next = pieces.slice(i).find(x => x.id) || tickets[tickets.length - 1];
    files[states[next.id]].push(p.text);
    if (open.length && open[open.length - 1].text === p.text) open[open.length - 1].in.add(states[next.id]);
  });
  const out = { index: indexText(tickets.map(t => ({ title: t.title, place: states[t.id], note: unclear.includes(t.id) ? 'state unclear' : '' })), eol) };
  for (const p of PLACES) out[p] = files[p].map((t, i) => i < files[p].length - 1 && !t.endsWith('\n') ? t + eol : t).join('') || `# ${p[0].toUpperCase() + p.slice(1)} tickets${eol}`;
  const bad = compare(text, out, level);
  if (bad.length) fail('The split didn’t keep every ticket as it was, so nothing was changed: ' + bad.slice(0, 5).join('; '));
  return out;
}

// Every ticket of the old text must be in exactly one new file, word for word.
function compare(text, out, level) {
  const bad = [], count = new Map(), trim = s => s.replace(/\s+$/, '');
  for (const p of PLACES) { let had = []; try { had = read(out[p], level); } catch { /* a file with no tickets */ } for (const t of had.filter(x => x.id)) { const k = trim(t.text); count.set(k, (count.get(k) || 0) + 1); } }
  for (const t of read(text, level).filter(x => x.id)) { const k = trim(t.text), n = count.get(k) || 0; if (!n) bad.push(`${t.id} is missing or changed`); else count.set(k, n - 1); }
  if ([...count.values()].some(n => n > 0)) bad.push('a ticket appears more than once');
  const loose = read(text, level).filter(x => !x.id && x.text.trim());
  for (const l of loose) if (!PLACES.some(p => out[p].includes(trim(l.text)))) bad.push('some text between tickets is missing');
  return bad;
}

const readAll = (dir, readFile) => {
  const files = {};
  for (const p of PLACES) { files[p] = readFile(path.join(dir, p + '.md')); if (files[p] === null) fail(`${p}.md isn’t in ${dir}.`); }
  return files;
};
const ticketsIn = t => { try { return read(t).filter(p => p.id); } catch { return []; } };

// Compares the index with the files. Returns the rows it should hold too.
function check(dir, readFile) {
  const files = readAll(dir, readFile), index = readFile(path.join(dir, 'index.md')) || '', bad = [], rows = [], seen = new Map();
  const listed = new Map(index.split(/\r?\n/).map(l => /^\|\s*(.+?)\s*\|\s*(current|backlog|finished)\.md\s*\|\s*(.*?)\s*\|$/.exec(l)).filter(Boolean).map(m => [m[1], { place: m[2], note: m[3] }]));
  for (const p of PLACES) for (const t of ticketsIn(files[p])) {
    const key = cell(t.title), was = listed.get(key);
    if (seen.has(key)) bad.push(`${t.id} is in both ${seen.get(key)}.md and ${p}.md`);
    seen.set(key, p);
    if (!was) bad.push(`${t.id} isn’t in the index`); else if (was.place !== p) bad.push(`the index says ${t.id} is in ${was.place}.md, but it’s in ${p}.md`);
    rows.push({ title: t.title, place: p, note: was ? was.note : '' });
  }
  for (const k of listed.keys()) if (!seen.has(k)) bad.push(`the index lists “${k}”, but no file holds it`);
  const order = [...listed.keys()];
  rows.sort((a, b) => (order.indexOf(cell(a.title)) + 1 || 1e9) - (order.indexOf(cell(b.title)) + 1 || 1e9));
  return { bad, rows, files, index, counts: Object.fromEntries(PLACES.map(p => [p, rows.filter(r => r.place === p).length])) };
}

const same = (t, id) => t.id.toLowerCase() === id.toLowerCase();
function find(dir, id, readFile) {
  const files = readAll(dir, readFile), hits = PLACES.flatMap(p => ticketsIn(files[p]).filter(t => same(t, id)).map(t => ({ ...t, place: p })));
  if (!hits.length) fail(`No ticket ${id} in ${dir}.`);
  return hits;
}

// Moves one ticket and rebuilds the index. to can be null to only rebuild it.
function move(dir, id, to, readFile) {
  const now = check(dir, readFile), files = { ...now.files };
  if (to) {
    if (!PLACES.includes(to)) fail('Move a ticket to current, backlog or finished.');
    const hits = find(dir, id, readFile);
    if (hits.length > 1) fail(`${id} is in more than one place. Run “tickets check” first.`);
    const t = hits[0], eol = t.text.includes('\r\n') ? '\r\n' : '\n';
    if (t.place === to) fail(`${id} is already in ${to}.md.`);
    files[t.place] = files[t.place].replace(t.text, () => '');
    files[to] = files[to].replace(/\s*$/, '') + eol + eol + t.text.replace(/\s*$/, '') + eol;
    for (const r of now.rows) if (r.title === t.title) { r.place = to; r.note = ''; }
  }
  const eol = now.index.includes('\r\n') ? '\r\n' : '\n';
  return [...PLACES.map(p => ({ path: path.join(dir, p + '.md'), before: now.files[p], after: files[p] })), { path: path.join(dir, 'index.md'), before: readFile(path.join(dir, 'index.md')), after: indexText(now.rows, eol) }].filter(c => c.before !== c.after);
}

module.exports = { read, split, compare, check, find, move, PLACES };
