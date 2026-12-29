'use strict';
// The Live tab. One switch picks between every session right now, side by side,
// where one project's cost went, and the chats that ran in the cloud.
const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
let view = ['where', 'cloud'].includes(keep.get('view')) ? keep.get('view') : 'now', minutes = [10, 30, 60].includes(+keep.get('minutes')) ? +keep.get('minutes') : 10, days = [1, 7, 30].includes(+keep.get('days')) ? +keep.get('days') : 7;
let project = '', stream = '', oneAt = '', chat = '', cloudAt = '', cloudData = null, nowData = null, liveBusy = false, whereAt = '';
// A session keeps its color while the order changes.
const seats = new Map();
function seatOf(id, ids) {
  if (!seats.has(id)) { for (const k of seats.keys()) if (!ids.includes(k)) seats.delete(k); const taken = new Set(seats.values()), free = [1, 2, 3, 4, 5, 6, 7, 8].find(n => !taken.has('s' + n)); seats.set(id, free ? 's' + free : 'others'); }
  return seats.get(id);
}
const shareOf = (s, d) => { const all = d.sessions.reduce((n, x) => n + x[d.by], 0); return all ? pct(s[d.by], all) : '0%'; };
const colored = (rows, cls = 'track whole') => { const b = make('div', cls); b.setAttribute('aria-hidden', 'true'); for (const [color, n, title] of rows) if (n > 0) { const i = make('i', color); i.style.flex = `${n} 1 0`; i.title = title; b.append(i); } return b; };

