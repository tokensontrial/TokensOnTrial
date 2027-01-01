'use strict';
// The private code comes after the # in the address. A tab remembers it, in case
// the address is entered again without it.
const key = location.hash.slice(1) || store.get('key') || '';
if (key) store.set('key', key);
// A new link in the same tab only changes that last part, which doesn't load the page by itself.
addEventListener('hashchange', () => { const k = location.hash.slice(1); if (k && k !== key) location.reload(); });
let seen = Date.now(), stopped = null, pinged = 0;
// Tells this tab from the others, so the program knows when the last one is closed.
const newId = () => Math.random().toString(36).slice(2); let me = newId();
const leave = (where, id = me) => { if (key) fetch(where, { method: 'POST', keepalive: true, headers: { 'X-Page-Key': key, 'X-Page-Open': id } }).catch(() => { /* it has ended */ }); };
// A tab that the browser dropped to save memory couldn't say so, and nobody closed it.
let dropped = document.wasDiscarded === true; try { const was = sessionStorage.getItem('pageId'); if (dropped && was) leave('/closed', was); sessionStorage.setItem('pageId', me); } catch { /* storage is off */ }
addEventListener('pagehide', () => leave('/closed')); document.addEventListener('freeze', () => leave('/asleep'));
addEventListener('pageshow', e => { if (e.persisted) { me = newId(); pinged = 0; ping(); } });
// What the page shows. place: '' for every project here, a project's code,
// or 'online ' and the name of a project whose chats run online. picked: a
// session in it, or one online chat. Without one it's every session of the place.
let place = '', picked = '', shown = '', limit = 5, busy = false, redo = false;
const open = new Set();

