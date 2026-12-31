'use strict';
// Shows whether the program behind this page is on, and the settings that start,
// stop and time it.
const WAITS = [30, 60, 240, 480], isLiveOn = () => !data || !data.live || data.live.on;
let byYou = false, icons = null, iconNow = '';
const spanOf = n => n % 60 ? many(n, 'minute') : many(n / 60, 'hour');

// The icon in the browser tab gets a red dot while the program is on. Both
// pictures are kept here, because nothing can be fetched once it has stopped.
fetch('tot-icon.svg').then(r => r.text()).then(t => {
  const as = s => 'data:image/svg+xml,' + encodeURIComponent(s);
  icons = { off: as(t), on: as(t.replace(/<\/svg>\s*$/, '<circle cx="98" cy="30" r="25" fill="#e5232b" stroke="#fff" stroke-width="7"/></svg>')) }; drawPower();
}).catch(() => { /* the usual icon stays */ });

function drawPower() {
  const on = !!data && !stopped, live = isLiveOn();
  $('power').hidden = !data; $('power').classList.toggle('on', on);
  const say = !on ? 'Stopped' : live ? 'Live' : 'On, not live'; if ($('powerText').textContent !== say) $('powerText').textContent = say;
  $('stop').hidden = !on; $('check').hidden = !on || live;
  const icon = icons && icons[on ? 'on' : 'off']; if (icon && icon !== iconNow) { iconNow = icon; document.querySelector('link[rel=icon]').href = icon; }
}
$('stop').addEventListener('click', () => press($('stop'), async () => {
  await ask('/stop', {}); byYou = true; stopped = { from: Date.now(), to: Date.now() }; problem(stopText());
}));
$('check').addEventListener('click', () => press($('check'), async () => { await refresh(true, true); if (!stopped) toast('Checked. These are the newest numbers.'); }));

// A box that's being filled in keeps what was typed, unless the saved value changed.
const putIn = (id, v) => { const e = $(id), t = String(v); if (e.dataset.saved !== t) { e.dataset.saved = t; e.value = t; } };
function drawLive(l) {
  $('live').checked = l.on;
  const i = WAITS.reduce((best, w, n) => Math.abs(w - l.wait) < Math.abs(WAITS[best] - l.wait) ? n : best, 0);
  putIn('waitMinutes', l.wait); if ($('wait').dataset.saved !== String(l.wait)) { $('wait').dataset.saved = l.wait; $('wait').value = i; }
  $('wait').setAttribute('aria-valuetext', spanOf(l.wait));
  $('waitNote').textContent = l.on ? `Used only while Live is off. It’s set to ${spanOf(l.wait)}.` : `It turns itself off ${spanOf(l.wait)} after you last used the page. Leaving the page open doesn’t count as using it.`;
  putIn('hoursFrom', l.hours ? l.hours.from : ''); putIn('hoursTo', l.hours ? l.hours.to : ''); $('hoursOff').hidden = !l.hours;
  $('hoursNote').textContent = !l.hours ? 'Off. Pick when it turns on and when it turns off.' : l.on ? `On at ${clock(l.hours.from)} and off at ${clock(l.hours.to)}, every day. If you open it outside those hours, it stays on until ${clock(l.hours.to)} comes round.` : `Waiting. It works only while Live is on.`;
}
async function setLive(v, say) { data.live = await ask('/live', v); drawLive(data.live); drawPower(); toast(say(data.live)); }
$('live').addEventListener('change', e => press(e.target, async () => {
  try { await setLive({ on: e.target.checked }, l => l.on ? 'Live is on. It stays on until you press Stop.' : 'Live is off. Press “Check the stats” at the top for new numbers.'); } finally { $('live').checked = data.live.on; }
  if (data.live.on) refresh(true);
}));
const saved = l => `Saved. It turns itself off after ${spanOf(l.wait)}${l.on ? ' when Live is off' : ''}.`;
$('waitTicks').replaceChildren(...WAITS.map(w => make('span', '', w < 60 ? `${w} min` : `${w / 60} hr`)));
$('wait').addEventListener('change', e => setLive({ wait: WAITS[e.target.value] }, saved).catch(x => toast(x.message)));
$('waitSave').addEventListener('click', () => press($('waitSave'), async () => {
  const wait = Number($('waitMinutes').value); if (!Number.isInteger(wait) || wait < 1 || wait > 10080) throw new Error('Give a whole number of minutes, from 1 to 10,080, which is a week.');
  await setLive({ wait }, saved);
}));
$('hoursSave').addEventListener('click', () => press($('hoursSave'), async () => {
  const hours = { from: $('hoursFrom').value, to: $('hoursTo').value }; if (!hours.from || !hours.to) throw new Error('Pick both times first.');
  const r = await ask('/hours', { hours });
  confirmed('Turn it on and off by the clock?', `This adds one job to this computer’s own scheduler (${r.creates}). It turns the program on every day at ${clock(r.from)}. The program turns itself off at ${clock(r.to)}. No browser window opens, and it uses no Claude tokens. Turn it off here before you remove the plugin.`, 'Add it', async () => {
    data.live = await ask('/hours', { hours, sure: true }); drawLive(data.live); return `Done. It’s on from ${clock(hours.from)} to ${clock(hours.to)}.${data.live.on ? '' : ' It starts working when you turn Live on.'}`;
  });
}));
$('hoursOff').addEventListener('click', () => press($('hoursOff'), async () => { data.live = await ask('/hours', { hours: null }); drawLive(data.live); toast('The hours are gone. It no longer turns on by itself.'); }));
