'use strict';
// Tokens of the last minutes and hours. Each step counts at the time it happened,
// so a long run that began earlier only adds the steps inside the window.
const { split, helpersOf, isWorking, PARTS } = require('./runs'), { loadedOf } = require('./prices'), { detailOf, add, none } = require('./detail');
const WINDOWS = [5, 10, 20, 30, 60, 120, 360, 1440];

// list: the sessions to count, as sessionsOf gives them.
// files: how big the instruction files of a project are, for the finer split.
function recent(projects, list, now = Date.now(), files = () => 0) {
  const out = WINDOWS.map(minutes => ({ minutes, sessions: 0, steps: 0, helperCount: 0, total: 0, ...Object.fromEntries(PARTS.map(p => [p, 0])), more: none() })), from = now - WINDOWS[WINDOWS.length - 1] * 6e4;
  let newest = 0;
  for (const s of list) {
    let detail = null;
    const seen = new Set();
    for (const h of [s.session, ...helpersOf(projects, s)]) {
      const helper = h !== s.session, had = new Set();
      for (const [i, x] of h.steps.entries()) {
        // A clock that was ahead gives steps that are still to come. They aren't in the last minutes.
        if (x.at > now) continue;
        newest = Math.max(newest, x.at); if (x.at <= from) continue;
        const k = split(x, loadedOf(h)), all = PARTS.reduce((n, p) => n + (k[p] || 0), 0);
        for (const w of out) if (x.at > now - w.minutes * 6e4) {
          if (helper) w.helpers += all; else { w.steps++; for (const p in k) w[p] += k[p]; detail = detail || detailOf(h, files(s.project)); add(w.more, detail[i]); }
          w.total += all; seen.add(w); if (helper) had.add(w);
        }
      }
      for (const w of had) w.helperCount++;
    }
    for (const w of seen) w.sessions++;
  }
  return { windows: out, newest, working: list.some(s => isWorking(s.session, now)) };
}
module.exports = { recent, WINDOWS };