// Tokens of the last minutes or hours, up to now. The slider itself is never
// redrawn, so it can be dragged while the numbers change.
const BACK = [['5 minutes', '5 min'], ['10 minutes', '10 min'], ['20 minutes', '20 min'], ['30 minutes', '30 min'], ['hour', '1 hr'], ['2 hours', '2 hr'], ['6 hours', '6 hr'], ['day', '1 day']];
let checked = 0;
// Online chats send a count for each run and not for each step, so a run counts when it ended.
function onlineIn(minutes) {
  if (place || picked || !data.mailbox) return ''; const l = onlineRuns().filter(r => r.end > Date.now() - minutes * 6e4);
  return l.length ? ` Online chats used ${num(l.reduce((n, r) => n + r.total, 0))} more, in ${many(l.length, 'run')} that ended or went on in that time.` : '';
}
function drawRecent() {
  const d = data && !onlineNow() && data.recent; $('recent').hidden = !d; if (!d) return;
  const i = Number($('recentSpan').value), r = d.windows[i], where = picked ? 'in this session' : place ? `in ${data.session.project}` : 'by Claude Code on this computer', off = data.recentHidden;
  $('recentSpan').setAttribute('aria-valuetext', `Last ${BACK[i][0]}`);
  $('recentHead').textContent = `${num(r.total)} tokens in the last ${BACK[i][0]}`;
  $('recentNote').textContent = (r.total ? `Used ${where}${picked ? '' : `, in ${many(r.sessions, 'session')}`}.` : `Nothing was used ${where} in that time.`) + onlineIn([5, 10, 20, 30, 60, 120, 360, 1440][i]) + (off ? ` ${many(off, 'session')} with the breakdown off ${off === 1 ? 'isn’t' : 'aren’t'} counted.` : '');
  $('recentBar').replaceChildren(...(r.total ? bars(r) : [])); $('recentParts').replaceChildren(...(r.total ? [parts(r)] : []));
  drawFresh();
}
// How old the numbers are. It counts up by itself between two checks.
function drawFresh() {
  const d = data && data.recent; if (!d || !checked) return;
  const s = Math.max(0, Math.round((Date.now() - checked) / 1000));
  $('fresh').textContent = `Checked ${s < 2 ? 'just now' : s < 90 ? `${s} seconds ago` : when(checked)}. ${d.newest ? `The newest step finished ${dateOf(d.newest) === dateOf(Date.now()) ? 'at' : `on ${dateOf(d.newest)} at`} ${inZone(d.newest, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}.` : ''}${d.working ? ' Claude is working on the next one, which counts when it finishes.' : ''}`;
}
setInterval(drawFresh, 1000);
$('recentTicks').replaceChildren(...BACK.map(b => make('span', '', b[1])));
if (/^[0-7]$/.test(store.get('back') || '')) $('recentSpan').value = store.get('back');
$('recentSpan').addEventListener('input', () => { store.set('back', $('recentSpan').value); drawRecent(); drawStack(false, true); });

function draw(d) {
  const s = d.session, runs = s && s.runs, r = runs && runs[0], last = $('last');
  drawPicks(d); drawRecent(); $('count').hidden = !s;
  const online = onlineNow(); if (online) return drawChosen(online, d);
  if (!s && rowsNow().some(r => !r.online)) last.replaceChildren(make('h1', '', 'Your first run is on its way'), make('p', 'soft', 'Claude is working on it. The numbers show up here when its first step finishes.'));
  else if (!s) last.replaceChildren(make('h1', '', rowsNow().length ? 'No Claude Code runs yet' : 'No runs yet'), make('p', 'soft', 'Send Claude Code a message on this computer. The breakdown shows up here when it finishes.'));
  else if (!runs) last.replaceChildren(make('h1', '', 'The breakdown is off'), make('p', 'soft', d.every ? 'It’s off for this session. Turn it on in Settings, or pick another session above.' : 'It’s off for every session. Turn it on in Settings.'), button('Turn it on in Settings', () => { showTab('settings'); $(d.every ? 'here' : 'every').focus(); }));
  else if (!r) last.replaceChildren(make('h1', '', 'No runs in this session yet'));
  else last.replaceChildren(...headline(r, r.working ? `${num(r.total)} tokens so far` : `${picked ? 'The last run in this session' : place ? `The last run in ${s.project}` : s.byProject ? 'The last run' : 'Your last run'} used ${num(r.total)} tokens`, `${titleOf(r)}, ${s.byProject ? 'started by a Claude project, ' : ''}${r.working ? 'still working' : when(r.end)}`).flatMap((e, i) => i === 1 ? [e, make('p', 'soft began', `This session started on ${fullTime(s.began)}. Only Claude Code on this computer is counted.${since(d)}`)] : [e]), ...trouble(r.failed), ...(s.unknown ? [make('p', 'soft cost', `Claude Code counted ${num(s.unknown)} more tokens in this session, but its logs don’t show what they were for. They aren’t part of the numbers above.`)] : []), ...sums(s, place || picked ? null : d.online));
  $('switches').hidden = !s;
  if (s) {
    $('every').checked = d.every; $('here').checked = d.every && s.on; $('here').disabled = !d.every;
    $('hereNote').textContent = d.every ? `${s.project}: ${s.name}` : 'Turn on “Every session” first.';
  }
  drawOnline(place || picked ? [] : d.online || []);
  drawRuns((runs || []).slice(1), limit, titleOf, x => s.id + x.at, open);
  $('comeBack').checked = d.comeBack; $('openDone').checked = d.openDone; drawShare(d.share); drawShortcut(d.shortcut); drawZone(d.zone); drawApp(d.app); drawMailbox(d.mailbox);
  $('how').hidden = false; showTab(tab);
}

// Work that a Claude project did on this computer isn't the person's own last run.
function since(d) {
  const n = picked || place ? null : d.newer; if (!picked && !place && d.session.byProject && d.ownLast) return ` You last started one here yourself on ${dateOf(d.ownLast)}.`; if (!n) return '';
  return n.working ? ' A Claude project is working on this computer right now. The Log tab lists what it does.' : ` A Claude project worked on this computer after that, last ${when(n.last)}. The Log tab lists what it did.`;
}
// The run above as part of its session, and the session as part of the total.
function sums(s, online) {
  const c = s.sum, row = (name, n, note) => make('div', 'line', make('div', '', make('div', '', name), ...(note ? [make('small', '', note)] : [])), make('span', '', num(n)));
  return [make('h2', 'sum-head', 'Added to your total'), make('div', 'sum', row('This session so far', c.session, (c.runs === 1 ? s.unknown ? 'The run above' : 'The run above is all of it' : `The run above and ${many(c.runs - 1, 'other run')}`) + (s.unknown ? ', plus what the logs don’t explain' : '')), row(c.everywhere ? 'Every other session on this computer' : `Other sessions in ${s.project}`, c.others, `Since ${dayName(c.since)}${c.byProject ? ', with the work a Claude project did here' : ''}`), row('Total', c.all)), make('p', 'soft cost', `This counts Claude Code on this computer${data.app.cowork ? ', and Cowork' : ''}. Chats in the Claude app, project chats too, run online and aren’t in it.${online && online.length ? ' The next part shows those of your project.' : ''}`)];
}
// A project in the Claude app runs online, so its numbers are handed over now and
// then. They have their own section and never go into the totals above.
const OFF = 'online ', onlineNow = () => place.startsWith(OFF) && data && (data.online || []).find(p => p.name === place.slice(OFF.length)) || null;
let tasksOpen = false;
// Shown from when a chat or call says it's going on until its numbers are handed over.
const COMING = { chat: 'Chat detected', call: 'Call detected', task: 'Task detected' };
const coming = w => { const e = make('p', 'pod live coming', make('i', 'pod-sign'), make('span', '', `${COMING[w.kind]}, loading. It started ${when(w.at)}, and its numbers aren’t in yet.`)); e.setAttribute('role', 'status'); return e; };
// How new the totals are: looked up by Claude, or sent by the chats themselves.
const asOf = p => [p.at ? `looked up ${when(p.at)}` : '', p.runCount ? `newest run ${when(p.newest)}` : ''].filter(Boolean).join(', ');
function drawOnline(all) {
  const row = (name, n, note) => make('div', 'line', make('div', '', make('div', '', name), ...(note ? [make('small', '', note)] : [])), make('span', '', num(n)));
  $('online').hidden = !all.length;
  $('online').replaceChildren(...all.flatMap(p => {
    const each = make('details', '', make('summary', '', 'Each task'), make('div', 'inner', ...p.list.map(t => row(t.name, t.tokens)))); each.open = tasksOpen; each.addEventListener('toggle', () => { tasksOpen = each.open; });
    if (!p.at && !p.runCount) return [make('h2', '', `Online: ${p.name}`), coming(p.working)];
    return [make('h2', '', `Online: ${p.name}`), ...(p.working ? [coming(p.working)] : []), make('p', 'soft', `Tokens this project’s chats used in the Claude app, ${asOf(p)}. They aren’t in the total above.`),
      make('div', 'sum', row('Project chat', p.chat), row('Tasks', p.tasks, many(p.list.length, 'task')), row('Online total', p.total)), ...(p.list.length ? [each] : [])];
  }));
}
// Options are replaced only when they changed, so an open list doesn't close.
function fill(list, opts, value) {
  const now = JSON.stringify(opts); if (list.dataset.now !== now) { list.dataset.now = now; list.replaceChildren(...opts.map(([v, t]) => { const o = make('option', '', t.length > 80 ? t.slice(0, 79) + '…' : t); o.value = v; return o; })); }
  list.value = value;
}
function drawPicks(d) {
  const on = d.online || []; if (place && !d.projects.some(p => p.id === place) && !onlineNow()) { place = ''; picked = ''; }
  fill($('place'), [['', 'All projects'], ...d.projects.map(p => [p.id, p.folders > 1 ? `${p.name} (${p.folders} folders)` : p.name]), ...on.map(p => [OFF + p.name, `Online: ${p.name}`])], place);
  const o = onlineNow(), one = picked && (o ? onlineRows(o).find(x => x.id === picked) : d.session && d.session.id === picked && d.session); if (!one) picked = '';
  const name = one ? one.name : o ? 'Chat and tasks together' : 'All sessions'; $('pickNow').textContent = name; $('pickName').textContent = o ? 'Chat' : 'Session'; $('pick').disabled = !o && !d.session; $('place').disabled = !d.projects.length && !on.length;
  $('showing').hidden = !place && !picked;
  $('showingText').textContent = `Showing ${o ? `Online: ${o.name}, ${name}` : d.session ? `${d.session.project}, ${picked ? `“${name}”` : 'all sessions'}` : ''}`;
}
// An online project, its chat, or one of its tasks. Only running totals exist.
function drawChosen(p, d) {
  const row = (name, n, note) => make('div', 'line', make('div', '', make('div', '', name), ...(note ? [make('small', '', note)] : [])), make('span', '', num(n)));
  const t = p.list.find(x => x.id === picked), n = !picked ? p.total : t ? t.tokens : p.chat, each = make('details', '', make('summary', '', 'Each task'), make('div', 'inner', ...p.list.map(x => row(x.name, x.tokens))));
  each.open = tasksOpen; each.addEventListener('toggle', () => { tasksOpen = each.open; });
  if (!p.at && !p.runCount) $('last').replaceChildren(make('h1', '', `Online: ${p.name}`), coming(p.working));
  else $('last').replaceChildren(...(p.working ? [coming(p.working)] : []), make('h1', '', `${!picked ? 'This online project' : t ? 'This task' : 'The project chat'} used ${num(n)} tokens`), make('p', 'soft asked', `${t ? `“${t.name}”` : p.name}, ${asOf(p)}`),
    make('p', 'soft', p.runCount ? 'Online chats send the counts of each run a few minutes after it ends. What ran before that started is in here only if Claude looked it up. The slider reads this computer’s logs, so it can’t show online chats.' : 'This is the total since it started, up to when it was looked up. It isn’t live: it changes only when Claude looks it up again. The slider and the step-by-step view read this computer’s logs, so they can’t show online chats.'),
    make('div', 'sum', ...(picked ? [row(t ? 'This task' : 'Project chat', n), row(`Everything else in ${p.name}`, p.total - n)] : [row('Project chat', p.chat), row('Tasks', p.tasks, many(p.list.length, 'task'))]), row('Online total', p.total)), ...(!picked && p.list.length ? [each] : []), ...wrote(p));
  for (const id of ['online', 'earlier', 'how']) $(id).hidden = true;
  $('switches').hidden = !d.session; showTab(tab);
}
// What the person wrote online, with what the reply to each message used.
let wroteShown = 10;
function wrote(p) {
  const l = (p.messages || []).filter(m => !picked || (picked === 'chat' ? !m.task : m.task === picked)); if (!l.length) return [];
  return [make('h2', 'sum-head', 'What you wrote'), make('p', 'soft', 'Your messages, newest first, with the tokens used online to answer each one. Work that a message started on this computer is counted in that project instead.'),
    ...l.slice(0, wroteShown).map(m => make('div', 'line', make('div', '', make('div', 'said', `“${m.text}”`), make('small', '', `${when(m.at)}${picked ? '' : `, ${m.where}`}, ${many(m.steps, 'step')}`)), make('span', '', num(m.tokens)))),
    ...(l.length > wroteShown ? [button('Show more', () => { wroteShown += 20; draw(data); })] : [])];
}
function choose(p, s) {
  place = p; picked = s; clearStack();
  limit = 5; logCount = 30; return refresh(true).then(stale);
}
// Said under the breakdown when a helper was lost or a request was sent again.
function trouble(f) {
  if (!f) return [];
  const lost = f.helpers ? `${many(f.helpers, 'helper agent')} didn’t finish in this run${f.tokens ? `, which used ${num(f.tokens)} tokens. By price, that’s worth ${num(f.weighted)} new ones` : ''}.` : '', again = f.retries ? `Claude Code sent ${many(f.retries, 'request')} again without telling you.` : '';
  return [make('div', 'trouble', make('p', '', [lost, again].filter(Boolean).join(' ')), button('See what happened', () => { showTab('use'); $('fails').open = true; $('fails').querySelector('summary').focus(); $('fails').scrollIntoView({ block: 'start' }); }))];
}
function drawShare(s) {
  $('share').disabled = !s; $('share').checked = !!(s && s.on);
  $('shareNote').textContent = !s ? 'Puts your numbers on your own website, with no messages or project names. To set it up, type /tokens-on-trial:share-stats in Claude Code.'
    : s.error && s.on ? `The last update didn’t go through: ${s.error}` : s.on ? `Updates after your runs, at most every 10 minutes.${s.sent ? ` Last sent ${when(s.sent)}.` : ''}` : 'Updates are off. The last numbers sent are still online.';
}
function drawShortcut(s) {
  $('shortcut').textContent = s.on ? 'Remove it' : 'Add it';
  $('shortcutNote').textContent = s.on ? `It’s ${s.where}. ${s.find}` : `Adds an icon ${s.where} that opens this page, so you don’t have to go to Claude Code. Nothing runs until you open it.`;
}
// The page notices a stop when it stops getting answers, so it says how sure it is.
function stopText() {
  if (stopped.paused) {
    const { why, at } = stopped.paused, on = `on ${fullTime(at)}`;
    return `${why === 'closed' ? `This page paused ${on}, when it was closed.` : why === 'lost' ? `This page paused ${on}, as no open page had answered for a few minutes.` : why === 'time' ? `The page turned itself off ${on}.` : `${byYou ? 'You stopped this page' : 'This page was stopped'} ${on}.`} Press Start to go on, with everything Claude Code did since then. Until you do, only a small part of the program stays on to listen for Start.`;
  }
  const { from, to } = stopped, gap = to - from, s = data && data.session;
  const at = gap < 15e3 ? `on ${fullTime(to)}` : gap < 15e4 ? `around ${fullTime(to)}` : `between ${fullTime(from)} and ${fullTime(to)}`;
  return `${byYou ? 'You stopped this page' : 'This page stopped'} ${at}, so the numbers may be old. ${s ? `The session shown here started on ${fullTime(s.began)}. ` : ''}${data && data.shortcut && data.shortcut.on ? 'Open it again with your Tokens On Trial shortcut.' : 'Type /tokens-on-trial:stats-page in Claude Code to start it again.'}`;
}
const problem = t => { drawPower(); const m = document.querySelector('main'); m.classList.toggle('bare', !data && !!t && (m.classList.contains('bare') || !!(stopped && stopped.paused))); $('last').classList.toggle('stopped', !!(t && stopped)); $('problem').hidden = !t; $('problem').textContent = t || ''; };
async function ask(where, body) {
  if (!key) throw new Error('This address is missing its last part, the private code after the #. Open the page with the Tokens On Trial icon if you added one, or type /tokens-on-trial:stats-page in Claude Code.');
  let r; try { r = await fetch(where, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key, 'X-Page-Open': me }, body: body && JSON.stringify(body) }); seen = Date.now(); }
  catch { if (stopped && stopped.paused) { stopped = null; byYou = false; } stopped = stopped || { from: seen, to: Date.now() }; throw new Error(stopText()); }
  const j = await r.json(); if (j.paused) { stopped = { paused: j.paused }; noCheck(); throw new Error(stopText()); }
  // Whatever finds out first that it's on again, the whole page comes back.
  if (stopped && where !== '/start' && !where.startsWith('/data')) setTimeout(() => refresh(true));
  stopped = null; byYou = false; if (!r.ok) throw new Error(j.error); return j;
}
// Stop ends a check by Claude too.
const noCheck = () => { if (!data || !data.check || !data.check.running) return false; data.check = null; if (trims) checking(); return true; };
let data = null, build = null;
// now: read the logs again even if that was done a moment ago.
async function refresh(force, now) {
  if (busy) { redo = redo || force; return false; }
  busy = true; let ok = false;
  try {
    const d = await ask(`/data?session=${encodeURIComponent(onlineNow() ? '' : picked)}&project=${encodeURIComponent(onlineNow() ? '' : place)}${now ? '&now=1' : ''}`), text = JSON.stringify(d) + place + picked + Math.floor(Date.now() / 6e4);
    // An update puts a new server at the same address, so an open tab has to load the new page.
    // It waits while something is ticked, typed, sorted or being reviewed.
    build = build || d.build; const at = document.activeElement, midway = wants.size || sorting || $('dialog').open || (at && at.matches('main select:not(#place), input:not([type=checkbox], #recentSpan, #find)'));
    if (d.build !== build && !midway) { location.reload(); return; }
    data = d; checked = Date.now(); drawFresh(); drawNewer(d); problem(''); if ((d.zone || undefined) !== ZONE) { ZONE = d.zone || undefined; fresh = {}; for (const p of players) p.forget(); if (trims) drawTrims(); } follow();
    // Redrawing only on a change keeps the keyboard focus where it is.
    if (tab === 'use') load();
    drawLive(d.live); drawPlan(d.plan); if (force || text !== shown) { shown = text; const at = document.activeElement, n = at && at.closest && at.closest('.run') ? [...$('runs').children].indexOf(at.closest('.run')) : -1; draw(d); if (n >= 0 && $('runs').children[n]) $('runs').children[n].querySelector('summary').focus(); }
    ok = true;
  } catch (e) {
    if (dropped && stopped && stopped.paused && ['lost', 'closed'].includes(stopped.paused.why)) { try { await ask('/start', {}); redo = true; } catch { /* said below */ } }
    problem(redo && !stopped ? '' : e.message);
  }
  dropped = false; busy = false; if (redo) { redo = false; refresh(true); }
  return ok;
}
async function flip(body) { try { await ask('/switch', body); } catch (e) { toast(e.message); } await refresh(true); stale(); }
$('count').addEventListener('click', () => press($('count'), async () => {
  $('count').textContent = 'Counting…';
  let c; try { c = await ask('/now', {}); } finally { $('count').textContent = 'Count newest session'; }
  showTab('use'); await choose('', '');
  toast(`Counted. This session is at ${num(c.session)} tokens, and it’s in your total.`);
}));
$('place').addEventListener('change', e => choose(e.target.value, ''));
$('newest').addEventListener('click', () => { showTab('use'); choose('', '').then(() => $('place').focus()); });


