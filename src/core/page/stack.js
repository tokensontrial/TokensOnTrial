'use strict';
// The stack on the left side of Your tokens: a long bubble for each run, the current one on top.
// Each opens to its steps, and the time slider's marker shows which runs it takes in.
const pods = new Map(), keyOf = r => r.online ? r.session : `${r.session} ${r.at}`, isLive = r => r.state === 'waiting' || r.state === 'working';
const MORE = 10; let shownRuns = MORE, newestDone = null, newestEnd = 0, started = false, unseen = null, current = null, wanted = null, added = [];
// wereLive: runs that were seen going on. kept: runs the person opened, which stay in the list when they're folded.
const wereLive = new Set(), kept = new Set();
// What happens when another run has finished: 'open' it, 'tell' it's there, or 'leave' it folded.
// Nothing opens over what someone is reading. first: the page was opened just now.
const onDone = ({ now, on, reading, first }) => !now ? 'same' : !on ? 'leave' : first || !reading ? 'open' : 'tell';
// The runs the slider takes in stand above its marker. rows: the ones going on, then by when they ended.
// When a run took its last tokens. A helper in the background can work on after the run itself.
const lastOf = r => r.last || r.end;
const reachOf = (rows, from) => rows.filter(r => isLive(r) || lastOf(r) > from).length;
// Which bubbles are there, in which order. While the top of the stack is out of sight, nothing is
// put in or taken out, because that would move what's being read.
const order = (keys, has, limit, isOpen, still) => still ? has : keys.filter((k, i) => i < limit || isOpen(k));

