'use strict';
// The tabs, and what the Your tokens (its right side, Over time), Tools and Settings tabs show.
const TABS = ['use', 'log', 'trim', 'tools', 'settings'], SPANS = [1, 2, 3, 4, 5, 6, 7, 14, 21, 28, 60, 90, 180, 270, 365], NAMED = { 1: '1 day', 7: '1 week', 28: '4 weeks', 90: '3 months', 365: '1 year' };
const EMPTY = { log: 'This tab lists every run, and what Claude did in it.', trim: 'This tab lists what you could cut from the text that loads with every session.', tools: 'This tab checks connectors, repeated rules, skill descriptions and tickets in your project.' };
const store = { get: k => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* private window */ } } };
let tab = TABS.includes(store.get('tab')) ? store.get('tab') : 'use', time = null, range = null, tools = null, keeping = null, fresh = {}, sorting = null;
const big = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : num(n);
const dayName = d => new Date(d + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const button = (text, fn, cls = 'quiet') => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', () => press(b, () => fn(b))); return b; };
const est = () => { const e = make('span', 'est', 'est.'); e.title = 'Estimated: worked out from the logs, not measured directly'; return e; };
const line = (name, value, note) => make('div', 'line', make('div', '', make('div', '', name), ...(note ? [make('small', '', note)] : [])), make('span', '', value));
const inProject = x => `session=${encodeURIComponent(sid())}${x || ''}`, inEdits = x => `session=${encodeURIComponent(eid())}${x || ''}`;

function showTab(t) {
  const opened = t !== tab; tab = t; store.set('tab', t);
  // These tabs have nothing to show before the first session, or for chats that run online.
  const online = onlineNow(), none = data && (online || !data.session) ? EMPTY[t] : null; $('empty').hidden = !none; $('emptyHead').textContent = online ? 'Not available for online chats' : 'No sessions yet';
  $('emptyNote').textContent = !none ? '' : online ? `${none} It reads Claude Code’s logs, and online chats leave none on this computer. Pick a project on this computer above to use it.` : `${none} Send Claude Code a message on this computer, and it fills in when Claude finishes.`;
  for (const x of TABS) { const on = x === t, b = $('tab-' + x); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; $('p-' + x).hidden = !on || !!none; }
  // Step by step stands beside Over time, unless there are no steps to go through.
  const steps = t === 'use' && (online ? rowsNow().length > 0 : !data || !!data.session || rowsNow().length > 0); $('p-walk').hidden = !steps; document.querySelector('main').classList.toggle('side', steps);
  // The days come from this computer's logs. The rest of Over time has something to say without them.
  $('longer').hidden = !data || !data.session || !!online;
  if (trims) total(); load();
  // The page draws the open tab again whenever a number changes, and that mustn't undo a pause.
  if (opened) { if (t === 'use') playOpen(); else for (const p of players) p.stop(); }
}
for (const t of TABS) $('tab-' + t).addEventListener('click', () => { showTab(t); if (t === 'use' && ![...players].some(p => p.isPlaying())) playOpen(); });
document.querySelector('nav').addEventListener('keydown', e => {
  const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!move) return;
  showTab(TABS[(TABS.indexOf(tab) + move + TABS.length) % TABS.length]); $('tab-' + tab).focus();
});
// The days to show: a number of days up to today, which moves on at midnight, or two picked dates.
function datesOf() { if (!range || !range.days) return range; const to = new Date(), from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - range.days + 1); return { from: iso(from), to: iso(to) }; }
let shownDay = iso(new Date()); setInterval(() => { const d = iso(new Date()); if (d !== shownDay && !document.hidden) { shownDay = d; load(); } }, 2e4);
// A tab is read when it's opened, and again after a run or a change.
function stale() { fresh = {}; for (const p of players) p.forget(); load(); }
const load = () => Promise.all([...(tab === 'use' ? [drawStack(), loadPart('time')] : [loadPart(tab)])]);
async function loadPart(tab) {
  const id = sid(), span = datesOf(), mark = id + (tab === 'time' ? JSON.stringify(span) + iso(new Date()) + place + (picked ? 1 : 0) : tab === 'log' ? ` ${place} ${picked} ${iso(new Date())}` : ''); if (((!id || onlineNow()) && tab !== 'settings') || fresh[tab] === (mark || 'none')) return;
  fresh[tab] = mark || 'none';
  try {
    if (tab === 'trim') await drawHabits();
    if (tab === 'log') { const d = await ask(logFrom()); if (fresh.log === mark) { logged = d; drawLog(); } }
    if (tab === 'time') { const d = await ask('/time?' + inProject((picked ? '' : `&wide=1&project=${encodeURIComponent(place)}`) + (span ? `&from=${span.from}&to=${span.to}` : ''))); if (id === sid() && fresh.time === mark) { time = d; time.mark = mark; drawTime(); } }
    if (tab === 'tools') { const by = eid(), d = await ask('/tools?' + inEdits()); if (id === sid() && by === eid()) { tools = { ...d, by }; drawTools(); } }
    if (tab === 'settings') { keeping = await ask('/keeping'); drawKeeping(); }
  } catch (e) { fresh[tab] = ''; problem(e.message); }
}