function card(s, d, most, top) {
  const color = seatOf(s.id, d.sessions.map(x => x.id)), bars = make('div', 'beats'); bars.setAttribute('aria-hidden', 'true');
  for (const n of s.bars) { const i = make('i', color); i.style.height = n ? `${Math.max(4, 100 * n / most)}%` : '0'; bars.append(i); }
  const wrong = [s.failed ? `${many(s.failed, 'helper agent')} didn’t finish` : '', s.retries ? `${many(s.retries, 'request')} sent again` : ''].filter(Boolean).join(', ');
  const go = button('Focus on this one', () => focusOn(s.id)); go.dataset.id = s.id;
  const e = make('article', top ? 'card top' : 'card', make('div', 'card-head', make('i', color), make('b', '', s.project), make('span', 'state', s.working ? 'Working' : 'Quiet')),
    ...(top ? [make('p', 'most', 'Using the most')] : []),
    make('p', 'doing', s.doing || s.name), make('p', 'amount', make('b', '', big(s.tokens)), ` tokens, ${shareOf(s, d)} of ${d.by}`), bars,
    make('small', '', [s.cost === null ? 'No price known' : money(s.cost), modelName(s.model), s.helpers ? many(s.helpers, 'helper agent') : '', `${big(s.size)} sent at each step`, s.working ? '' : `last step ${when(s.last)}`].filter(Boolean).join(' · ')),
    ...(wrong ? [make('p', 'wrong', `${wrong}.`)] : []), go);
  return e;
}
// One stream on its own, or all of them again.
function focusOn(id) { stream = id; oneAt = ''; $('one').replaceChildren(); if (nowData) drawNow(nowData); $('stream').focus(); drawLive(); }
function drawPicker(d) {
  const opts = [['', 'All combined'], ...d.sessions.map(s => [s.id, `${s.project}: ${s.name}`])], text = JSON.stringify(opts);
  // Left alone while it's the same, so an open list doesn't close.
  if ($('stream').dataset.has !== text) { $('stream').dataset.has = text; $('stream').replaceChildren(...opts.map(([v, t]) => { const o = make('option', '', t.length > 60 ? t.slice(0, 59) + '…' : t); o.value = v; return o; })); }
  $('stream').value = stream;
}
function drawOne(s, d) {
  const most = Math.max(1, ...s.bars), color = seatOf(s.id, d.sessions.map(x => x.id)), bars = make('div', 'beats large'); bars.setAttribute('aria-hidden', 'true');
  for (const n of s.bars) { const i = make('i', color); i.style.height = n ? `${Math.max(4, 100 * n / most)}%` : '0'; bars.append(i); }
  const wrong = [s.failed ? `${many(s.failed, 'helper agent')} didn’t finish` : '', s.retries ? `${many(s.retries, 'request')} sent again` : ''].filter(Boolean).join(', ');
  $('nowHead').replaceChildren(make('h1', '', `${big(s.tokens)} tokens in the last ${d.minutes} minutes`), make('p', 'lead', `${s.project}, ${s.working ? 'working' : `quiet since ${when(s.last)}`}. ${shareOf(s, d)} of the ${d.by} of all your sessions.`), make('p', 'soft asked', `“${s.doing || s.name}”`), bars,
    line('Cost in this time', s.cost === null ? 'Not known' : money(s.cost)), line('Model', modelName(s.model)), line('Sent at each step', `${big(s.size)} tokens`), line('Steps', num(s.steps)), line('Helper agents', num(s.helpers)), ...(wrong ? [make('p', 'wrong', `${wrong}.`)] : []),
    button('See its last run', () => { picked = s.id; limit = 5; showTab('last'); return refresh(true); }));
}
function drawNow(d) {
  nowData = d; if (stream && !d.sessions.some(s => s.id === stream)) stream = '';
  drawPicker(d); const only = d.sessions.find(s => s.id === stream); $('cards').hidden = !!only; $('one').hidden = !only;
  if (only) return drawOne(only, d);
  const all = d.sessions.reduce((n, s) => n + s.tokens, 0), first = d.sessions[0], next = d.sessions[1], most = Math.max(1, ...d.sessions.flatMap(s => s.bars)), at = document.activeElement && document.activeElement.dataset.id;
  // One session is only called out when it's clearly ahead.
  const ahead = first && next && first[d.by] > 0 && first[d.by] >= 1.5 * next[d.by];
  const note = [d.more ? `${many(d.more, 'more session')} not shown.` : '', d.hidden ? `${many(d.hidden, 'session')} hidden by the breakdown switch in Settings.` : ''].filter(Boolean).join(' ');
  $('nowHead').replaceChildren(...(d.sessions.length ? [make('h1', '', `${big(all)} tokens in the last ${d.minutes} minutes`), make('p', 'lead', d.sessions.length === 1 ? 'One session is active.' : ahead ? `“${first.project}” is using the most, with ${shareOf(first, d)} of the ${d.by}.` : `${num(d.sessions.length)} sessions are active, and none is far ahead.`),
    ...(all ? [colored(d.sessions.map(s => [seatOf(s.id, d.sessions.map(x => x.id)), s[d.by], `${s.project}: ${shareOf(s, d)}`]))] : [])]
    : [make('h1', '', 'Nothing is running'), make('p', 'soft', `No session on this computer did anything in the last ${d.minutes} minutes. Start one in Claude Code and it shows up here within a few seconds.`)]), ...(note ? [make('p', 'soft cost', note)] : []));
  $('cards').replaceChildren(...d.sessions.map((s, i) => card(s, d, most, !i && ahead)));
  if (at) { const b = [...$('cards').querySelectorAll('button')].find(x => x.dataset.id === at); if (b) b.focus(); }
}