// Suggestions
let handSeen = false, trims = null, stuck = {}, wants = new Set(), whole = false, stamp = '', job = '', review = null, hide;
const many = (n, one, more = one + 's') => `${num(n)} ${n === 1 ? one : more}`;
function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(hide); hide = setTimeout(() => { $('toast').hidden = true; }, 7000); }
const sid = () => data && data.session ? data.session.id : '';
// The session whose project the Trim and Tools tabs work on, and the words that name it.
const eid = () => data && data.edits ? data.edits.session : '', inFolder = l => `Project: ${l.project}. `;
// A list keeps the session it was made for (by), so a button never acts on a project that came up later.
function describe(t) {
  const everywhere = t.scope === 'personal' ? ' This applies to all your projects.' : '';
  if (t.kind === 'skill') return [`Hide the skill “${t.name}” from Claude`, `${t.sessions ? `Not used in the ${many(t.sessions, 'session')} ${t.scope === 'personal' ? 'on this computer' : 'in this project'} that had it.` : 'No session has had this skill yet, so there’s nothing to go by.'}${t.overLimit ? ' Your skill list is over Claude Code’s limit, so this makes room for the skills you do use but may save nothing.' : ''} You can still run it by typing /${t.name}.${everywhere}`];
  if (t.kind === 'connector') return [`Switch off the connector “${t.name}”`, `Not used in the ${many(t.sessions, 'session')} it loaded in, whatever they worked on. This applies to this project only.${t.joinedLate ? ' It joins after the first reply, so the saving comes then.' : ''}`];
  if (t.kind === 'wording') return [`Shorten a passage in ${t.file}`, `${t.why}${/[.!?]$/.test(t.why) ? '' : '.'} Suggested by Claude.${everywhere}`];
  if (t.kind === 'repeat' && t.check) return [`Cut ${many(t.count, 'passage')} from ${t.file} that ${t.count === 1 ? 'is' : 'are'} also somewhere else`, t.check + everywhere];
  if (t.kind === 'repeat') return [`Cut ${many(t.count, 'repeated passage')} from ${t.file}`, (t.where.length === 1 && t.where[0] === t.file ? 'The same words stay in another part of the file.' : `The same words stay in ${t.where.join(' and ')}.`) + everywhere];
  return [t.title, `A section of ${t.file}.${everywhere}`];
}
function item(t) {
  const [title, note] = describe(t), size = make('span', 'size', t.overLimit ? 'little or none' : `about ${num(t.tokens)} tokens`);
  const box = make('input'), row = make('label', 'item', box, make('b', '', title), size, make('small', '', note)); row.dataset.kind = t.kind; box.type = 'checkbox'; box.checked = wants.has(t.id);
  box.addEventListener('change', () => { if (box.checked) wants.add(t.id); else wants.delete(t.id); total(); });
  return row;
}
// The order the list comes in, and what could change in each part of it.
const RISKS = {
  repeat: ['Repeated word for word', 'The safest cuts. The same words stay in another place that loads too, so Claude still reads them.'],
  unused: ['Never used here', 'Claude can’t start these by itself after the change. That only matters if it needs one later.'],
  wording: ['Shorter wording', 'Read these closely. The words change, so a rule could come out weaker or mean something else.'],
};
const riskOf = t => RISKS[t.kind] ? t.kind : 'unused';
const byRisk = list => list.flatMap((t, i) => [...(!i || riskOf(t) !== riskOf(list[i - 1]) ? [make('div', 'risk', make('h3', '', RISKS[riskOf(t)][0]), make('p', 'soft', RISKS[riskOf(t)][1]))] : []), item(t)]);
// Picks can overlap, such as a repeat inside a section, and that part counts once. trims.js adds them up in the same way.
const fewer = picks => { const on = new Set(picks.map(x => x.id)); return picks.reduce((n, x) => n + Math.round(x.tokens - (x.parts || []).filter(a => a.in.some(i => on.has(i))).reduce((m, a) => m + a.tokens, 0)), 0); };
function total() {
  const t = trims.items.filter(x => wants.has(x.id)), sum = fewer(t), share = trims.startup ? 100 * sum / trims.startup : 0;
  $('bar').hidden = !t.length || tab !== 'trim' || !!onlineNow();
  $('total').textContent = !sum ? `${t.length} picked: little or no saving` : `${t.length} picked: about ${num(sum)} fewer tokens at each start${share ? `, or ${share < 0.1 ? 'under 0.1' : share.toFixed(1)}%` : ''}`;
}
function drawTrims() {
  const t = trims, all = t.items.filter(x => x.group === 'suggested'), good = all.filter(x => !x.byHand), hand = all.filter(x => x.byHand), own = t.items.filter(x => x.group !== 'suggested'), c = t.checks;
  wants = new Set([...wants].filter(i => t.items.some(x => x.id === i)));
  $('trims').hidden = false; $('allTrims').hidden = whole || good.length <= 4; $('allTrims').textContent = `Show all ${good.length}`;
  $('suggested').replaceChildren(...byRisk(whole ? good : good.slice(0, 4))); $('ownList').replaceChildren(...own.map(item));
  // The page can't change these, so they have their own list and no tick box.
  $('byHand').hidden = !hand.length; if (hand.length) $('handHead').textContent = `${many(hand.length, 'connector')} to turn off yourself, about ${num(hand.reduce((n, x) => n + x.tokens, 0))} tokens`; const size = l => l.reduce((n, x) => n + x.tokens, 0); if (hand.length && !handSeen) { handSeen = true; $('byHand').open = size(hand) > size(good); }
  for (const [box, l] of [['handApp', hand.filter(x => x.via === 'app')], ['handMcp', hand.filter(x => x.via !== 'app')]]) { $(box).hidden = !l.length; $(box + 'List').replaceChildren(folded(l, 12, x => make('div', 'line', make('span', '', x.name), make('span', 'n', `about ${num(x.tokens)} tokens`)))); }
  const parts = t.appParts || { count: 0 }; $('appParts').hidden = !parts.count; if (parts.count) $('appParts').textContent = `${many(parts.count, 'more connector')}, about ${num(parts.tokens)} tokens, ${parts.count === 1 ? 'looks like part' : 'look like parts'} of the Claude app itself. We don’t know a way to turn ${parts.count === 1 ? 'it' : 'them'} off, so ${parts.count === 1 ? 'it isn’t' : 'they aren’t'} counted here.`;
  $('trimFor').textContent = `For ${t.project}${place || picked ? '' : '. Pick another project at the top to see its trims'}`; $('replay').hidden = t.noFolder;
  $('trimNote').textContent = t.noFolder ? `${t.project} has no project folder, so there’s nothing to trim.` : t.missing ? 'This project’s folder isn’t on this computer any more, so there’s nothing to trim.' : good.length ? 'Tick what you don’t need. The safest cuts come first, and the biggest first within each kind. Nothing changes until you’ve seen the exact edit.' : hand.length ? 'Nothing here can be ticked right now, but some connectors can be turned off by hand.' : 'Nothing found yet. Claude can look for wording to shorten.';
  $('own').hidden = !own.length; $('loads').hidden = !t.loads;
  if (t.loads) $('loadList').replaceChildren(make('p', 'soft', t.loads.opening ? `The newest session started with ${num(t.loads.opening.tokens)} tokens. The parts are estimated.` : 'No session has been measured here yet, so these are estimates.'),
    ...t.loads.groups.map(g => make('div', 'line', make('span', '', g.name), make('span', 'n', num(g.tokens)))), make('h3', '', 'Size of everything that loads'),
    ...sizes(t.loads.items.map(i => [i.name + (i.scope ? `, ${i.scope}` : ''), i.tokens])), ...t.loads.notes.map(n => make('p', 'soft cost', n)));
  $('past').hidden = !t.history.length;
  $('pastList').replaceChildren(...t.history.map(h => {
    const row = make('div', 'line', make('div', '', make('div', '', h.titles.join('. ')), make('small', '', `${h.project}, ${when(Date.parse(h.at))}${h.undone ? ', undone' : h.cleared ? ', can’t be undone because the original was deleted' : h.tokens > 0 ? `, about ${num(h.tokens)} tokens saved at each start` : ''}`)));
    const b = make('button', 'quiet', 'Undo'); b.type = 'button'; b.addEventListener('click', () => press(b, async () => {
      const u = await ask('/undo', { id: h.id });
      const left = u.leftAlone && u.leftAlone.length; if (left) stuck[h.id] = u; else delete stuck[h.id];
      toast(left ? `${u.leftAlone.join(' and ')} changed since then, so it was left alone. See below for how to put back just this part.` : 'Undone. Your original files are back.'); await suggestions(); drawReplay(); drawHabits();
    })); row.append(h.undone || h.cleared ? make('span', '') : b);
    const u = !h.undone && stuck[h.id]; if (!u) return row;
    return make('div', '', row, command(`/tokens-on-trial:undo ${h.id}`, `${u.leftAlone.join(' and ')} was edited after this change, so putting the whole file back would lose those edits. To put back just this part, run this in Claude Code. Your original is in ${u.copies}`));
  }));
  $('when').value = c.when; $('autoClaude').checked = c.claude; checking(); total();
}
function checking() {
  const j = data && data.check, c = trims.checks, busy = !!(j && j.running);
  $('scan').disabled = trims.missing; $('claude').disabled = busy || trims.missing || !c.claudeTokens;
  $('checkNote').textContent = busy ? `Claude is reading ${j.project}’s instruction files. This can take a few minutes.` : j && j.error && j.project === trims.project ? j.error
    : j && j.project === trims.project ? `Claude found ${many(j.found, 'suggestion')}${j.dropped ? ` and ${j.dropped} more that didn’t check out, which were left out` : ''}. It used ${num(j.tokens)} tokens.`
    : c.claudeTokens ? `Checked ${when(c.at)}. Asking Claude sends it about ${num(c.claudeTokens)} tokens, plus its answer.${c.sameAsLast ? ` These files haven’t changed since Claude looked ${when(c.claudeAt)}.` : ''}` : `Checked ${when(c.at)}.`;
}
// Opens the whole list at the first repeat.
async function toRepeats() {
  showTab('trim'); whole = true; if (trims) drawTrims(); else await suggestions();
  const e = $('suggested').querySelector('[data-kind=repeat]'); if (!e) return toast('Those repeats aren’t in the list yet. Press “Check again” to look for them.');
  e.scrollIntoView({ block: 'center' }); e.querySelector('input').focus();
}
async function suggestions() { const id = eid(); if (!id) { $('trims').hidden = true; return; } const t = await ask('/suggest?session=' + encodeURIComponent(id)); if (id === eid()) { trims = { ...t, by: id }; drawTrims(); } }
// Looks again when a run has finished, the session changed, or Claude is done.
function follow() {
  const s = data.session, r = s && s.runs && s.runs[0], n = data.newer, now = s ? `${s.id}/${eid()} ${r && r.working ? 'working' : s.last} ${n ? n.working ? 'working' : n.last : ''}` : '', j = data.check ? `${data.check.at} ${data.check.running}` : '';
  if ((now === stamp && j === job) || $('dialog').open) { if (trims) checking(); return; }
  if (now.split(' ')[0] !== stamp.split(' ')[0]) { wants.clear(); whole = false; $('habits').hidden = true; $('replayList').replaceChildren(); }
  stamp = now; job = j; suggestions().catch(e => problem(e.message)); stale(); drawReplay();
}
async function press(button, fn) { button.disabled = true; try { await fn(); } catch (e) { toast(e.message); } button.disabled = false; if (trims) checking(); }
$('allTrims').addEventListener('click', () => { whole = true; drawTrims(); });
$('scan').addEventListener('click', () => press($('scan'), async () => { const n = trims.items.filter(x => x.group === 'suggested').length; await ask('/check', { session: trims.by, claude: false }); if (data.check && data.check.error) data.check = null; await suggestions(); const m = trims.items.filter(x => x.group === 'suggested').length - n; toast(m > 0 ? `Found ${m} more.` : 'Checked. Nothing new.'); }));
$('claude').addEventListener('click', () => press($('claude'), async () => { await ask('/check', { session: trims.by, claude: true }); await refresh(true); }));
$('when').addEventListener('change', e => press(e.target, async () => { await ask('/checks', { when: e.target.value }); await suggestions(); }));
$('autoClaude').addEventListener('change', e => press(e.target, async () => { await ask('/checks', { claude: e.target.checked }); await suggestions(); }));
// Every change is shown here first. It's made only from this dialog's button.
// Rules that would go or be reworded are listed first, so none is lost unseen.
function drawRules(r) {
  const box = $('rules'), one = n => many(n, 'rule'); box.hidden = !r; if (!r) return box.replaceChildren();
  const list = (cls, head, rows) => rows.length ? [make('h3', cls, head), make('ul', '', ...rows)] : [];
  const lost = r.missing.length, moved = r.changed.length;
  box.replaceChildren(...list('gone', `${one(lost)} would be gone`, r.missing.map(x => make('li', '', x.rule))),
    ...list('', `${one(moved)} would be reworded`, r.changed.map(x => make('li', '', make('span', 'soft', x.was), make('span', 'now', `Now: ${x.now}`)))),
    ...list('', 'Other lines that would go', (r.alsoGone || []).map(x => make('li', '', x.text)).concat(r.alsoGoneMore ? make('li', 'soft', `and ${r.alsoGoneMore} more, in the edit below`) : [])),
    ...list('', `${one((r.keptIn || []).length)} would stay in another file`, (r.keptIn || []).map(x => make('li', '', x.rule, make('span', 'now soft', `Still in ${x.nowIn}`)))),
    make('p', 'soft', `${lost || moved ? `${one(r.kept)} would stay word for word.` : `${r.kept ? `No rule with a strong word, such as must or never, is lost. ${r.kept === 1 ? 'The only one stays' : `All ${r.kept} stay`} word for word.` : 'No rule with a strong word, such as must or never, was found here.'}`} This check can miss a rule, so read the edit too.`));
  box.scrollTop = 0;
}
function showEdit(title, note, files, button, rules) {
  drawRules(rules);
  $('dhead').textContent = title; $('dnote').textContent = note; $('apply').textContent = button; $('diff').hidden = !files.length;
  $('diff').replaceChildren(...files.flatMap(f => [make('h3', '', f.file + (f.isNew ? ' (new file)' : '')), make('div', 'hunk', ...f.rows.map(r => r ? make('div', r[0] === '-' ? 'cut' : r[0] === '+' ? 'add' : '', r[1]) : make('div', 'gap', '…')))]));
  $('dialog').showModal(); $('diff').scrollTop = 0;
}
$('review').addEventListener('click', () => press($('review'), async () => {
  const from = trims, session = from.by, ids = [...wants], p = await ask('/preview', { session, ids });
  review = { session, ids, code: p.code };
  showEdit('Check the changes', `${inFolder(from)}This edits ${many(p.files.length, 'file')}. A copy of each one is kept, so you can undo it.`, p.files, 'Make these changes', p.rules);
}));
$('cancel').addEventListener('click', () => $('dialog').close());
// A choice that wasn't made doesn't stay in its box.
$('dialog').addEventListener('close', () => { if (keeping) drawKeeping(); });
$('apply').addEventListener('click', () => press($('apply'), async () => {
  try { if (review.done) { const say = await review.done(); if (say) toast(say); return; } await ask('/apply', review); wants.clear(); toast('Done. New sessions will use the trimmed files. You can undo this under “Changes you made”.'); }
  finally { $('dialog').close(); await suggestions(); stale(); }
}));

