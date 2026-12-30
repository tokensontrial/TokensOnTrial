'use strict';
// Tokens of the last minutes and hours. Each step counts at the time it happened,
// so a long run that began earlier only adds the steps inside the window.
const { split, helpersOf, isWorking, PARTS } = require('./runs'), { loadedOf } = require('./prices');
const WINDOWS = [5, 10, 20, 30, 60, 120, 360, 1440];

// list: the sessions to count, as sessionsOf gives them.
function recent(projects, list, now = Date.now()) {
  const out = WINDOWS.map(minutes => ({ minutes, sessions: 0, steps: 0, helperCount: 0, total: 0, ...Object.fromEntries(PARTS.map(p => [p, 0])) })), from = now - WINDOWS[WINDOWS.length - 1] * 6e4;
  for (const s of list) {
    const seen = new Set();
    for (const h of [s.session, ...helpersOf([s.project], s.id)]) {
      const helper = h !== s.session, had = new Set();
      for (const x of h.steps) {
        if (x.at <= from) continue;
        const k = split(x, loadedOf(h)), all = PARTS.reduce((n, p) => n + (k[p] || 0), 0);
        for (const w of out) if (x.at > now - w.minutes * 6e4) {
          if (helper) w.helpers += all; else { w.steps++; for (const p in k) w[p] += k[p]; }
          w.total += all; seen.add(w); if (helper) had.add(w);
        }
      }
      for (const w of had) w.helperCount++;
    }
    for (const w of seen) w.sessions++;
  }
  return { windows: out, newest: list.reduce((n, s) => Math.max(n, s.last), 0), working: list.some(s => isWorking(s.session, now)) };
}
module.exports = { recent, WINDOWS };
