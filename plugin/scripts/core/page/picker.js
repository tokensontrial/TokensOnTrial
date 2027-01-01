'use strict';
// The list of sessions: a button that opens a box with a search field and every
// session there is, under the project it was in. It's asked for when it opens.
let found = [], all = [], at = -1, askedFor = '';
const MOST_ROWS = 200, picker = $('picker'), find = $('find');
const isPicking = () => !picker.hidden;
// The name of a session where space is short.
const cut = (t, n) => t.length > n ? [...t].slice(0, n - 1).join('') + '…' : t;
// Words in any order, in the name, the project or the date.
const matches = (x, words) => { const t = `${x.name} ${x.project} ${x.from || ''} ${x.note}`.toLowerCase(); return words.every(w => t.includes(w)); };
// Where a session is listed: its project, and the Claude project that started it.
const headOf = x => `${x.project}${x.byProject ? x.from ? `, started by the Claude project ${x.from}` : ', started by a Claude project' : ''}`;

function onlineRows(o) {
  return [{ id: '', name: 'Chat and tasks together', note: '' }, { id: 'chat', name: 'Project chat', note: '' }, ...o.list.map(t => ({ id: t.id, name: t.name, note: 'Task' }))].map(x => ({ ...x, project: o.name, head: '' }));
}
function drawFound() {
  const words = find.value.toLowerCase().split(/\s+/).filter(Boolean), list = all.filter(x => !words.length || x.id && matches(x, words)), heads = new Map();
  for (const x of list) heads.set(x.head, [...heads.get(x.head) || [], x]);
  // Newest first inside each project, and the project that was used last on top.
  const rows = [...heads.values()].flat(); found = rows.slice(0, MOST_ROWS); const out = []; let box = null, head = null;
  found.forEach((x, i) => {
    if (x.head !== head) { head = x.head; box = make('div', 'found-group'); if (head) { const h = make('div', 'found-head', make('b', '', head), make('span', '', many(heads.get(head).length, 'session'))); h.id = `found-head-${i}`; box.setAttribute('role', 'group'); box.setAttribute('aria-labelledby', h.id); box.append(h); } out.push(box); }
    const row = make('div', 'found-row', make('span', 'found-name', x.name), make('span', 'found-note', x.note)); row.id = `found-${i}`; row.title = x.name; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(x.id === picked)); row.addEventListener('click', () => take(x)); box.append(row);
  });
  $('found').replaceChildren(...out);
  $('foundNote').textContent = !rows.length ? 'No session fits that.' : rows.length > found.length ? `${num(rows.length - found.length)} more. Type a few letters to find them.` : words.length ? many(rows.length, 'session') : '';
  mark(words.length ? 0 : found.findIndex(x => x.id === picked));
}
// The row that Enter takes. The field keeps the focus, so typing goes on.
function mark(i) {
  const was = $('found').querySelector('.at'); if (was) was.classList.remove('at');
  at = found.length ? Math.max(0, Math.min(i, found.length - 1)) : -1; const row = at < 0 ? null : $(`found-${at}`);
  if (row) { row.classList.add('at'); row.scrollIntoView({ block: 'nearest' }); find.setAttribute('aria-activedescendant', row.id); } else find.removeAttribute('aria-activedescendant');
}
// The popup hangs from the right edge of its button, and moves right when it would start left of the page's text.
function fitPicker() {
  picker.style.right = '';
  const off = picker.getBoundingClientRect().left - $('place').closest('.tools').getBoundingClientRect().left;
  if (off < 0) picker.style.right = `${off}px`;
}
addEventListener('resize', () => { if (isPicking()) fitPicker(); });

async function openPicker() {
  const o = onlineNow(), mine = askedFor = place + Date.now();
  picker.hidden = false; $('pick').setAttribute('aria-expanded', 'true'); fitPicker(); find.value = ''; find.placeholder = o ? 'Search the tasks' : `Search ${many(data.count, 'session')}`; find.focus();
  if (o) { all = onlineRows(o); return drawFound(); }
  $('found').replaceChildren(); $('foundNote').textContent = 'Loading the list…'; all = found = []; at = -1;
  let l; try { l = await ask('/sessions?project=' + encodeURIComponent(place)); } catch (e) { if (askedFor === mine) closePicker(); return problem(e.message); }
  if (askedFor !== mine || !isPicking()) return;
  all = [{ id: '', name: 'All sessions', project: '', head: '', note: '' }, ...l.map(x => ({ ...x, head: headOf(x), note: `${dateOf(x.last) === dateOf(Date.now()) ? 'Today' : dateOf(x.last)}, ${clockOf(x.last)}` }))]; drawFound();
}
function closePicker(back) { if (!isPicking()) return; picker.hidden = true; askedFor = ''; $('pick').setAttribute('aria-expanded', 'false'); if (back) $('pick').focus(); }
function take(x) { closePicker(true); choose(place, x.id); }

$('pick').addEventListener('click', () => isPicking() ? closePicker(true) : openPicker());
find.addEventListener('input', () => { if (all.length) drawFound(); });
find.addEventListener('keydown', e => {
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
  if (step) { e.preventDefault(); mark(at + step); } else if (e.key === 'Enter') { e.preventDefault(); if (found[at]) take(found[at]); } else if (e.key === 'Escape') { e.preventDefault(); closePicker(true); }
});
picker.addEventListener('focusout', e => { if (e.relatedTarget && !picker.contains(e.relatedTarget) && e.relatedTarget !== $('pick')) closePicker(); });
document.addEventListener('pointerdown', e => { if (isPicking() && !picker.contains(e.target) && !$('pick').contains(e.target)) closePicker(); });