// Log
let logged = null, logCount = 30; const logOpen = new Set();
// In the order that matters most to the person: what changed comes first.
const logFrom = () => `/log?count=${logCount}&project=${encodeURIComponent(place)}&session=${encodeURIComponent(picked)}`;
const DID = [
  ['changed', n => `changed ${many(n, 'file')}`, 'Files changed'], ['ran', n => `ran ${many(n, 'command')}`, 'Commands run'], ['helpers', n => `sent out ${many(n, 'helper agent')}`, 'Helper agents'],
  ['read', n => `read ${many(n, 'file')}`, 'Files read'], ['web', n => `looked at the web ${n === 1 ? 'once' : `${num(n)} times`}`, 'Web'], ['apps', n => `used connected apps ${n === 1 ? 'once' : `${num(n)} times`}`, 'Connected apps'], ['skills', n => `used ${many(n, 'skill')}`, 'Skills'],
];
function didText(d) {
  const all = DID.filter(([k]) => d[k].count).map(([k, say]) => say(d[k].count)), t = all.length ? all.slice(0, 3).join(', ') : d.searches ? 'searched your files' : 'answered without using any tools';
  return `${t[0].toUpperCase()}${t.slice(1)}${all.length > 3 ? ' and more' : ''}`;
}
function logDetails(r) {
  const out = [];
  for (const [k, , head] of DID) {
    const v = r.did[k]; if (!v.count) continue;
    const item = x => make('li', '', x.name, ...(x.failed ? [make('small', '', ' ended with an error')] : x.times > 1 ? [make('small', '', ` ${num(x.times)} times`)] : []));
    out.push(make('h3', '', head), make('ul', '', ...v.list.map(item))); const more = (k === 'apps' ? 0 : v.count - v.list.length); if (more > 0) out.push(make('p', 'soft', `And ${num(more)} more.`));
  }
  if (r.did.searches) out.push(make('p', 'soft', `Searched your files ${r.did.searches === 1 ? 'once' : `${num(r.did.searches)} times`}.`));
  return [walkButton(r), ...out, make('h3', '', 'Tokens'), ...bars(r), parts(r)];
}
function drawLog() {
  const d = logged, out = []; let day = '';
  $('logNote').textContent = d.turnedOff ? 'The breakdown is off for every session. Turn it on in Settings to see the log.' : `Every Claude Code run ${picked ? 'in this session' : place ? 'in this project' : 'on this computer'}, newest first. Open one to see what was done. Chats in the Claude app run online, so they aren’t here.${d.hidden ? ` ${many(d.hidden, 'session')} with the breakdown turned off ${d.hidden === 1 ? 'isn’t' : 'aren’t'} listed.` : ''}`;
  for (const r of d.list) {
    const on = dateOf(r.at); if (on !== day) { day = on; out.push(make('h2', 'log-day', on === dateOf(Date.now()) ? `Today, ${on}` : on)); }
    const where = [clockOf(r.at), r.project].filter(Boolean).join(', ');
    if (r.kind === 'change') { out.push(make('div', 'line', make('div', '', make('div', '', r.name), make('small', '', `${where}. Changed with Tokens On Trial${r.undone ? `, and undone on ${dateOf(r.undone)}` : ''}.`)), make('span', '', r.saves ? `about ${num(r.saves)} fewer at each start` : ''))); continue; }
    const box = make('details', 'run', make('summary', '', make('b', '', r.name || 'A message without text'), make('span', 'n', `${num(r.total)} tokens`), make('small', '', `${where}. ${r.byProject ? 'Started by a Claude project. ' : ''}${r.working ? 'Still working. ' : ''}${didText(r.did)}.`))), inside = make('div'); box.append(inside);
    const fill = () => { if (box.open && !inside.firstChild) inside.append(...logDetails(r)); };
    box.open = logOpen.has(r.id); fill(); box.addEventListener('toggle', () => { if (box.open) logOpen.add(r.id); else logOpen.delete(r.id); fill(); });
    out.push(box);
  }
  $('logList').replaceChildren(...out); $('logMore').hidden = d.list.length >= d.count;
}
$('logMore').addEventListener('click', () => press($('logMore'), async () => { logCount += 50; logged = await ask(logFrom()); drawLog(); }));

// Over time
$('stops').replaceChildren(...SPANS.map((_, i) => { const o = make('option'); o.value = i; return o; }));
$('ticks').replaceChildren(...SPANS.map(n => make('span', '', NAMED[n] || '·')));
const spanText = () => { const n = SPANS[$('span').value]; $('span').setAttribute('aria-valuetext', NAMED[n] || `${n} days`); return n; };
$('span').addEventListener('input', spanText);
$('span').addEventListener('change', () => { range = { days: spanText() }; load(); });
for (const k of ['from', 'to']) $(k).addEventListener('change', () => { if (!$('from').value || !$('to').value) return; range = { from: $('from').value, to: $('to').value }; if (range.from > range.to) range[k === 'from' ? 'to' : 'from'] = range[k]; load(); });

