'use strict';
// How runs and days are drawn. The page on this computer and the copy on the
// person's own site both use it, so they always look the same.
const $ = id => document.getElementById(id);
const PARTS = [
  ['startup', 'Startup', r => `Instructions, skills and tools, sent again at ${steps(r.steps)}`],
  ['reread', 'Re-reading the conversation', () => 'What was already said and done, sent again'],
  ['newInput', 'New', () => 'Your message, plus files and results Claude had not seen yet'],
  ['output', 'Claude’s writing', () => 'Answers, thinking and commands'],
  ['helpers', 'Helper agents', r => `${r.helperCount} started by Claude to do part of the work`],
];
// The smaller pieces of each part. Their sizes are estimates from the length of the texts.
const HELD = { code: 'Files, code and command results', apps: 'Results from connected apps', web: 'Web pages', browser: 'Pictures and browser pages', agents: 'Reports from helper agents', messages: 'Your messages, and notes with them', summary: 'Summary of the shortened conversation', attached: 'Files attached to messages', loaded: 'Skills, connectors and rules loaded later', hooks: 'Text added by hooks', other: 'Everything else' };
const PIECES = {
  startup: { files: 'CLAUDE.md, rules and memory', skills: 'Skill descriptions', connectors: 'Connectors', agents: 'List of helper agents', hooks: 'Text added by hooks', own: 'Claude Code’s own instructions and tools', other: 'Everything else' },
  reread: { ...HELD, writing: 'What Claude wrote earlier' }, newInput: HELD,
  output: { words: 'Words to you', tools: 'Commands and file changes', thinking: 'Thinking, and what the log doesn’t show', other: 'Everything else' },
};
const PIECES_NOTE = 'The small rows are estimates, from the length of each text in the log. They add up to the part above them.';
const steps = n => n === 1 ? 'the one step' : `each of ${n.toLocaleString()} steps`;
const LEAD = { startup: 'startup content', reread: 'Claude re-reading the conversation', newInput: 'new material', output: 'Claude’s own writing', helpers: 'helper agents' };
const make = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const about = k => make('p', 'soft about', ABOUT[k]);
for (const e of document.querySelectorAll('[data-about]')) { e.className = 'soft about'; e.textContent = ABOUT[e.dataset.about]; }
const num = n => Math.round(n).toLocaleString();
const pct = (n, all) => { const p = 100 * n / all; return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'; };
// The time zone picked in Settings. Undefined means this computer's own.
let ZONE;
const inZone = (t, o) => new Date(t).toLocaleString([], { timeZone: ZONE, ...o });
const clockOf = t => inZone(t, { hour: 'numeric', minute: '2-digit' });
const dateOf = t => inZone(t, { month: 'short', day: 'numeric', year: 'numeric' });
const fullTime = t => `${dateOf(t)} at ${inZone(t, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`;
const when = t => {
  const m = Math.round((Date.now() - t) / 6e4);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  return dateOf(t) === dateOf(Date.now()) ? `today at ${clockOf(t)}` : `${inZone(t, { month: 'short', day: 'numeric' })} at ${clockOf(t)}`;
};
// How long ago, and the time and the date: 14 min ago, 13:26 2027/01/01. Both count whole minutes
// of the clock, so they always agree.
const stampOf = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return `${p.hour}:${p.minute} ${p.year}/${p.month}/${p.day}`; };
const whenClock = t => { const m = Math.floor(Date.now() / 6e4) - Math.floor(t / 6e4), h = Math.floor(m / 60), d = Math.floor(h / 24); return `${m < 1 ? 'just now' : h < 1 ? `${m} min ago` : d < 1 ? `${h} hr ago` : `${d} day${d > 1 ? 's' : ''} ago`}, ${stampOf(t)}`; };
const used = r => PARTS.filter(([k]) => r[k] > 0);
// Words the page chose itself, for a message that had none, aren't put in quotes.
const OURS = /^(?:A picture|A file|\d+ (?:pictures|files)|Started by the Claude app|You stopped Claude|A background task reported back|A note from another chat: [\s\S]*)$/;
const quoted = t => OURS.test(t) ? t : `“${t}”`;
const titleOf = r => r.text ? quoted(r.text) : 'A message without text';