// The groups always have the same color, so two projects can be compared.
const GROUPS = [
  ['s4', 'Instruction files', 'CLAUDE.md, rules and memory, sent at every step', ['files']],
  ['s7', 'Skills, tools and built-in instructions', 'Everything else that loads at startup', ['skills', 'connectors', 'agents:before', 'hooks', 'own']],
  ['s1', 'Reading Markdown files', 'Specs, notes and other documents', ['docs']],
  ['s2', 'Reading tickets', 'Ticket files and issues', ['tickets']],
  ['s3', 'Code, files and commands', 'Other files, searches and command output', ['code']],
  ['s5', 'Screenshots and browser', 'Pictures and pages Claude looked at', ['browser']],
  ['s6', 'Claude’s own writing', 'Answers, thinking and commands', ['writing']],
  ['s8', 'Apps, web and helper reports', 'What came back from connected apps, web pages and helper agents', ['apps', 'web', 'agents:during']],
  ['others', 'Messages and the rest', 'Your messages, summaries, and use the logs don’t explain', ['messages', 'summary', 'unknown']],
];
const groupsOf = sums => GROUPS.map(([color, name, note, keys]) => ({ color, name, note, n: keys.reduce((a, k) => a + (sums[k] || 0), 0) })).filter(r => r.n > 0).sort((a, b) => b.n - a.n);
const barAndRows = (rows, all) => make('div', '', colored(rows.map(r => [r.color, r.n, `${r.name}: ${pct(r.n, all)}`]), 'track whole tall'), make('div', '', ...rows.map(r => make('div', 'part', make('i', r.color), make('span', '', r.name), make('span', 'n', money(r.n)), make('span', 'share', pct(r.n, all)), make('small', '', r.note)))));
function drawWhere(d, to = 'whereBody', since) {
  const sums = {}, add = (k, r) => { sums[k] = (sums[k] || 0) + r.by.reduce((a, b) => a + b, 0); };
  for (const r of d.before) add(r.key === 'agents' ? 'agents:before' : r.key, r); for (const r of d.during) add(r.key === 'agents' ? 'agents:during' : r.key, r); for (const r of d.unknown) add('unknown', r);
  const rows = groupsOf(sums), all = rows.reduce((a, r) => a + r.n, 0);
  $(to).replaceChildren(...(all ? [make(since ? 'h2' : 'h1', '', `${pct(rows[0].n, all)} went to ${rows[0].name.replace(/^./, c => c.toLowerCase()).replace('claude', 'Claude')}`), make('p', since ? 'soft' : 'lead', since ? `This stream cost about ${money(all)} since it started, at list price.` : `${d.project} cost about ${money(all)} ${d.days === 1 ? 'today' : `in ${d.days} days`}, at list price.`), barAndRows(rows, all),
    ...(d.files.length ? [make('h3', '', 'Files that added the most tokens'), ...sizes(d.files.slice(0, 5).map(f => [f.path, f.tokens, f]), ([, , f]) => `Read ${f.times === 1 ? 'once' : `${num(f.times)} times`}`)] : [])]
    : since ? [make('p', 'soft', 'No breakdown for this stream, because its model has no known price.')] : [make('h1', '', 'Nothing in these days'), make('p', 'soft', 'Pick more days or another project.')]));
}

// Every cloud chat together, or one of them.
const PART_OF = { 'agents-before': 'agents:before', 'agents-during': 'agents:during' };
function drawCloud() {
  const all = cloudData.chats; if (!all.some(c => c.id === chat)) chat = ''; $('cloudPick').hidden = !all.length;
  const nameOf = c => `${c.project}, ${when(c.last)}`;
  $('whichChat').replaceChildren(...[['', 'All combined'], ...all.map(c => [c.id, nameOf(c)])].map(([v, t]) => { const o = make('option', '', t); o.value = v; return o; })); $('whichChat').value = chat;
  if (!all.length) return $('cloudBody').replaceChildren(make('h1', '', 'No cloud chats yet'), make('p', 'soft', cloudData.repo ? cloudData.error ? `The last pull didn’t work: ${cloudData.error}` : 'Add your private repository to a cloud chat. Its numbers show up here after the next reply.' : 'Connect a private repository first. Cloud chats leave their numbers there, and this page brings them here.'), ...(cloudData.repo ? [] : [button('Set it up', () => { showTab('settings'); $('mailRepo').focus(); $('mailbox').scrollIntoView({ block: 'start' }); })]));
  const list = chat ? all.filter(c => c.id === chat) : all, sums = {}, add = (a, k) => list.reduce((n, c) => n + (c[k] || 0), a); for (const c of list) for (const k in c.parts) { const to = PART_OF[k] || k; sums[to] = (sums[to] || 0) + c.parts[k]; }
  const rows = groupsOf(sums), whole = rows.reduce((n, r) => n + r.n, 0), odd = list.filter(c => c.cost === null).length;
  $('cloudBody').replaceChildren(make('h1', '', `${big(add(0, 'tokens'))} tokens in ${chat ? 'this chat' : many(list.length, 'cloud chat')}`), make('p', 'lead', `About ${money(whole)} at list price${odd ? `, without the parts whose model has no known price` : ''}.`), ...(cloudData.error ? [make('p', 'wrong', `The last pull didn’t work, so newer chats may be missing: ${cloudData.error}`)] : []),
    ...(whole ? [barAndRows(rows, whole)] : []),
    ...(chat ? [line('Started', when(list[0].began)), line('Last reply', when(list[0].last)), line('Messages from you', num(list[0].runs)), line('Steps', num(list[0].steps)), line('Helper agents', num(list[0].helpers))]
      : [make('h3', '', 'Chats, newest first'), folded(all, 8, c => { const go = button('Focus on this one', () => { chat = c.id; drawCloud(); $('whichChat').focus(); }); return make('div', 'line pickable', make('div', '', make('div', '', c.project), make('small', '', `${when(c.last)}. ${big(c.tokens)} tokens, ${c.cost === null ? 'no price known' : money(c.cost)}`)), go); })]));
}