// The likely reasons for paying for a whole conversation again.
const WHY = {
  break: ['After a break', 'The saved copy had run out.'], model: ['After a change of model', 'Each model keeps its own saved copy.'],
  speed: ['After turning fast mode on or off', 'Each speed keeps its own saved copy.'], other: ['For another reason', 'Most likely the tools or instructions changed.'],
};
const span = ms => { const m = Math.round(ms / 6e4); return m < 60 ? many(m, 'minute') : m < 2880 ? many(Math.round(m / 60), 'hour') : many(Math.round(m / 1440), 'day'); };
const modelName = m => m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^./, c => c.toUpperCase());
const reloadWhy = r => r.why === 'break' ? `A break of ${span(r.gap)}` : r.why === 'model' ? `Changed from ${modelName(r.from)} to ${modelName(r.to)}` : r.why === 'speed' ? 'Fast mode turned on or off' : 'Tools or instructions probably changed';
const colorOf = (d, i) => d.sessions[i].others ? 'others' : 's' + (i + 1);
const sessionName = s => s.others ? `${many(s.others, 'other session')}` : `Session ${s.n}`;
function legend(d) { return d.sessions.map((s, i) => { const e = make('span', '', make('i', colorOf(d, i)), `${sessionName(s)}, ${big(s.tokens)} tokens`); if (s.name) e.title = s.name; return e; }); }
// How much Claude Code counted without saying what it was for.
function unknownText(u, few) {
  const left = u.notChecked, rest = left.sessions || left.tokens ? ` Not checked: ${big(left.tokens)} tokens${left.sessions ? ` in ${many(left.sessions, 'session')}` : ''}, because there is no saved total for them yet.` : '';
  if (u.percent === null) return `Unknown: not checked yet.${rest}`;
  return `Unknown: ${u.tokens ? `${big(u.tokens)} tokens, or ${few(u.percent)}. ${u.says}` : 'none. The logs explain every token Claude Code counted.'}${rest}`;
}
// Where the tokens of these days went, in the same rows as a run.
function drawSpan(d) {
  const r = d.split, more = d.now.tokens - r.total; $('spanParts').hidden = !r.total; if (!r.total) return;
  $('spanParts').replaceChildren(make('h3', 'big', `${num(r.total)} tokens in ${d.days === 1 ? 'this day' : `these ${num(d.days)} days`}`),
    ...(more > 0 ? [make('p', 'soft', `${num(more)} more were counted in these days. Their logs are gone or don’t say what they were for, so they aren’t in the parts below.`)] : []), ...bars(r), parts(r));
}
// What a trim used next to what it saved. Both count every step, or they couldn't be compared.
const tokensOf = n => `${num(n)} ${n === 1 ? 'token' : 'tokens'}`;
function costOf(u) {
  const some = ok => ok ? '' : 'at least ';
  const made = u.make === null ? 'How much it took to make isn’t known.' : u.page ? 'Made on this page, which uses no Claude tokens.' : u.shared ? 'An earlier trim came from the same message or check, and has the tokens of both.' : `Making it took ${some(u.makeWhole)}${tokensOf(u.make)} (measured).`;
  return `${made}${!u.trials ? ' It hasn’t been tested with a trial.' : u.test === null ? ' How much its trial used isn’t known.' : ` Testing it took ${some(u.testWhole)}${tokensOf(u.test)}${u.running ? ' so far' : ''} (measured).`}`;
}
// One plain line on whether it paid off. It says nothing when a missing number could change the answer.
function verdictOf(t, used) {
  const u = t.used, gap = t.savedAtEveryStep - used;
  if (t.savedPerStart <= 0) return 'No saving at the start of a session.';
  if (!t.startsSince) return t.undone ? 'Undone before a session started with it.' : 'No session has started since, so it’s too soon to tell.';
  if (u && u.shared && !u.trials) return 'An earlier trim came from the same message or check, and has the tokens of both.';
  if (used === null) return 'How much it used isn’t known, so we can’t say if it paid off.';
  if (gap < 0) return t.stepsMissing ? 'Some step counts weren’t saved, so we can’t say if it paid off.' : t.undone ? 'It used more than it saved.' : 'It hasn’t saved as much as it used yet.';
  return u.complete ? used ? !gap ? 'It has saved as much as it used.' : 'It has saved more than it used.' : 'It used nothing, so all of it is saved.' : 'Some of what it used isn’t known, so we can’t say if it paid off.';
}
function drawSaving(t) {
  const u = t.used, used = u && (u.make || u.test || u.make === 0 && u.test === 0) ? (u.make || 0) + (u.test || 0) : null, times = `${many(t.startsSince, 'session')} and ${t.stepsMissing ? 'at least ' : ''}${many(t.stepsSince, 'step')}`;
  const p = s => make('p', 'soft', s), right = make('span', 'n', make('b', '', `${t.stepsMissing && t.savedAtEveryStep ? 'at least ' : ''}${num(t.savedAtEveryStep)} saved `, est()), make('small', '', used === null ? 'use not known' : u.shared && !u.trials ? 'counted with another trim' : `${u.complete ? '' : 'at least '}${num(used)} used`));
  return make('details', 'saving', make('summary', 'line', make('div', '', t.what.join('. '), make('small', '', `${dayName(t.date)}${t.undone ? ', undone' : ''}. ${verdictOf(t, used)}`)), right),
    ...(t.savedPerStart > 0 ? [p(`${t.someLess ? 'Up to' : 'About'} ${num(t.savedPerStart)} fewer tokens at every step${t.startsSince ? `, ${t.undone ? 'while it was in place for' : 'over'} ${times}${t.undone ? '' : ' since'}` : ''} (estimated).${t.someLess ? ' Part of it was in a subfolder’s file, which only sessions in that subfolder load, so the others saved less.' : ''}`)] : []),
    ...(u ? [p(costOf(u))] : []), ...(t.openingBefore && t.openingAfter ? [p(`Sessions started with ${num(t.openingBefore)} tokens before and ${num(t.openingAfter)} after (measured, middle value).`)] : []));
}
function drawTime() {
  const d = time, n = d.now, i = SPANS.indexOf(d.days), cost = d.spent, share = cost ? Math.min(100, 100 * d.startupSpent / cost) : 0, today = iso(new Date());
  $('timeFor').textContent = d.sameName ? `${d.project}, every session in the folder of the session you picked. ${d.sameName === 1 ? 'Another folder has' : `${d.sameName} other folders have`} the same name and ${d.sameName === 1 ? 'isn’t' : 'aren’t'} in here` : !d.folders ? `${d.project}, all its sessions on this computer` : !place ? 'Every project on this computer together' : `${d.project}, all its sessions on this computer${d.folders > 1 ? `, in ${d.folders} folders with that name` : ''}`; $('from').value = d.from; $('to').value = d.to; $('from').max = $('to').max = today; $('from').min = d.first || '';
  if (d.to === today && i >= 0) $('span').value = i; spanText();
  $('covers').textContent = `${many(d.days, 'day')}, ${many(n.sessions, 'session')}`;
  drawSpan(d); const none = !n.tokens; $('running').hidden = !d.line.length;
  for (const id of ['types', 'context', 'stops1', 'back', 'fails', 'results', 'looks', 'small', 'files', 'twice', 'daily', 'savings', 'covered']) $(id).hidden = none;
  if (none) { $('share1').replaceChildren(make('h3', 'big', 'Nothing in these days'), make('p', 'soft', d.first ? `The first day with numbers is ${dayName(d.first)}.` : 'No sessions have been counted yet.')); return; }
  const block = (cls, p, text) => { const e = make('div', cls, make('b', '', `${Math.round(p)}%`), est(), make('small', '', text)); e.style.flex = `${Math.max(p, 1)} 1 0`; return e; };
  const stat = (v, t) => make('div', '', make('b', '', v), make('small', '', t));
  const u = n.unknown, few = p => p === null ? 'Not checked' : u.tokens && p < 0.1 ? 'under 0.1%' : `${p}%`;
  const seen = cost && d.looks.cost / cost >= 0.01 ? Math.min(100 - share, 100 * d.looks.cost / cost) : 0;
  $('share1').replaceChildren(make('h3', 'big', cost ? `About ${Math.round(share)}% of your cost was startup content, sent again at every step` : `${big(n.tokens)} tokens used`),
    ...(cost ? [make('div', 'halves', block('startup', share, 'Startup'), block('reread', 100 - share - seen, u.tokens ? 'Used while working, or unknown' : 'Used while working'), ...(seen ? [block('visual', seen, 'Screenshots and browser')] : []))] : []),
    make('div', 'stats', stat(big(n.tokens), 'tokens used'), stat(few(u.percent), 'of tokens unknown')), make('p', 'soft cost', unknownText(u, few)), ...(cost ? [make('p', 'soft cost', 'These are shares of cost. The parts above are shares of tokens, and tokens that are sent again cost much less than new ones.'), about('share1')] : []));
  $('legend').replaceChildren(...legend(d));
  const group = (name, rows, measured) => {
    const all = rows.reduce((a, r) => a + r.by.reduce((x, y) => x + y, 0), 0), whole = d.logged || 1, most = Math.max(...d.before.concat(d.during, d.unknown).map(r => r.by.reduce((x, y) => x + y, 0)));
    return rows.length ? [make('div', 'type-head', make('b', '', name), make('span', '', make('b', '', `${pct(all, whole)} `), ...(measured ? [] : [est()]))), ...rows.map(r => {
      const sum = r.by.reduce((x, y) => x + y, 0), bar = make('div', 'track'); r.by.forEach((v, k) => { if (!v) return; const e = make('i', colorOf(d, k)); e.style.width = `${100 * v / most}%`; e.title = `${sessionName(d.sessions[k])}: ${pct(v, whole)}`; bar.append(e); });
      return make('div', 'size-row', make('span', '', r.name), bar, make('span', 'n', pct(sum, whole)));
    })] : [];
  };
  $('typesList').replaceChildren(make('div', 'legend', ...legend(d)), ...group('Startup', d.before), ...group('Used while working', d.during), ...group('Unknown', d.unknown, true));
  $('contextList').replaceChildren(make('div', 'chart', '')); $('contextList').lastChild.id = 'contextChart';
  const s = d.stops, part = v => pct(v, cost);
  $('stops1List').replaceChildren(line('Whole conversation paid for again', num(s.resent.times), s.resent.times ? `About ${num(s.resent.tokens)} tokens counted as new again (estimated).` : ''), ...(s.resent.reasons.length > 1 ? s.resent.reasons : []).map(r => line(WHY[r.why][0], num(r.times), `${WHY[r.why][1]} About ${num(r.tokens)} tokens.`)),
    line('Conversation shortened to fit', num(s.shortened)), line('Blank reply, then told to continue', num(s.blank)),
    ...(s.resent.list.length ? [make('h3', '', 'Each time, newest first'), folded(s.resent.list, 4, r => line(reloadWhy(r), `${num(r.tokens)} tokens`, `${when(r.at)}, in ${quoted(r.name)}.`))] : []));
  $('backList').replaceChildren(...(d.back.length ? [folded(d.back, 5, b => line(b.name, `${num(b.tokens)} tokens`, `Last used ${when(b.last)}. ${b.saved ? `Cheap to go on with until about ${clockOf(b.saved)}, while the saved copy lasts. After that, all of it counts as new.` : `All of it would count as new. A fresh chat here starts at about ${num(b.startup)} tokens.`}`))] : [make('p', 'soft', 'No conversation here has a known size and price.')]));
  drawFails(d.fails, cost);
  $('resultsList').replaceChildren(...(d.results.list.length ? [make('p', '', `${many(d.results.count, 'long result')} made up ${part(d.results.cost)} of your cost in these days (estimated). The number on the right is each one’s share.`), folded(sizes(d.results.list.map(r => [r.name, r.cost, r]), ([, , r]) => `${num(r.tokens)} tokens${r.again ? `, sent again with ${r.again === 1 ? 'one more step' : `${num(r.again)} more steps`}` : ''}.`, part), 5, e => e)] : [make('p', 'soft', 'No result over 1,000 tokens in these days, or their logs are gone.')]));
  const k = d.looks, j = d.small;
  $('looksList').replaceChildren(...(k.pictures || k.cost ? [make('p', '', `${k.pictures ? `Claude looked at ${many(k.pictures, 'picture')}, about ${num(k.tokens)} tokens the first time.` : 'Claude used a browser without taking pictures.'}${k.cost ? ` With browser text and every re-read, that was ${part(k.cost)} of your cost in these days (estimated).` : ''}`), ...sizes(k.tools.slice(0, 8).map(x => [x.name, x.pictures])), make('p', 'soft cost', 'Frames that Claude looked at from a video count as pictures.')] : [make('p', 'soft', 'Claude didn’t look at any pictures in these days, or their logs are gone.')]));
  const less = x => pct(x.cost - x.cheap, x.cost), WHERE = { helper: 'A helper agent', chat: 'A chat of its own', run: 'Part of a longer chat' };
  $('smallList').replaceChildren(...(j.count ? [make('p', '', `${many(j.count, 'small job')} ran on a big model and made up ${part(j.cost)} of your cost in these days. ${j.apart.count ? `${j.apart.count === j.count ? j.count === 1 ? 'It was' : 'All were' : `${num(j.apart.count)} of them ${j.apart.count === 1 ? 'was' : 'were'}`} a helper agent or a chat of its own, where ${modelName(j.smaller)} would have cost at most ${less(j.apart)} less.` : 'All were part of longer chats, where a switch pays for the whole conversation again, so it may save nothing.'}`),
    folded(j.list, 5, x => line(quoted(x.name), `${num(x.tokens)} tokens`, `${WHERE[x.kind]}, on ${modelName(x.model)}. ${[x.looks ? `Looked things up ${x.looks === 1 ? 'once' : `${num(x.looks)} times`}` : '', x.changes ? `${x.looks ? 'made' : 'Made'} ${many(x.changes, 'edit')}` : ''].filter(Boolean).join(' and ')}. ${modelName(j.smaller)} would have cost at most ${less(x)} less.`)),
    make('p', 'soft cost', `To change it, type /model at the start of a new chat, or ask Claude to use ${modelName(j.smaller).split(' ')[0]} for helper agents that only search. If it happens often, the Trim tab offers a rule for it.`)] : [make('p', 'soft', 'No clear case in these days.')]));
  $('twiceList').replaceChildren(...(d.repeats.count ? [make('p', '', `Claude read ${many(d.repeats.files, 'file')} again ${many(d.repeats.count, 'time')} for nothing. That added ${num(d.repeats.tokens)} tokens, and with every later step it made up ${part(d.repeats.cost)} of your cost in these days (estimated).`), ...sizes(d.repeats.list.map(f => [f.path, f.tokens, f.times]), f => `${f[2] === 1 ? 'Once' : `${num(f[2])} times`} too often`)] : [make('p', 'soft', 'No file was read twice for nothing in these days, or their logs are gone.')]));
  $('filesList').replaceChildren(...(d.files.length ? [...sizes(d.files.map(f => [f.path, f.tokens, f.times, f.most]), f => `Read ${f[2] === 1 ? 'once' : `${num(f[2])} times`}${f[2] > 1 ? `, up to ${num(f[3])} tokens at a time` : ''}`)] : [make('p', 'soft', 'Claude didn’t open any files in these days, or their logs are gone.')]));
  drawDays(d.byDay);
  $('savingsList').replaceChildren(...(d.trims.length ? d.trims.map(drawSaving) : [make('p', 'soft', 'No trims yet. When you make one, this shows what it saved and what it used.')]));
  const gone = d.logsStart && d.byDay.some(x => x.day < d.logsStart);
  $('coveredList').replaceChildren(...[`Tokens are measured, from Claude Code’s own logs on this computer. Work done in Claude’s cloud or on another computer isn’t here.`, `About ${pct(n.startup + n.reread, n.tokens)} of these tokens are startup content and earlier messages, which go along with every step. After the first time, most of them are billed at a much lower rate.`,
    'Shares of cost are worked out from list prices. “est.” means worked out from the logs, not measured directly. The split by type is estimated from the length of the text.',
    u.tokens ? 'The totals include the unknown part. The chart of your tokens adding up doesn’t, because there is no step to put it on.' : '', gone ? `Claude Code has deleted its logs from before ${dayName(d.logsStart)}. Those days count in the totals, but not in the charts, types, restarts or files.` : '', d.older ? `For ${many(d.older, 'of these days', 'of these days')}, part of the total was saved by version 0.9.48 or older, and its logs are gone. Those versions could count some work twice after a change of time zone or a run past midnight, so ${d.older === 1 ? 'that day' : 'those days'} may be too high.` : '', n.unpricedTokens ? `${big(n.unpricedTokens)} tokens came from a model without a known price, so they aren’t in the shares of cost.` : ''].filter(Boolean).map(t => make('p', 'soft', t)));
  charts();
}
// Failed helpers, and requests that were sent again
const WEIGHT = [['again', 'Sent again', 'Already read once, so each counts for a small part of a new token.'], ['fresh', 'New', 'Each counts as one.'], ['saved', 'New, and saved for the next step', 'Saving costs extra, so each counts for a bit more than one, or two if it’s kept for an hour.'], ['written', 'Written by Claude', 'The costliest kind. Each counts for about five.']];
const weighted = w => w.weighted === null ? 'No known price for this model.' : `Weighted: ${num(w.weighted)}.`;
function drawFails(f, whole) {
  const { helpers: h, retries: r } = f, failed = h.count - h.stopped, how = [failed ? `${num(failed)} failed` : '', h.stopped ? `${num(h.stopped)} ${h.stopped === 1 ? 'was' : 'were'} stopped` : ''].filter(Boolean).join(' and ');
  const kinds = WEIGHT.filter(([k]) => h.kinds[k].tokens);
  $('failsList').replaceChildren(...(h.count ? [
    make('p', '', `Claude sent out ${many(h.sent, 'helper agent')}, and ${how} before finishing. ${h.tokens ? `That used ${num(h.tokens)} tokens${whole && h.cost ? `, or ${pct(h.cost, whole)} of your cost in these days` : ''}.` : 'That used no tokens.'}`),
    ...(h.weighted ? [make('p', '', `By price, those tokens were worth ${num(h.weighted)} new ones. That’s the weighted count.`)] : []),
    folded(h.list, 5, x => line(x.name, x.tokens ? `${num(x.tokens)} tokens` : 'no tokens', `From ${quoted(x.chat)}, ${when(x.at)}. ${x.why} ${x.tokens ? weighted(x) : 'It hadn’t done any work yet.'}${x.again ? ` Claude sent the same job out again${x.again.times > 1 ? ` ${num(x.again.times)} times` : ''} for ${num(x.again.tokens)} tokens${x.again.worked ? ', and it finished' : ', and that didn’t finish either'}.` : ''}`)),
    ...(kinds.length ? [make('details', '', make('summary', '', 'How the weighted count works'), make('p', 'soft', 'Not every token costs the same, so a raw count can look worse or better than it was. The weighted count asks how many new tokens would have cost as much, on the same model.'), ...kinds.map(([k, name, note]) => line(name, num(h.kinds[k].weighted), `${num(h.kinds[k].tokens)} tokens. ${note}`)))] : []),
  ] : [make('p', 'soft', h.sent ? `Claude sent out ${many(h.sent, 'helper agent')} in these days, and none of them failed.` : 'No helper agents ran in these days, or their logs are gone.')]),
  ...(h.resumed ? [make('p', 'soft', `${many(h.resumed, 'helper agent')} had a problem but went on afterwards, so nothing was lost.`)] : []),
  make('h3', '', 'Requests sent again'),
  ...(r.times ? [line('Refused, then tried again', num(r.refused), 'Claude’s service was busy or said no. The log shows no tokens for these.'), line('Cut off, then tried again', num(r.dropped), r.dropped ? `Claude may already have read the conversation by then. If so, it used about ${num(r.upTo.tokens)} tokens again. ${weighted(r.upTo)} The log doesn’t say, so it isn’t in the totals above.` : ''), line('Time spent waiting', r.waited < 1000 ? 'under a second' : r.waited < 9e4 ? many(Math.round(r.waited / 1000), 'second') : span(r.waited))] : [make('p', 'soft', 'Claude Code didn’t have to send anything again.')]),
  ...(r.gaveUp ? [line('Stopped with an error', num(r.gaveUp), 'Claude Code showed you these.')] : []), make('p', 'soft cost', 'Retries inside a helper agent aren’t written to the log, so they can’t be counted.'));
}
function charts() {
  if (!time || !time.line.length) return;
  const tick = v => v >= 1e9 ? `${v / 1e9}B` : v >= 1e6 ? `${v / 1e6}M` : v >= 1000 ? `${v / 1000}k` : String(v);
  chart($('runningChart'), time, 1, tick, p => `Step ${p[4]}: ${num(p[1])} tokens so far`);
  if ($('context').open) chart($('contextChart'), time, 2, tick, p => `Step ${p[4]}: ${num(p[2])} tokens sent`);
}
const MARKS = ['', 'session started', 'sent again in full', 'shortened to fit'];
const svg = (tag, a, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in a) e.setAttribute(k, a[k]); e.append(...kids); return e; };
const nice = v => { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= v); };
function chart(box, d, k, tick, say) {
  const w = box.clientWidth, h = 230, l = 52, b = 24, pts = d.line; if (!w) return;
  const step = nice(Math.max(...pts.map(p => p[k])) / 4) || 1, top = step * Math.max(1, Math.ceil(Math.max(...pts.map(p => p[k])) / step - 1e-9));
  const x = i => l + (w - l - 8) * (pts.length > 1 ? i / (pts.length - 1) : .5), y = v => 10 + (h - b - 10) * (1 - v / top), g = svg('svg', { width: w, height: h, role: 'img', 'aria-label': k === 1 ? `Tokens adding up, to ${num(pts[pts.length - 1][1])}` : 'Tokens sent with each step' });
  for (let v = 0; v <= top + step / 2; v += step) g.append(svg('line', { x1: l, x2: w - 8, y1: y(v), y2: y(v), class: 'grid' }), svg('text', { x: l - 8, y: y(v) + 4, 'text-anchor': 'end' }, tick(+v.toPrecision(6))));
  const parts = []; pts.forEach((p, i) => { if (!i || p[3] === 1 || p[0] !== pts[i - 1][0]) parts.push([p[0], []]); parts[parts.length - 1][1].push(i); });
  for (const [c, ids] of parts) {
    g.append(svg('path', { d: ids.map((i, n) => `${n ? 'L' : 'M'}${x(i).toFixed(1)} ${y(pts[i][k]).toFixed(1)}`).join(''), class: 'line-' + colorOf(d, c) }));
    const from = x(ids[0]), to = x(ids[ids.length - 1]), s = d.sessions[c]; if (to - from > (s.others ? 9999 : 22)) g.append(svg('text', { x: (from + to) / 2, y: h - 5, 'text-anchor': 'middle' }, to - from > 76 ? sessionName(s) : String(s.n)));
  }
  pts.forEach((p, i) => { if (p[3]) g.append(svg('circle', { cx: x(i), cy: y(p[k]), r: 4, class: 'dot-' + colorOf(d, p[0]) })); });
  const mark = svg('line', { y1: 10, y2: h - b, class: 'cross' }), tip = make('div', 'tip'); mark.style.display = 'none'; tip.hidden = true; g.append(mark);
  const show = e => {
    const r = g.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - r.left - l) / (w - l - 8) * (pts.length - 1)))), p = pts[i];
    mark.style.display = ''; mark.setAttribute('x1', x(i)); mark.setAttribute('x2', x(i)); tip.hidden = false; tip.textContent = `${sessionName(d.sessions[p[0]])}. ${say(p)}${p[3] ? `, ${MARKS[p[3]]}` : ''}`;
    tip.style.left = `${Math.max(0, Math.min(w - tip.offsetWidth, x(i) - tip.offsetWidth / 2))}px`;
  };
  g.addEventListener('pointermove', show); g.addEventListener('pointerdown', show); g.addEventListener('pointerleave', () => { tip.hidden = true; mark.style.display = 'none'; });
  box.replaceChildren(g, tip);
}
$('context').addEventListener('toggle', charts);
let wide = 0; new ResizeObserver(() => { const w = $('runningChart').clientWidth; if (w && w !== wide) { wide = w; charts(); } }).observe(document.querySelector('main'));

