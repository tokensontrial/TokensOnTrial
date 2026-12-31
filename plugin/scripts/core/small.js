'use strict';
// Clear cases of a big model doing a small job: it only looked things up, or
// made one or two short edits. Anything less clear is left out.
const { stepCost, sizeOf } = require('./prices');
const BIG = /(fable|mythos|opus)/, SMALLER = 'claude-sonnet-5-6', STEPS = 20, WRITING = 3000, EDITS = 2, SHOWN = 20;

function judge(steps) {
  if (!steps.length || steps.length > STEPS || steps.some(x => !BIG.test(x.model))) return null;
  const n = k => steps.reduce((a, x) => a + x.jobs[k], 0), looks = n('look'), changes = n('edit');
  if (n('other') || !(looks + changes) || changes > EDITS || steps.reduce((a, x) => a + x.output, 0) > WRITING) return null;
  const price = f => steps.reduce((a, x) => { const c = stepCost(f(x), 0); return c ? a + c.total : NaN; }, 0), cost = price(x => x), cheap = price(x => ({ ...x, model: SMALLER }));
  return cost > cheap ? { model: steps[0].model, at: steps[0].at, looks, changes, tokens: steps.reduce((a, x) => a + sizeOf(x) + x.output, 0), cost, cheap } : null;
}

// A helper or a chat of its own can use another model at no extra cost. In the
// middle of a chat, a switch pays for the whole conversation again.
function smallJobs(chats, inside) {
  const out = [];
  for (const { name, session: s, helpers } of chats) {
    for (const h of helpers) { const j = judge(h.steps.filter(x => inside(x.at))); if (j) out.push({ kind: 'helper', name: (h.runs.find(r => r.text) || {}).text || name, ...j }); }
    const runs = new Map(); for (const x of s.steps) if (inside(x.at)) runs.set(x.run, [...(runs.get(x.run) || []), x]);
    const good = [...runs].map(([i, steps]) => [i, judge(steps)]), whole = good.length === s.runs.length && good.every(g => g[1]);
    for (const [i, j] of good) if (j) out.push({ kind: whole ? 'chat' : 'run', name: (s.runs[i] || {}).text || name, ...j });
  }
  const sum = l => ({ count: l.length, cost: l.reduce((n, j) => n + j.cost, 0), cheap: l.reduce((n, j) => n + j.cheap, 0) });
  return { ...sum(out), smaller: SMALLER, apart: sum(out.filter(j => j.kind !== 'run')), kinds: { chat: sum(out.filter(j => j.kind === 'chat')), helper: sum(out.filter(j => j.kind === 'helper')) }, list: out.sort((a, b) => (a.kind === 'run') - (b.kind === 'run') || b.tokens - a.tokens).slice(0, SHOWN) };
}

module.exports = { smallJobs };
