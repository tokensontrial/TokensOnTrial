'use strict';
// Shows whether the program behind this page is on, and the settings that start,
// stop and time it.
const WAITS = [30, 60, 240, 480], isLiveOn = () => !data || !data.live || data.live.on;
let byYou = false, swapped = 0, icons = null, iconNow = '';
const spanOf = n => n % 60 ? many(n, 'minute') : many(n / 60, 'hour');

// The icon in the browser tab gets a red dot while the program is on. Both
// pictures are kept here, because nothing can be fetched once it has stopped.
fetch('tot-icon.svg').then(r => r.text()).then(t => {
  const as = s => 'data:image/svg+xml,' + encodeURIComponent(s);
  icons = { off: as(t), on: as(t.replace(/<\/svg>\s*$/, '<circle cx="98" cy="30" r="25" fill="#e5232b" stroke="#fff" stroke-width="7"/></svg>')) }; drawPower();
}).catch(() => { /* the usual icon stays */ });

function drawPower() {
  const on = !!data && !stopped, live = isLiveOn(), waiting = !!(stopped && stopped.paused);
  $('power').hidden = !data && !waiting; $('power').classList.toggle('on', on);
  const say = !on ? 'Stopped' : live ? 'Live' : 'On, not live'; if ($('powerText').textContent !== say) $('powerText').textContent = say;
  $('p-settings').inert = !!stopped;
  if (waiting === $('start').hidden) swapped = Date.now();
  $('stop').hidden = !on; $('start').hidden = $('off').hidden = !waiting; $('check').hidden = !on || live;
  const icon = icons && icons[on ? 'on' : 'off']; if (icon && icon !== iconNow) { iconNow = icon; document.querySelector('link[rel=icon]').href = icon; }
}
// The buttons change places, so the second click of a double-click is for none of them.
const justSwapped = () => Date.now() - swapped < 700, quietly = () => { $('toast').hidden = true; };
$('stop').addEventListener('click', () => justSwapped() || press($('stop'), async () => {
  const { stopped: paused } = await ask('/pause', {}); byYou = true; stopped = { paused }; quietly(); if (noCheck()) toast('Claude’s check was stopped too.'); problem(stopText()); $('start').focus();
}));
$('start').addEventListener('click', () => justSwapped() || press($('start'), async () => {
  await ask('/start', {}); $('start').disabled = false; toast('Started. Reading the logs.'); problem(data ? '' : 'Started. Reading the logs.'); if (data) $('stop').focus();
  // A read from before the stop can still be on its way.
  while (busy) await new Promise(r => setTimeout(r, 50));
  if (await refresh(true, true)) { toast('Started. The numbers are up to date.'); if (document.activeElement === document.body) $('stop').focus(); }
}));
$('off').addEventListener('click', () => justSwapped() || press($('off'), async () => {
  await ask('/stop', {}); byYou = true; stopped = { from: Date.now(), to: Date.now() }; quietly(); problem(stopText());
}));
$('check').addEventListener('click', () => press($('check'), async () => {
  // A check that's already going on may have read the logs before the press.
  const slow = setTimeout(() => toast('Still reading the logs. This can take a while when there are many.'), 8000);
  try { while (busy) await new Promise(r => setTimeout(r, 50)); if (await refresh(true, true)) { stale(); toast('Checked. These are the newest numbers.'); } } finally { clearTimeout(slow); }
}));