// Tools
const command = (text, about) => { const c = make('code', '', text); return make('div', 'command', make('span', '', about), make('div', 'row', c, button('Copy', async b => { await navigator.clipboard.writeText(text); toast('Copied. Paste it into Claude Code.'); }))); };
function folded(list, first, draw) { const box = make('div', '', ...list.slice(0, first).map(draw)); if (list.length > first) { const b = button(`Show all ${num(list.length)}`, () => box.replaceChildren(...list.map(draw))); box.append(b); } return box; }
// When Claude was refused more often with one text, the note says the costs can't be compared.
function trialCost({ per, costNote }) {
  if (!per || !per.old || !per.new) return [];
  if (/can’t be compared/.test(costNote)) return [line('Cost of the runs', 'can’t be compared', costNote.replace(/(can’t be compared\.).*/s, '$1'))];
  return [line('Cost of the runs with the new text', per.new === per.old ? 'the same' : `${pct(Math.abs(per.new - per.old), per.old)} ${per.new < per.old ? 'less' : 'more'}`, 'Runs vary a lot, so a gap isn’t proof of a saving or of a loss.')];
}
function drawTools() {
  const t = tools; $('toolsFor').textContent = t.noFolder ? `${t.project} has no project folder, so there’s nothing to show here.` : t.missing ? `The folder of ${t.project} isn’t on this computer any more.` : `For ${t.project}${place || picked ? '' : '. Pick another project at the top to see its tools'}`;
  for (const s of document.querySelectorAll('#p-tools section')) s.hidden = !!t.missing; if (t.missing) return;
  $('connectors').replaceChildren(t.connectors.length ? folded(t.connectors, 6, c => line(c.name, `about ${num(c.tokens)} tokens`, `${c.calls ? `Used ${c.calls === 1 ? 'once' : `${num(c.calls)} times`}, last on ${dayName(c.lastUsed)}` : 'Never used'}${c.loaded ? `. Loaded in ${many(c.loaded, 'session')}` : ''}${c.starting ? `, and was still starting when ${many(c.starting, 'short session')} ended` : ''}.${c.off ? ' Switched off, so new sessions won’t load it.' : c.calls ? '' : !c.now ? ' It didn’t load in the newest session.' : c.here ? (!c.enough ? ' It’s suggested as a trim after 5 sessions.' : ' You can switch it off in the Trim tab.') : c.app ? ' Looks like part of the Claude app itself.' : c.viaApp ? ' It comes through the Claude app, so it can only be disconnected there, for every project.' : ' To switch it off, type /mcp in Claude Code in a terminal and pick it.'}${c.late ? ' It joins after the first reply, so it isn’t part of the startup size.' : ''}${c.about ? ` Its own words: “${c.about}”` : ''}`)) : make('p', 'soft', 'No connectors load in this project.'));
  const r = t.repeats;
  $('repeats').replaceChildren(...(r.list.length ? [make('p', 'soft', `These rules are written more than once, word for word, and cost about ${num(r.tokens)} tokens at each start.`), folded(r.list, 3, x => make('div', 'pair', make('q', '', x.text), make('small', '', `Keep: ${x.keep.file}, line ${x.keep.line}`), make('small', '', `Repeated: ${x.repeat.file}, line ${x.repeat.line}, about ${num(x.tokens)} tokens`), ...(x.inTrim ? [] : [make('small', '', `Can’t be cut in the Trim tab${x.sameReach ? '' : ', because the two copies don’t reach the same people or projects'}.`)]))), ...(r.list.some(x => x.inTrim) ? [button('Cut repeats in the Trim tab', toRepeats)] : []), ...(r.list.some(x => !x.inTrim) ? [command('/tokens-on-trial:duplicate-finder', 'For the ones the Trim tab can’t cut, run this in Claude Code. It asks which copy to keep.')] : [])] : [make('p', 'soft', 'No rule is written twice, word for word.')]));
  $('skills').replaceChildren(...(t.skills.length ? [folded(t.skills, 5, s => { const e = make('details', '', make('summary', 'line', make('span', '', s.name), make('span', '', `about ${num(s.tokens)} tokens`)), make('p', 'soft', s.about || 'No description.'), make('small', '', `${s.scope === 'personal' ? 'Yours, in every project' : 'In this project'}. Used ${s.used === 1 ? 'once' : `${num(s.used)} times`}.`)); e.lastChild.classList.add('last'); return e; }),
    command(`/tokens-on-trial:description-tuner ${t.skills[0].name}`, 'To make one shorter and test that Claude still picks the right skill, run this in Claude Code. The test needs helper agents, so it can’t run from this page.')] : [make('p', 'soft', 'No skill of yours loads its description here.')]));
  $('skillsNote').textContent = t.overLimit ? 'Claude Code limits how much room this list gets, and yours is over the limit. It already leaves some descriptions out, so a shorter one makes room for another but may save nothing.' : 'Each one loads in every session, so shorter is cheaper. Open one to read it.';
  drawTickets();
  const tr = t.trials;
  $('trials').replaceChildren(...tr.runs.map(x => x.verdict ? make('details', '', make('summary', 'line', make('span', '', x.what.join('. ')), make('span', '', x.verdict)), ...x.tasks.map(k => line(k.task, `old ${k.old} of ${k.runs}, new ${k.new} of ${k.runs}`, 'Runs that passed every check')), ...trialCost(x)) : line(x.what.join('. '), `${x.finished} of ${x.of} runs done`)),
    ...(tr.runs.length ? [] : [make('p', '', 'No trial has been run in this project yet.')]), tr.canTest ? command(`/tokens-on-trial:trial-runner ${tr.canTest.id}`, `To test “${tr.canTest.what.join('. ')}”, run this in Claude Code. Claude has to write jobs that fit the trim, and it asks before spending your tokens, so it can’t start from this page.`) : make('p', 'soft', 'Make a trim first. Then this shows how to test it.'));
}
const PLACE = { current: 'Current', backlog: 'Backlog', finished: 'Finished' };
const chooser = (value, label, fn) => { const s = make('select'); s.setAttribute('aria-label', label); for (const k in PLACE) { const o = make('option', '', PLACE[k]); o.value = k; s.append(o); } s.value = value; s.addEventListener('change', () => fn(s)); return s; };
function drawTickets() {
  const t = tools.tickets, by = tools.by, box = $('tickets');
  if (t.sorted) {
    const f = t.sorted.files, move = x => make('div', 'line pickable', make('span', '', x.title), chooser(x.place, `Where ${x.id} goes`, s => press(s, async () => { try { await ask('/tickets/move', { session: by, ticket: x.id, to: s.value }); toast(`Moved to ${PLACE[s.value].toLowerCase()}. You can undo it in the Trim tab.`); } finally { stale(); suggestions().catch(() => {}); } })));
    box.replaceChildren(make('p', 'soft', `Claude reads only the current file, about ${num(f.current.tokens)} tokens. The rest is opened when it’s needed.`), ...(t.sorted.problems.length ? [make('p', '', `Something is off: ${t.sorted.problems.join('; ')}.`)] : []),
      ...Object.keys(PLACE).map(k => { const list = t.sorted.list.filter(x => x.place === k), e = make('details', '', make('summary', 'line', make('span', '', PLACE[k]), make('span', '', `${many(f[k].tickets, 'ticket')}, about ${num(f[k].tokens)} tokens`)), folded(list, 30, move)); e.open = k === 'current'; return e; }));
    return;
  }
  if (!t.files.length) { sorting = null; return box.replaceChildren(make('p', 'soft', 'No long ticket file was found in this project. Tickets in an online tracker or a sheet stay where they are.')); }
  if (sorting && !t.files.some(f => f.id === sorting.id)) sorting = null;
  box.replaceChildren(make('p', 'soft', 'Split a long ticket file into current, backlog and finished, so Claude reads only what you’re working on.'),
    ...t.files.map(f => make('div', 'line', make('div', '', make('div', '', f.file), make('small', '', `${many(f.tickets, 'ticket')}, about ${num(f.tokens)} tokens if read in full`)), sorting && sorting.id === f.id ? make('span', '', '') : button('Sort it', async () => { const { project } = tools; sorting = { ...await ask(`/tickets?session=${encodeURIComponent(by)}&file=${f.id}`), states: {}, by, project }; drawTickets(); }))), ...(sorting ? sorter() : []));
}
function sorter() {
  const s = sorting, at = x => s.states[x.id] || x.state, count = k => s.list.filter(x => at(x) === k).length, sum = make('p', '', ''), say = () => { sum.textContent = `${count('current')} current, ${count('backlog')} backlog, ${count('finished')} finished`; }; say();
  const unclear = s.list.filter(x => x.unclear).length;
  return [make('div', 'sorter', make('h3', '', `Where each ticket in ${s.file} goes`), make('p', 'soft', `These are guesses from each ticket’s status and tick boxes, so check them.${unclear ? ` ${many(unclear, 'ticket')} had no clear status and would go to the backlog.` : ''}`), sum,
    folded(s.list, 12, x => make('div', 'line pickable', make('div', '', make('div', '', x.title), make('small', '', x.why)), chooser(at(x), `Where ${x.id} goes`, e => { s.states[x.id] = e.value; say(); }))),
    make('div', 'row', button('Review the split', async () => {
      const body = { session: s.by, file: s.id, states: { ...s.states } }, p = await ask('/tickets/preview', body);
      review = { done: async () => { await ask('/tickets/apply', { ...body, code: p.code }); sorting = null; return 'Done. The tickets are sorted. You can undo it in the Trim tab.'; } };
      showEdit('Check the split', `${inFolder(s)}Every ticket is copied word for word. Claude would read about ${num(p.size.current)} tokens of current tickets instead of ${num(p.was)}.${p.readers.length ? ` The old file stays too, because ${p.readers.slice(0, 3).join(', ')} reads it.` : ''}`, p.files, 'Split the file');
    }, ''), button('Cancel', () => { sorting = null; drawTickets(); })))];
}

