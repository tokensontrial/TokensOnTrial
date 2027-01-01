'use strict';
// The use that Claude Code counted but didn't explain. It saves its own total
// for a session in the log. Some requests, such as the one that shortens a long
// conversation, are in that total and have no reply of their own in the log.
const { stepCost } = require('./prices'), { sendersOf } = require('./runs');
const size = x => x.input + x.read + x.write5m + x.write1h + x.output;
const SAYS = 'Claude Code counted these, but its logs don’t show what they were for.';

// Gives each main session what is unknown, on the day Claude Code saved the
// total, and every session the time up to which it could be checked.
function markUnknown(sessions) {
  const helpers = new Map(); for (const [h, s] of sendersOf(sessions)) { if (!helpers.has(s)) helpers.set(s, []); helpers.get(s).push(h); }
  for (const s of sessions) {
    if (s.helper) { s.unknown = s.unknown || []; s.checkedTo = s.checkedTo || 0; continue; }
    const mine = [s, ...(helpers.get(s) || [])], saved = s.fresh ? s.totals || [] : [];
    // The steps in the order of time with what was used up to each, so a long session with many totals is read once.
    const sums = []; if (saved.length) { let tokens = 0, cost = 0; for (const [at, x] of mine.flatMap(l => l.steps.map(x => [x.at, x])).sort((a, b) => a[0] - b[0])) { const c = cost === null ? null : stepCost(x, 0); tokens += size(x); cost = c ? cost + c.total : null; sums.push({ at, tokens, cost }); } }
    const upTo = t => { let a = 0, b = sums.length; while (a < b) { const m = (a + b) >> 1; if (sums[m].at <= t) a = m + 1; else b = m; } return sums[a - 1] || { tokens: 0, cost: 0 }; };
    const gaps = saved.map(t => { const had = upTo(t.at); return { at: t.at, tokens: t.tokens - had.tokens, cost: t.cost === null || had.cost === null ? null : t.cost - had.cost }; });
    // A total below what the log shows isn't this session's whole total, so it can't be used.
    const last = gaps[gaps.length - 1], ok = !!last && last.tokens >= 0, out = [];
    if (ok) {
      // A request can be counted just before its reply is logged, so a gap that closes later was never one.
      const priced = gaps.every(g => g.cost !== null);
      for (let i = gaps.length - 2; i >= 0; i--) { gaps[i].tokens = Math.min(gaps[i].tokens, gaps[i + 1].tokens); if (priced) gaps[i].cost = Math.min(gaps[i].cost, gaps[i + 1].cost); }
      let tokens = 0, cost = 0;
      for (const g of gaps) { const t = Math.max(0, g.tokens), c = priced ? Math.max(0, g.cost) : null; if (t > tokens) out.push({ at: g.at, tokens: t - tokens, cost: priced ? c - cost : null }); if (t > tokens) { tokens = t; cost = c; } }
    }
    s.unknown = out;
    for (const x of mine) x.checkedTo = ok ? last.at : 0;
  }
}

module.exports = { markUnknown, SAYS };