$('shortcut').addEventListener('click', () => press($('shortcut'), async () => { const on = !data.shortcut.on, s = await ask('/shortcut', { on }); toast(on ? `Added ${s.where}. ${s.find}` : 'The shortcut is gone.'); refresh(true); }));
$('share').addEventListener('change', async e => { try { await ask('/share', { on: e.target.checked }); } catch (x) { toast(x.message); } refresh(true); });
$('comeBack').addEventListener('change', async e => { try { await ask('/comeback', { on: e.target.checked }); } catch (x) { toast(x.message); } refresh(true); });
// A session started with a newer version than the one this page runs from.
function drawNewer(d) {
  const t = d.update ? `Version ${d.update.version} is installed, and this page still runs ${d.version}. To switch, ${d.update.icon ? 'open it with the Tokens On Trial icon' : 'type /tokens-on-trial:stats-page in a new Claude Code session'}.` : '';
  $('newer').hidden = !t; if ($('newer').textContent !== t) $('newer').textContent = t;
}
function drawMailbox(m) {
  $('flowNow').textContent = m ? 'Your storage is connected.' : 'No storage is connected yet, so only the way on the left is in use. Settings says how to connect one.';
  $('mailboxNote').textContent = m ? `Connected to ${m.repo}. ${m.error ? `The last try didn’t go through: ${m.error}` : m.fetched ? `Last checked ${when(m.fetched)}.` : 'Not checked yet.'} Each chat leaves its token counts, times and names there, never messages.` : 'Not connected. Chats of a project in the Claude app run online and leave nothing on this computer. They can leave their token counts in a private GitHub repository of yours, and this page fetches them from there. Type /tokens-on-trial:stats-page online in Claude Code to set it up.';
}
function drawApp(a) {
  $('appFiles').checked = a.on; $('appFiles').disabled = !a.on && !a.found;
  $('appNote').textContent = `${a.found || a.on ? 'Reads two things from the Claude app’s own files on this computer: the names of your sessions, and the logs of Cowork. Nothing is changed or sent anywhere. Claude could change these files in an update, and then the page goes back to your first messages as names.' : 'The Claude app’s files weren’t found on this computer.'}${a.on && a.found ? ` Now: ${many(a.names, 'name')} and ${many(a.cowork, 'Cowork session')}.` : ''}`;
}
$('appFiles').addEventListener('change', async e => { try { await ask('/appfiles', { on: e.target.checked }); } catch (x) { toast(x.message); } await refresh(true, true); stale(); });
$('openDone').addEventListener('change', async e => { try { await ask('/opendone', { on: e.target.checked }); } catch (x) { toast(x.message); } refresh(true); });
$('here').addEventListener('change', e => flip({ session: data.session.id, on: e.target.checked }));
$('every').addEventListener('change', e => flip({ on: e.target.checked }));
$('more').addEventListener('click', () => { limit += 15; draw(data); });
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (isLiveOn()) refresh(); else ping(); });
// In the background it only asks if the page is still there. That doesn't keep it running.
async function ping() { if (Date.now() - pinged < (document.hidden ? 55e3 : stopped ? 3e3 : 10e3)) return; pinged = Date.now(); try {
  // Another tab can have changed the settings.
  const { live } = await ask('/ping'), had = data && data.live; if (live.on && had && !had.on) refresh(true); else if (had && JSON.stringify(live) !== JSON.stringify(had)) { data.live = live; drawLive(live); drawPower(); }
} catch (e) { problem(e.message); } }
setInterval(() => { // While Claude looks for trims, which the person asked for, the page waits for its answer.
  if (document.hidden || stopped || !(isLiveOn() || (data.check && data.check.running))) ping(); else refresh(); }, 4000);
showTab(tab);
refresh();