// Time zone
const COMMON = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'UTC', 'Europe/London', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'];
const placeOf = z => z.split('/').slice(z.includes('/') ? 1 : 0).reverse().join(', ').replace(/_/g, ' ');
const zoneName = (z, style) => new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: style }).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value;
function drawZone(zone) {
  const box = $('zone'), opt = (v, t) => { const o = make('option', '', t); o.value = v; return o; }, group = (name, list) => { const g = make('optgroup', '', ...list); g.label = name; return g; };
  if (!box.options.length) {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone, areas = {};
    for (const z of Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []) if (z.includes('/')) (areas[z.split('/')[0]] = areas[z.split('/')[0]] || []).push(opt(z, `${placeOf(z)} (${zoneName(z, 'shortOffset')})`));
    box.append(opt('', `This computer’s time (${placeOf(own)})`), group('Common', COMMON.map(z => opt(z, z === 'UTC' ? 'UTC' : `${zoneName(z, 'longGeneric')} (${placeOf(z)})`))), ...Object.keys(areas).map(a => group(a, areas[a])));
  }
  if (zone && ![...box.options].some(o => o.value === zone)) box.append(opt(zone, placeOf(zone)));
  if (document.activeElement !== box) box.value = zone || '';
  $('zoneNow').textContent = `It’s ${fullTime(Date.now())} now.`;
}
$('zone').addEventListener('change', async e => { try { await ask('/zone', { zone: e.target.value || null }); } catch (x) { problem(x.message); } e.target.blur(); await refresh(true); });