async function drawLive() {
  if (tab !== 'live' || !data || (!data.session && view !== 'cloud') || liveBusy) return; liveBusy = true;
  const asked = `${view} ${minutes} ${days} ${stream} ${project}`;
  try {
    if (view === 'cloud') { const c = await ask('/cloud'), text = JSON.stringify(c) + Math.floor(Date.now() / 6e4); if (view === 'cloud' && text !== cloudAt) { cloudAt = text; cloudData = c; drawCloud(); } }
    else if (view === 'now') {
      const d = await ask(`/live?minutes=${minutes}&session=${encodeURIComponent(stream)}`); if (asked === `${view} ${minutes} ${days} ${stream} ${project}`) drawNow(d);
      const s = d.sessions.find(x => x.id === stream), stamp = s && `${s.id} ${s.last}`;
      if (s && stamp !== oneAt) { const w = await ask(`/time?only=1&session=${encodeURIComponent(s.id)}&from=${iso(new Date(s.began))}&to=${iso(new Date())}`); if (stream === s.id) { oneAt = stamp; drawWhere(w, 'one', true); } }
    }
    else {
      const l = data.projects; if (!l.some(p => p.id === project)) { const here = l.find(p => p.name === data.session.project) || l[0]; project = here ? here.id : ''; }
      $('whichProject').replaceChildren(...l.map(p => { const o = make('option', '', p.name); o.value = p.id; return o; })); $('whichProject').value = project;
      const p = l.find(x => x.id === project), stamp = p && `${project} ${p.last} ${days} ${iso(new Date())}`;
      if (p && stamp !== whereAt) { const to = new Date(), from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - days + 1), d = await ask(`/time?session=${encodeURIComponent(p.session)}&from=${iso(from)}&to=${iso(to)}`); if (view === 'where' && project === p.id) { whereAt = stamp; drawWhere(d); } }
    }
  } catch (e) { problem(e.message); }
  liveBusy = false; if (asked.split(' ').slice(0, 4).join(' ') !== `${view} ${minutes} ${days} ${stream}`) drawLive();
}
function drawView() {
  for (const v of ['now', 'where', 'cloud']) { $('v-' + v).hidden = v !== view; $('view-' + v).checked = v === view; }
  $('minutes').value = minutes; $('days1').value = days; cloudAt = ''; drawLive();
}
for (const v of ['now', 'where', 'cloud']) $('view-' + v).addEventListener('change', () => { view = v; keep.set('view', v); drawView(); });
$('stream').addEventListener('change', e => focusOn(e.target.value));
$('whichChat').addEventListener('change', e => { chat = e.target.value; drawCloud(); });
$('minutes').addEventListener('change', e => { minutes = +e.target.value; keep.set('minutes', minutes); drawLive(); });
$('days1').addEventListener('change', e => { days = +e.target.value; keep.set('days', days); drawLive(); });
$('whichProject').addEventListener('change', e => { project = e.target.value; drawLive(); });
