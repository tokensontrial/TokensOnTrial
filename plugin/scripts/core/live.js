'use strict';
// What every session on this computer is using right now, side by side.
const { stepCost, sizeOf } = require('./prices'), { sessionsOf, parentOf } = require('./runs'), { failures } = require('./fails');
const WINDOWS = [10, 30, 60], BARS = 20, QUIET = 6e5, MOST = 24;
const STOPPED = /^\[Request interrupted/;

// Claude is taken to be working when it asked for a tool and has no result yet,
// or hasn't answered the newest message. The log can't tell that apart from
// waiting for a yes, so the page says so. Ten silent minutes end it.
function isWorking({ session: s, helpers }, now) {
  const last = s.steps[s.steps.length - 1], asked = s.runs[s.runs.length - 1], newer = asked && asked.at > last.at;
  if (newer && STOPPED.test(asked.text)) return false;
  const recent = (l, at) => now - Math.max(at, l.changed || 0) < QUIET;
  if (recent(s, last.at) && (last.stop === 'tool_use' || (newer && asked.text && !asked.text.startsWith('/')))) return true;
  return helpers.some(h => { const x = h.steps[h.steps.length - 1]; return x && x.stop === 'tool_use' && recent(h, x.at); });
}

function live(projects, { minutes = 10, off = () => false, want = null } = {}, now = Date.now()) {
  const from = now - minutes * 6e4, inside = t => t > from && t <= now, byParent = new Map(), list = []; let hidden = 0;
  for (const p of projects) for (const h of p.sessions) if (h.helper) { const k = parentOf(h.file); byParent.set(k, [...(byParent.get(k) || []), h]); }
  for (const m of sessionsOf(projects)) {
    const helpers = byParent.get(m.id) || [], logs = [m.session, ...helpers], working = isWorking({ session: m.session, helpers }, now);
    const steps = logs.flatMap(l => l.steps.filter(x => inside(x.at)).map(x => ({ x, startup: l.startup })));
    if (!steps.length && !working && m.id !== want) continue; // the picked one stays, even when it goes quiet
    if (off(m)) { hidden++; continue; }
    const last = m.session.steps[m.session.steps.length - 1], bars = Array(BARS).fill(0); let tokens = 0, cost = 0, priced = true;
    for (const { x, startup } of steps) {
      const n = sizeOf(x) + x.output, c = stepCost(x, startup); tokens += n; if (c) cost += c.total; else priced = false;
      bars[Math.min(BARS - 1, Math.floor((x.at - from) / (minutes * 6e4) * BARS))] += n;
    }
    const asked = [...m.session.runs].reverse().find(r => r.text && !STOPPED.test(r.text)), f = failures([{ name: m.name, session: m.session, helpers }], inside);
    list.push({ id: m.id, name: m.name, project: m.project.name, doing: asked ? asked.text : '', began: m.session.steps[0].at, working, model: last.model, tokens, cost: priced ? cost : null, bars, size: sizeOf(last),
      steps: steps.length, helpers: helpers.filter(h => h.steps.some(x => inside(x.at))).length, failed: f.helpers.count, retries: f.retries.times,
      last: Math.max(...logs.map(l => l.steps.length ? l.steps[l.steps.length - 1].at : 0)) });
  }
  // Tokens don't all cost the same, so the price decides who is using the most.
  const by = list.every(s => s.cost !== null) ? 'cost' : 'tokens';
  list.sort((a, b) => b[by] - a[by] || b.last - a.last);
  return { minutes, by, hidden, more: Math.max(0, list.length - MOST), sessions: list.filter((s, i) => i < MOST || s.id === want) };
}

module.exports = { live, WINDOWS };