// Other limits, tried on past sessions
const LIMIT = {
  idle: ['Shorten a chat you’ve left alone', 'Claude Code sums up a long chat after about an hour without you, so coming back doesn’t reload all of it. The summary drops some detail.', v => `From ${num(v)} tokens`],
  long: ['Shorten long chats sooner', 'Claude Code sums up a chat when it reaches this size, so later steps send less. Expect more pauses, and some files read again.', v => `At ${num(v)} tokens`],
  helpers: ['Run fewer helper agents at once', 'Above this number Claude can’t start another helper until one finishes, so work takes longer. Nobody has measured what this saves, so there’s no figure.', v => `At most ${num(v)}`],
};
async function drawReplay() {
  const id = eid(); if (!id || !$('replay').open) return; let r; try { r = await ask('/replay?' + inEdits()); } catch (e) { return problem(e.message); }
  if (id !== eid() || r.none) return;
  const change = (l, value, name) => async () => {
    const body = { session: id, id: l.id, value }, p = await ask('/limits/preview', body); review = { done: async () => { await ask('/limits/apply', { ...body, code: p.code }); drawReplay(); return 'Done. New sessions in this project use it. You can undo this under “Changes you made”.'; } };
    showEdit(name, inFolder(r) + 'This changes one of Claude Code’s own settings, for this project only and just for you.', p.files, 'Use this setting');
  };
  const say = o => o.saves === undefined ? '' : !o.times ? 'No difference in these days.' : o.saves > 0.005 ? `At most ${pct(o.saves, r.cost)} less, with ${many(o.times, 'more summary').replace(/summarys$/, 'summaries')}.` : `No saving. The ${o.times === 1 ? 'summary' : 'summaries'} would have cost as much or more.`;
  $('replayList').replaceChildren(make('p', '', `Worked out from ${many(r.sessions, 'session')} here in the last ${r.days} days. Each figure is a share of what they cost.`), ...r.limits.map(l => {
    const [title, note, name] = LIMIT[l.id], now = l.now === null ? 'the size Claude Code picks for your model' : name(l.now).replace(/^./, c => c.toLowerCase());
    return make('div', 'limit', make('h3', '', title), make('p', 'soft', `${note} Now: ${now}.${l.id === 'helpers' ? ` The most you had at once was ${num(r.mostHelpers)}.` : ''}${l.note ? ` ${l.note}` : ''}`),
      ...l.options.map(o => make('div', 'option', make('span', '', name(o.value)), ...(say(o) ? [make('small', '', say(o))] : []), o.value === l.now ? make('span', 'soft', 'In use') : button('Use this', change(l, o.value, `${title}?`)))),
      ...(l.leftOut ? [make('p', 'soft', `Left out: ${l.leftOut.map(num).join(' and ')}. A chat here opens at about ${num(r.opening)} tokens, so a limit that small would sum it up again and again.`)] : []),
      ...(l.here ? [make('div', 'option', make('span', '', 'Back to the usual'), button('Go back', change(l, null, 'Go back to the usual?')))] : []));
  }), make('p', 'soft', `After a summary, about ${num(r.keeps)} tokens stay on top of startup (${r.measured ? 'measured in this project' : 'a guess, as no chat here has been shortened yet'}).`));
}
$('replay').addEventListener('toggle', drawReplay);