const sayState = { waiting: 'Claude is working', working: 'Claude is working', done: 'Finished', stopped: 'Stopped', quiet: 'Not finished' };
function noteOf(r) {
  const used = `${stepsOf(r.steps, r.helperCount)}, ${num(r.total)} tokens`;
  return [r.state === 'waiting' ? 'Claude is working, numbers coming' : r.state === 'working' ? `Claude is working. So far ${used}` : r.state === 'stopped' ? `You stopped it ${whenClock(r.stopped || r.end)}. ${used}` : r.state === 'quiet' ? `Last news ${whenClock(lastOf(r))}. ${used}` : `${used}, ${whenClock(lastOf(r))}`].join('');
}
// Where a run belongs: its project, then the Claude project that started it, or the session's name.
// A session that is only known by its first message says nothing new on that message.
// App: it ran online, or in the Claude app's Cowork. Code: Claude Code on this computer.
const sourceOf = r => r.online || r.app ? 'App' : 'Code', SOURCES = { App: 'From the Claude app', Code: 'From Claude Code on this computer' };
const tagsOf = r => [r.project, r.online ? '' : r.byProject ? r.from ? `Claude project: ${r.from}` : 'Claude project' : '', r.name && r.name !== r.text ? r.name : ''].filter(Boolean);
function drawTags(p, r) { const l = tagsOf(r), from = sourceOf(r), now = JSON.stringify([from, l]); if (p.tags.dataset.now === now) return; p.tags.dataset.now = now; const s = make('span', `from ${from.toLowerCase()}`, from); s.title = SOURCES[from]; p.tags.replaceChildren(s, ...l.map(t => { const e = make('span', '', cut(t, 44)); e.title = t; return e; })); }
// How much of the slider's total a run used. One that began before that time counts only for its part in it.
function partOf(r, recent, i) {
  const n = r.used && r.used[i], all = recent && recent.windows[i].total; if (!n || !all) return null;
  return { share: pct(n, all), of: `of ${BACK[i][1]}`, title: `${num(n)} of the ${num(all)} tokens in the last ${BACK[i][0]}${n < r.total ? `. The whole run used ${num(r.total)}` : ''}` };
}
function drawPart(p, r) { const s = partOf(r, data.recent, Number($('recentSpan').value)); p.share.hidden = !s; if (s) { put(p.share.firstChild, s.share); put(p.share.lastChild, s.of); p.share.title = s.title; } }
const put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
function podOf(r) {
  const k = keyOf(r), p = { row: r, player: null, sign: make('span', 'pod-sign'), name: make('b'), note: make('small'), tags: make('span', 'pod-tags'), share: make('span', 'pod-share', make('b'), make('small')), go: make('span', 'pod-go'), said: make('span', 'vh'), body: make('div', 'pod-body') };
  p.sign.setAttribute('aria-hidden', 'true'); p.head = make('button', 'pod-head', p.sign, make('span', 'pod-text', p.said, p.name, p.note, p.tags), p.share, p.go); p.head.type = 'button';
  p.box = make('div', 'pod', p.head, p.body); p.body.hidden = true; p.body.id = `pod-${++podOf.n}`; p.head.setAttribute('aria-controls', p.body.id);
  p.head.addEventListener('click', () => { if (p.player) foldPod(k); else openPod(k, true); });
  pods.set(k, p); drawPod(p, r, true); return p;
}
podOf.n = 0;
function drawPod(p, r, within) {
  p.row = r; const live = isLive(r), halt = r.state === 'stopped' || r.state === 'quiet';
  p.box.className = `pod${live ? ' live' : ''}${halt ? ' halt' : ''}${within ? ' within' : ''}${p.player ? ' open' : ''}`;
  put(p.sign, live ? '' : halt ? '–' : '✓'); put(p.said, `${sayState[r.state]}: `); put(p.name, r.online ? r.text : titleOf(r)); put(p.note, noteOf(r)); drawTags(p, r); drawPart(p, r); put(p.go, p.player ? 'Minimize' : 'Expand'); p.head.setAttribute('aria-expanded', String(!!p.player));
}
// What's in an open bubble. Before the first step is done, there's only the message.
async function fillPod(p) {
  const r = p.row; if (!p.player) return;
  if (r.online) return fillOnline(p, r);
  if (r.state === 'waiting' || !r.steps) { if (!p.body.firstChild || p.body.contains(p.player.box)) steady(() => p.body.replaceChildren(make('p', 'soft', 'Claude is working on the first step. Its numbers show up here as soon as it finishes.'))); return; }
  try { if (await p.player.load(r) && p.player && !p.body.contains(p.player.box)) steady(() => p.body.replaceChildren(p.player.box)); }
  catch (e) { if (p.player && !p.body.contains(p.player.box)) p.body.replaceChildren(make('p', 'soft', e.message)); }
}
// An online chat sends its counts only, so its run has no steps to go through.
function fillOnline(p, r) {
  const now = JSON.stringify([r.total, r.steps, r.state]); if (p.body.dataset.now === now && p.body.firstChild) return; p.body.dataset.now = now;
  const row = (name, n, note) => make('div', 'line', make('div', '', make('div', '', name), make('small', '', note)), make('span', '', num(n)));
  steady(() => p.body.replaceChildren(make('div', 'sum', row('Sent again', r.read, 'What was already in the conversation, with what loads at startup'), row('New', r.fresh, 'Read by Claude for the first time, or again after a break'), row('Written', r.written, 'Claude’s replies, thinking and commands'), row('This run', r.total, many(r.steps, 'step'))),
    make('p', 'soft', `Started ${when(r.at)}. This ran online, and only its counts come to this computer, so there are no messages or steps to show.`)));
}
function openPod(k, byHand) {
  const p = pods.get(k); if (!p) return; if (unseen === k) tell(null);
  if (!p.player) { p.player = player(); p.body.hidden = false; }
  if (byHand) kept.add(k);
  p.player.touched = !!byHand; current = k; drawPod(p, p.row, p.box.classList.contains('within')); p.player.play(); return fillPod(p);
}
function foldPod(k) {
  const p = pods.get(k); if (!p || !p.player) return;
  p.player.close(); p.player = null; p.body.hidden = true; p.body.replaceChildren(); if (current === k) current = null; drawPod(p, p.row, p.box.classList.contains('within'));
}
const playOpen = () => { const p = pods.get(current); if (p && p.player) p.player.play(); };
function clearStack() { for (const k of [...pods.keys()]) foldPod(k); pods.clear(); $('stack').replaceChildren(); shownRuns = MORE; newestDone = null; newestEnd = 0; started = false; added = []; wereLive.clear(); kept.clear(); tell(null); }
function tell(k) {
  unseen = k; $('sign').hidden = !k || tab !== 'use'; if (!k) return;
  const p = pods.get(k), r = p ? p.row : rowsNow().find(x => keyOf(x) === k); put($('signText'), r ? `${r.state === 'stopped' ? 'A run was stopped' : 'A run finished'}: ${titleOf(r)}` : 'A run finished');
}

