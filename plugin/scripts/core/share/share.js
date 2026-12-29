'use strict';
// The page on the person's own site. It only reads data.json next to it.
let data = null, limit = 5, shown = 0;
const open = new Set();
function draw() {
  const [r, ...old] = data.runs;
  $('updated').textContent = `Updated ${when(data.updated)}`;
  $('last').replaceChildren(...(r ? headline(r, `Last run used ${num(r.total)} tokens`, when(r.end)) : [make('h1', '', 'No runs to show yet')]));
  drawRuns(old, limit, x => when(x.end), x => String(x.end), open); drawDays(data.days);
}
async function refresh() {
  try {
    const r = await fetch('data.json', { cache: 'no-cache' }); if (!r.ok) throw new Error();
    data = await r.json(); $('problem').hidden = true;
    if (data.updated !== shown || !document.activeElement.closest('.run')) { shown = data.updated; draw(); }
  } catch { $('problem').hidden = false; $('problem').textContent = 'The numbers couldn’t be loaded. Try again in a moment.'; }
}
$('more').addEventListener('click', () => { limit += 15; draw(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
refresh();