// Habits, and a rule for the ones a rule can help
async function drawHabits() {
  const id = eid(); if (!id || tab !== 'trim') return; let r; try { r = await ask('/habits?' + inEdits()); } catch (e) { return problem(e.message); }
  if (id !== eid()) return;
  const add = h => async () => {
    const body = { session: id, ids: [h.id] }, p = await ask('/habits/preview', body); review = { done: async () => { await ask('/habits/apply', { ...body, code: p.code }); drawHabits(); return 'Rule added. New sessions in this project read it. You can undo this under “Changes you made”.'; } };
    showEdit('Add this rule?', `${inFolder(r)}Claude reads this file in every session here, and so does anyone else who works on the project. The rule adds about ${num(p.adds)} tokens to each session.`, p.files, 'Add the rule');
  };
  $('habits').hidden = false;
  $('habitList').replaceChildren(...(r.list.length ? r.list.map(h => make('div', 'habit', make('div', 'line', make('b', '', h.title), make('span', 'n', `${pct(h.cost, r.spent)} of your cost`)), make('p', '', `${h.found}${h.saves !== null ? ` At most ${pct(h.saves, r.spent)} of your cost could have been saved.` : ''}`), make('p', 'soft', h.tip),
    ...(h.already ? [make('p', 'soft', `A rule for this is in ${h.already}.`)] : h.rule && !r.missing ? [button('See the rule', add(h))] : []))) : [make('p', 'soft', `Nothing stands out in the last ${r.days} days.`)]));
}