// The runs of online chats, for what is picked at the top.
const onlineRuns = () => {
  const o = onlineNow(), l = o ? o.runs || [] : data && !place && !picked && (data.every || !data.session) ? (data.online || []).flatMap(p => p.runs || []) : [];
  return l.filter(r => !o || !picked || (picked === 'chat' ? !r.task : r.task === picked)).map(r => ({ ...r, session: `${r.session} ${r.id}`, chat: r.session, text: r.name, name: '', online: true, helperCount: 0 }));
};
const rowsNow = () => { const code = onlineNow() ? [] : data && data.stack || [], more = onlineRuns(), l = more.length ? [...[...code, ...more].filter(isLive).sort((a, b) => b.at - a.at), ...[...code, ...more].filter(r => !isLive(r)).sort((a, b) => lastOf(b) - lastOf(a) || b.at - a.at)] : code, has = new Set(l.map(keyOf)); added = added.filter(r => !has.has(keyOf(r))); return !added.length ? l : [...l.filter(isLive), ...[...l.filter(r => !isLive(r)), ...added].sort((a, b) => lastOf(b) - lastOf(a))]; };
const outOfSight = () => pods.size > 0 && $('stack').getBoundingClientRect().top < 0;
const reading = () => outOfSight() || [...pods.values()].some(p => p.player && p.player.touched);
let reach = null;
// What's being read stays where it is on the screen: the page scrolls by as much as was put in above it.
// The browser's own way of doing that is off meanwhile, so it isn't done twice.
const inView = e => { const b = e.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; }; let holding = 0;
function holdStill(isNew) {
  const page = document.body, open = [...pods.values()].filter(p => p.player && inView(p.box)), p = open.find(p => p.player.touched) || ((!isNew || reading()) && open[0]), e = p ? (p.box.getBoundingClientRect().top < 0 ? p.body : p.box) : outOfSight() ? $('p-time') : null, top = e && e.getBoundingClientRect().top;
  holding++; page.style.overflowAnchor = 'none';
  return () => { const by = e ? e.getBoundingClientRect().top - top : 0; if (by) scrollBy({ top: by, behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(() => { if (!--holding) page.style.overflowAnchor = ''; })); };
}
const steady = change => { const settle = holdStill(false); change(); settle(); };
// force: the person asked for something that puts runs in or takes them out. sliding: the slider is being moved, so the page doesn't scroll.
async function drawStack(force, sliding) {
  if (!data || tab !== 'use') { $('sign').hidden = true; return; }
  const settle = force || sliding ? () => {} : holdStill(rowsNow().some(r => !pods.has(keyOf(r))));
  const rows = rowsNow(), off = data.session && !data.stack; $('stack').hidden = $('stackNote').hidden = !rows.length;
  $('walkNone').hidden = !!rows.length; $('walkNone').textContent = onlineNow() ? 'No runs of this chat have come in yet. Only totals that were looked up are known.' : off ? 'The breakdown is off, so there’s nothing to go through. Turn it on in Settings.' : data.recentHidden ? 'The breakdown is off here, so there’s nothing to go through. Turn it on in Settings.' : 'There’s no run to go through yet.';
  const box1 = data.mailbox, on = (data.online || []).filter(p => p.at), at = on.length ? Math.min(...on.map(p => p.at)) : 0; $('stackOnline').hidden = !(at || box1) || !!place || !!picked || !rows.length;
  if (box1) $('stackOnline').textContent = `Chats in the Claude app come in by themselves, a few minutes after each reply, if they have the settings for it. ${box1.error ? `The last try didn’t go through: ${box1.error}` : box1.fetched ? `Last checked ${when(box1.fetched)}.` : 'Not checked yet.'} Voice calls don’t come in.`;
  else if (at) $('stackOnline').textContent = `Chats and calls in the Claude app run online, and this page can’t see them start. Their numbers were looked up ${when(at)}. Anything newer isn’t in yet.`;
  const span = Number($('recentSpan').value), minutes = [5, 10, 20, 30, 60, 120, 360, 1440][span], within = reachOf(rows, (checked || Date.now()) - minutes * 6e4), byKey = new Map(rows.map(r => [keyOf(r), r])), box = $('stack'), still = !force && outOfSight();
  // The newest finished run opens by itself. The page's own command isn't one of them, and neither is
  // what a Claude project did here, unless that's all there is to show.
  // An older one doesn't count when the newest goes on again, and neither does one that was finished before.
  const first = !started, done = rows.filter(r => !isLive(r) && !r.own && !r.online && (first || r.state !== 'quiet') && !added.includes(r) && (!data.session || r.byProject === data.session.byProject)).reduce((a, r) => a && a.end >= r.end ? a : r, undefined), was = newestDone;
  const now = done && done.end > newestEnd && (keyOf(done) !== was || wereLive.has(keyOf(done))) ? keyOf(done) : null; for (const r of rows) if (isLive(r)) wereLive.add(keyOf(r));
  const keys = order(rows.map(keyOf), [...pods.keys()].sort((a, b) => pods.get(a).box.compareDocumentPosition(pods.get(b).box) & 4 ? -1 : 1), shownRuns, k => k === wanted || kept.has(k) || (first && k === now) || !!(pods.get(k) && pods.get(k).player), still), inside = new Set(rows.slice(0, within).map(keyOf));
  if (!still) for (const [k, p] of pods) if (!keys.includes(k)) { foldPod(k); p.box.remove(); pods.delete(k); }
  for (const k of keys) { const r = byKey.get(k); if (pods.has(k)) drawPod(pods.get(k), r || { ...pods.get(k).row, used: null }, inside.has(k)); else podOf(r).box.classList.toggle('within', inside.has(k)); }
  // The marker comes after the last run that the slider takes in.
  reach = reach || make('div', 'reach', make('span')); // While someone reads further down, the order stays as it was, so a run from before that time can stand above one inside it.
  const cut = keys.reduce((n, k, i) => inside.has(k) ? i + 1 : n, 0), hiddenIn = within - keys.filter(k => inside.has(k)).length;
  const back = BACK[span][0], several = /^\d/.test(back);
  put(reach.firstChild, hiddenIn > 0 ? `The last ${back} ${several ? 'go' : 'goes'} on, with ${many(hiddenIn, 'more run')}` : within ? `The last ${back} ${several ? 'go' : 'goes'} back to here` : `Nothing ran in the last ${BACK[span][0]}`);
  const nodes = keys.map(k => pods.get(k).box); nodes.splice(cut, 0, reach); nodes.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
  $('stackNote').textContent = `Newest first. ${within ? `${many(within, 'run')} in the last ${BACK[span][0]}` : `No runs in the last ${BACK[span][0]}`}, as set with the slider under Over time.`;
  const left = rows.filter(r => !pods.has(keyOf(r))).length; $('stackMore').hidden = !left; $('stackMore').textContent = `Show more runs (${num(left)})`; settle();
  const act = now && !first && pods.has(now) && pods.get(now).player && reading() ? 'same' : onDone({ now, on: data.openDone, reading: reading(), first }); if (now) { newestDone = now; newestEnd = done.end; wereLive.delete(now); } started = true; if (act === 'leave') tell(null);
  if (act === 'open' || (unseen && !reading() && pods.has(unseen))) {
    const k = act === 'open' ? now : unseen, free = holdStill(true); showDone(k); free();
    if (!first && pods.get(k).box.getBoundingClientRect().top < 0) pods.get(k).box.scrollIntoView({ block: 'start' });
  } else if (act === 'tell') tell(now); else if (unseen) tell(byKey.has(unseen) ? unseen : null);
  await Promise.all([...pods.values()].map(fillPod));
}
// The one before it folds back into the list, so only the newest stays open.
function showDone(k) { if (!pods.has(k)) return tell(k); for (const x of [...pods.keys()]) if (x !== k) foldPod(x); openPod(k); }
const toPod = k => { const p = pods.get(k); if (p) { p.box.scrollIntoView({ block: 'start' }); p.head.focus({ preventScroll: true }); } };
// Puts a run on the page, wherever it is in the list.
const fetchPod = k => { wanted = k; drawStack(true); wanted = null; };
$('signShow').addEventListener('click', () => { const k = unseen; if (!k) return; fetchPod(k); showDone(k); toPod(k); });
$('signClose').addEventListener('click', () => tell(null));
$('stackMore').addEventListener('click', () => { shownRuns += 2 * MORE; const n = pods.size; drawStack(true); const p = [...$('stack').querySelectorAll('.pod-head')][n]; if (p) p.focus({ preventScroll: true }); });
// Back at the top, what was held back is put in.
addEventListener('scroll', () => { if (tab === 'use' && data && held && !outOfSight()) drawStack(); held = outOfSight(); }, { passive: true }); let held = false;
// From the Log tab: opens a run here, also one that's too old for the stack.
const walkButton = r => { const session = r.id.split(' ')[0], b = button('Go through it step by step', () => {
  const row = { ...r, session, text: r.name, state: r.state }, k = keyOf(row); showTab('use'); if (!rowsNow().some(x => keyOf(x) === k)) added.push(row);
  fetchPod(k); for (const [x, p] of pods) if (x !== k && p.player && !p.player.touched) foldPod(x);
  openPod(k, true); toPod(k);
}); b.classList.add('go-walk'); return b; };