// A box that's being filled in keeps what was typed, unless the saved value changed.
const putIn = (id, v) => { const e = $(id), t = String(v); if (e.dataset.saved !== t) { e.dataset.saved = t; e.value = t; } };
function drawLive(l) {
  $('live').checked = l.on;
  const i = WAITS.reduce((best, w, n) => Math.abs(w - l.wait) < Math.abs(WAITS[best] - l.wait) ? n : best, 0);
  putIn('waitMinutes', l.wait); if ($('wait').dataset.saved !== String(l.wait)) { $('wait').dataset.saved = l.wait; $('wait').value = i; }
  $('wait').setAttribute('aria-valuetext', spanOf(l.wait));
  $('waitNote').textContent = l.on ? `Used only while Live is off. It’s set to ${spanOf(l.wait)}.` : `It turns itself off ${spanOf(l.wait)} after you last used the page. Leaving the page open doesn’t count as using it.`;
  putIn('hoursFrom', l.hours ? l.hours.from : ''); putIn('hoursTo', l.hours ? l.hours.to : ''); $('hoursOff').hidden = !l.hours;
  $('hoursNote').textContent = !l.hours ? 'Off. Pick when it turns on and when it turns off.' : l.on ? `On at ${clock(l.hours.from)} and off at ${clock(l.hours.to)}, every day. Closing the page pauses it, also during those hours. Opened outside them, it stays on until you close the page, or until ${clock(l.hours.to)}. If the computer restarts during them, you may have to open the page yourself.` : `Waiting. It works only while Live is on.`;
}
async function setLive(v, say) { data.live = await ask('/live', v); drawLive(data.live); drawPower(); toast(say(data.live)); }
$('live').addEventListener('change', e => press(e.target, async () => {
  try { await setLive({ on: e.target.checked }, l => l.on ? 'Live is on. It pauses when you close the page or press Stop.' : 'Live is off. Press “Check the stats” at the top for new numbers.'); } finally { $('live').checked = data.live.on; }
  if (data.live.on) refresh(true);
}));
const saved = l => `Saved. It turns itself off after ${spanOf(l.wait)}${l.on ? ' when Live is off' : ''}.`;
$('waitTicks').replaceChildren(...WAITS.map(w => make('span', '', w < 60 ? `${w} min` : `${w / 60} hr`)));
// A click counts too, because one on the spot where the slider already stands isn't a change.
let sliding = false;
async function slide() {
  if (sliding) return; sliding = true; const at = () => WAITS[$('wait').value];
  try {
    // The slider can move on while a save is going on, and its last place is what counts.
    while (at() !== data.live.wait) { const wait = at(), l = await ask('/live', { wait }); data.live = l; if (at() === wait) { drawLive(l); toast(saved(l)); } }
  } catch (x) { toast(x.message); $('wait').dataset.saved = ''; drawLive(data.live); }
  sliding = false;
}
$('wait').addEventListener('change', slide); $('wait').addEventListener('click', slide);
// Times that weren't agreed to don't stay in their boxes.
let hoursShown = false;
$('dialog').addEventListener('close', () => { if (!data || !hoursShown) return; hoursShown = false; $('hoursFrom').dataset.saved = $('hoursTo').dataset.saved = '?'; drawLive(data.live); });
$('waitSave').addEventListener('click', () => press($('waitSave'), async () => {
  const wait = Number($('waitMinutes').value); if (!Number.isInteger(wait) || wait < 1 || wait > 10080) throw new Error('Give a whole number of minutes, from 1 to 10,080, which is a week.');
  await setLive({ wait }, saved);
}));
$('hoursSave').addEventListener('click', () => press($('hoursSave'), async () => {
  const hours = { from: $('hoursFrom').value, to: $('hoursTo').value }; if (!hours.from || !hours.to) throw new Error('Pick both times first.');
  const r = await ask('/hours', { hours }); hoursShown = true;
  confirmed('Turn it on and off by the clock?', `This adds one job to this computer’s own scheduler (${r.creates}). It turns the program on every day at ${clock(r.from)}. The program turns itself off at ${clock(r.to)}, or pauses earlier when you close the page. No browser window opens, and it uses no Claude tokens. Turn it off here before you remove the plugin.`, 'Add it', async () => {
    // A refused change can also take the old hours away, so the page asks again.
    try { data.live = await ask('/hours', { hours, sure: true }); } catch (e) { refresh(true); throw e; }
    drawLive(data.live); return `Done. It’s on from ${clock(hours.from)} to ${clock(hours.to)}.${data.live.on ? '' : ' It starts working when you turn Live on.'}`;
  });
}));
$('hoursOff').addEventListener('click', () => press($('hoursOff'), async () => { data.live = await ask('/hours', { hours: null }); drawLive(data.live); toast('The hours are gone. It no longer turns on by itself.'); }));

// The plan's own limits. Claude Code gives them to its status line only.
function drawPlan(p) {
  const l = [['5 hours', p.five], ['This week', p.week]].filter(x => x[1]);
  $('plan').hidden = !p.on || !!onlineNow();
  const text = JSON.stringify([p, ZONE, Math.floor(Date.now() / 6e4)]); if ($('planList').dataset.now === text) return; $('planList').dataset.now = text;
  $('planList').replaceChildren(...(l.length ? l.map(([name, x]) => {
    const left = make('div', 'meter', make('i', '')); left.firstChild.style.width = `${x.over ? 0 : x.used}%`; left.setAttribute('aria-hidden', 'true');
    return make('div', 'limit', make('div', 'line', make('b', '', name), make('b', '', x.over ? 'Started over' : `${x.used > 0 && x.used < 1 ? 'under 1' : Math.round(x.used)}% used`)), left, make('small', '', x.over ? `It started over on ${fullTime(x.resets)}. The new number comes with your next reply in Claude Code.` : `Starts over on ${fullTime(x.resets)}. From ${when(x.at)}.`));
  }) : [make('p', 'soft', 'No numbers yet. They come after Claude’s next reply in Claude Code in a terminal, on a Pro, Max or Ultra plan.')]));
  $('planOn').checked = p.on; $('planOn').disabled = p.other;
  $('planNote').textContent = p.other ? 'You already have a status line of your own in Claude Code. Only that line is told the limits, and there can be only one, so yours is left alone.' : p.on ? 'On. Claude Code also shows it in one line at the bottom of the terminal. Turn it off here before you remove the plugin.' : 'Claude Code tells the limits only to its status line, so this adds one for all your projects. You see the exact change first. It needs a Pro, Max or Ultra plan and uses no tokens.';
}
$('planOn').addEventListener('change', e => press(e.target, async () => {
  const on = e.target.checked; e.target.checked = data.plan.on;
  const r = await ask('/plan/preview', { on });
  review = { done: async () => { data.plan = await ask('/plan/apply', { on, code: r.code }); drawPlan(data.plan); return on ? 'Done. The numbers come after Claude’s next reply in a terminal.' : 'The status line is gone.'; } };
  showEdit(on ? 'Add a status line?' : 'Take the status line out?', on ? 'This changes one setting in your own Claude Code settings, for all your projects. The line runs a small script on this computer after each reply, and sends nothing anywhere.' : 'This takes the setting out again and deletes the saved numbers.', r.files, on ? 'Add it' : 'Take it out');
}));