// History settings
const megabytes = n => n < 1e4 ? 'under 0.01 MB' : `about ${(n / 1e6).toFixed(n < 1e5 ? 2 : n < 1e7 ? 1 : 0)} MB`;
const clock = t => new Date(`2026-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const WHOLE = 'Give a whole number of days, or 0 to stop saving.', daysIn = () => { const v = $('keepDays').value, n = Number(v); return v !== '' && Number.isInteger(n) && n >= 0 ? n : null; };
function sizeNote() { const n = daysIn(); $('keepSize').textContent = n === null ? WHOLE : n ? `${many(n, 'day')} takes ${megabytes(n * keeping.perDay)} (${keeping.how}).` : 'Nothing new would be saved.'; }
function drawKeeping() {
  const k = keeping; if (document.activeElement !== $('keepDays')) $('keepDays').value = k.days; $('collectAt').value = k.at || ''; $('collectOff').hidden = !k.at;
  $('keepNote').textContent = `Claude Code deletes its own logs after a while. A small daily summary stays on this computer, with numbers only. ${k.daysSaved ? `${many(k.daysSaved, 'day')} saved so far, ${k.saved}.` : 'Nothing is saved yet.'}`;
  $('collectNote').textContent = k.at ? `Every day at ${clock(k.at)}, or the next chance if the computer is off.` : 'Off. It’s collected when a Claude Code session starts, at most twice a day.'; sizeNote(); drawCopies();
}
const confirmed = (title, note, label, fn) => { review = { done: fn }; showEdit(title, note, [], label); };
function drawCopies() {
  const c = keeping.copies; if (document.activeElement !== $('copyDays')) $('copyDays').value = c.days || '';
  $('copyNote').textContent = c.count ? `${many(c.count, 'change or trial', 'changes or trials')} saved, ${c.saved}.` : 'None saved right now.'; $('copyDelete').hidden = !c.count;
}
const gone = n => `This deletes the saved files of ${many(n, 'change or trial', 'changes or trials')}. Those changes can’t be undone afterwards. The files you use now stay as they are.`;
$('copySave').addEventListener('click', () => press($('copySave'), async () => {
  const days = $('copyDays').value === '' ? null : Number($('copyDays').value), say = days ? `Saved. Originals are deleted after ${many(days, 'day')}.` : 'Saved. Originals stay until you delete them.';
  const r = await ask('/copies', { days }); if (r.wouldDelete) return confirmed('Delete older originals?', gone(r.wouldDelete), 'Delete them', async () => { keeping = await ask('/copies', { days, sure: r.wouldDelete }); drawKeeping(); return say; });
  keeping = r; drawKeeping(); toast(say);
}));
$('copyDelete').addEventListener('click', () => press($('copyDelete'), async () => {
  const r = await ask('/copies/delete', {}); if (!r.wouldDelete) { keeping = r; return drawKeeping(); }
  confirmed('Delete saved originals?', gone(r.wouldDelete), 'Delete them', async () => { keeping = await ask('/copies/delete', { sure: r.wouldDelete }); drawKeeping(); return 'The saved originals are gone.'; });
}));
$('keepDays').addEventListener('input', sizeNote);
$('keepSave').addEventListener('click', () => press($('keepSave'), async () => {
  // An empty box isn't a zero, which would turn saving off.
  const days = daysIn(); if (days === null) throw new Error(WHOLE);
  const set = async sure => { keeping = await ask('/keep', { days, sure }); drawKeeping(); return days ? `Saved. ${many(days, 'day')} will be kept.` : 'Saving is off. Days already saved are still there.'; };
  const r = await ask('/keep', { days }); if (r.wouldDelete) return confirmed('Delete older days?', `Keeping ${many(days, 'day')} deletes ${many(r.wouldDelete, 'saved day')} for good. They can’t be worked out again.`, 'Delete them', () => set(r.wouldDelete));
  keeping = r; drawKeeping(); toast(days ? `Saved. ${many(days, 'day')} will be kept.` : 'Saving is off. Days already saved are still there.');
}));
$('collectSave').addEventListener('click', () => press($('collectSave'), async () => {
  const at = $('collectAt').value; if (!at) throw new Error('Pick a time first.'); const r = await ask('/collect', { at });
  confirmed('Add a daily job?', `This adds one job to this computer’s own scheduler (${r.creates}). It runs every day at ${clock(r.at)}, collects the numbers and uses no Claude tokens. Turn it off here before you remove the plugin.`, 'Add it', async () => { keeping = await ask('/collect', { at, sure: true }); drawKeeping(); return `Done. The numbers are collected every day at ${clock(at)}.`; });
}));
$('collectOff').addEventListener('click', () => press($('collectOff'), async () => { keeping = await ask('/collect', { at: null }); drawKeeping(); toast('The daily job is gone.'); }));