// Biggest first. Pieces under 1% of their part, and any after the fifth, are one row.
function piecesOf(r, k) {
  const l = Object.entries(r.more && r.more[k] || {}).sort((a, b) => b[1] - a[1]), all = l.reduce((n, x) => n + x[1], 0), keep = l.filter(([c, n], i) => c !== 'other' && i < 5 && n >= all / 100), rest = all - keep.reduce((n, x) => n + x[1], 0);
  return !all ? [] : [...keep, ...(rest ? [['other', rest]] : [])];
}
function pieces(r, k, share) {
  const l = piecesOf(r, k);
  return !l.length ? [] : [make('div', 'pieces', ...l.map(([c, n]) => make('div', '', make('i', `in-${c}`), make('span', '', PIECES[k][c]), make('span', '', `about ${num(n)}`), make('span', 'share', share(n)))))];
}
// One part of a bar: outlined in the part's color, and filled with its pieces. A part without
// room for that is only its color.
function block(r, k, room, l = piecesOf(r, k)) {
  if (!room || !l.length) return make('i', k);
  return make('i', `${k} split`, make('b', '', ...l.map(([c, n]) => { const e = make('i', `in-${c}`); e.style.flex = `${n} 1 0`; e.title = `${PIECES[k][c]}: about ${num(n)}`; return e; })));
}
// For the bars of a run: each step has its own rows, in the order of their size in the whole run,
// so a color stands at the same height from bar to bar.
function inOrder(list) {
  const run = {}; for (const s of list) for (const k in s.more || {}) for (const c in s.more[k]) { const m = run[k] = run[k] || {}; m[c] = (m[c] || 0) + s.more[k][c]; }
  return (s, k) => piecesOf(s, k).sort(([a], [b]) => (b === 'other') - (a === 'other') || run[k][a] - run[k][b]);
}
const roomy = (r, k) => r[k] > r.total / 25;
function bar(r, thin) {
  const b = make('div', thin ? 'bar thin' : 'bar'); b.setAttribute('aria-hidden', 'true');
  for (const [k, name] of used(r)) { const i = block(r, k, !thin && roomy(r, k)); i.style.flex = `${r[k]} 1 0`; i.title = `${name}: ${num(r[k])}, ${pct(r[k], r.total)}`; b.append(i); }
  return b;
}
const bars = r => [bar(r), ...(used(r).some(([k]) => roomy(r, k) && piecesOf(r, k).length) ? [make('small', '', 'The colors inside each outline are estimates.')] : [])];
function parts(r, thin) {
  const box = make('div');
  for (const [k, name, about] of used(r)) box.append(make('div', 'part', make('i', !thin && roomy(r, k) && piecesOf(r, k).length ? `${k} split` : k), make('span', '', name), make('span', 'n', num(r[k])), make('span', 'share', pct(r[k], r.total)), make('small', '', about(r)), ...pieces(r, k, n => pct(n, r.total))));
  if (r.more) box.append(make('p', 'soft cost', PIECES_NOTE));
  return box;
}
function headline(r, title, note) {
  const [k] = used(r).sort((a, b) => r[b[0]] - r[a[0]])[0];
  return [make('h1', '', title), make('p', 'soft asked', note), make('p', 'lead', `${pct(r[k], r.total)} of the tokens went to ${LEAD[k]}.`), ...bars(r), parts(r), about('last')];
}
function drawRuns(old, limit, title, idOf, open) {
  $('earlier').hidden = !old.length; $('more').hidden = old.length <= limit;
  $('runs').replaceChildren(...old.slice(0, limit).map(x => {
    const name = title(x), ago = when(x.end), box = make('details', 'run', make('summary', '', make('b', '', name), make('span', 'n', num(x.total)), ...(name === ago ? [] : [make('small', '', ago)]), bar(x, true)), make('div', '', parts(x, true))), id = idOf(x);
    box.open = open.has(id); box.addEventListener('toggle', () => box.open ? open.add(id) : open.delete(id));
    return box;
  }));
}
function drawDays(days) {
  $('dayNote').hidden = !(days || []).some(x => !x.sessions && x.total);
  $('dayNote').textContent = 'A session counts on the day it started. A day with 0 sessions had more work in one that started earlier.';
  $('daily').hidden = !(days && days.length);
  $('days').replaceChildren(...(days || []).map(x => make('tr', '', ...[new Date(x.day + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }), num(x.sessions), num(x.startup), num(x.reread), num(x.total)].map(t => make('td', '', t)))));
}
// A list with a bar behind each size, biggest first.
function sizes(rows, note = () => '', say = num) {
  const most = Math.max(...rows.map(r => r[1])) || 1;
  return rows.map(r => { const i = make('i'), extra = note(r); i.style.width = `${Math.max(0.5, 100 * r[1] / most)}%`; return make('div', 'size-row', make('span', '', r[0], ...(extra ? [make('small', '', extra)] : [])), make('div', 'track', i), make('span', 'n', say(r[1]))); });
}
