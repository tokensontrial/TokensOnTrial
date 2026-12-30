'use strict';
// Breaks each run down. A run is one message from the person and everything
// Claude did until it finished.
const { stepCost, loadedOf } = require('./prices');
const PARTS = ['startup', 'reread', 'newInput', 'output', 'helpers'];

// One step sends the whole conversation again. The front of it is what loaded
// at startup, then comes what was already there, then what is new. Right after a
// conversation was shortened, its summary is new and nothing else is left.
function split(x, startup) {
  const all = x.input + x.read + x.write5m + x.write1h, start = Math.min(startup, all), again = x.shortened ? 0 : Math.max(0, Math.min(all, x.before) - start);
  return { startup: start, reread: again, newInput: all - start - again, output: x.output };
}

// What Claude did in each step of one run, for the page's details.
const label = n => { const m = /^mcp__(.+?)__(.+)$/.exec(n); return m ? `${m[1]}: ${m[2]}` : n; };
function stepsOf(s, at) {
  const i = s.runs.findIndex(r => r.at === at);
  return s.steps.filter(x => x.run === i).map(x => { const k = split(x, loadedOf(s)), tools = {}; for (const t of x.tools) tools[label(t)] = (tools[label(t)] || 0) + 1;
    return { at: x.at, model: x.model, did: Object.entries(tools).map(([t, n]) => n > 1 ? `${t} (${n})` : t), newInput: k.newInput, output: k.output, total: k.startup + k.reread + k.newInput + k.output }; });
}

// Claude is still at it when its newest step ended by using a tool, not long ago.
const isWorking = (s, now = Date.now()) => { const x = s.steps[s.steps.length - 1]; return !!x && x.stop === 'tool_use' && now - Math.max(x.at, s.changed || 0) < 6e5; };

const nameOf = f => f.split(/[\\/]/).pop().replace(/\.jsonl$/, '');
const parentOf = f => { const m = /([^\\/]+)[\\/]subagents[\\/]/.exec(f); return m && m[1]; };

function runsOf(s, helpers = [], now = Date.now()) {
  const runs = new Map(), list = [];
  for (const x of s.steps) {
    let r = runs.get(x.run);
    if (!r) {
      const asked = s.runs[x.run] || { at: x.at, text: '' };
      runs.set(x.run, r = { at: asked.at || x.at, end: 0, text: asked.text, steps: 0, helperCount: 0, cost: 0, priced: true, ...Object.fromEntries(PARTS.map(p => [p, 0])) });
      list.push(r);
    }
    const k = split(x, loadedOf(s)), c = stepCost(x, loadedOf(s));
    for (const p in k) r[p] += k[p];
    r.steps++; r.end = Math.max(r.end, x.at); if (c) r.cost += c.total; else r.priced = false;
  }
  // A helper counts towards the run it was started in.
  for (const h of helpers) {
    if (!h.steps.length) continue;
    const r = list.filter(r => r.at <= h.steps[0].at).pop() || list[0];
    if (!r) continue;
    r.helperCount++;
    for (const x of h.steps) {
      const c = stepCost(x, loadedOf(h));
      r.helpers += x.input + x.read + x.write5m + x.write1h + x.output; r.end = Math.max(r.end, x.at);
      if (c) r.cost += c.total; else r.priced = false;
    }
  }
  return list.map((r, i) => ({ at: r.at, end: r.end, text: r.text, steps: r.steps, helperCount: r.helperCount, ...Object.fromEntries(PARTS.map(p => [p, r[p]])),
    total: PARTS.reduce((n, p) => n + r[p], 0), cost: r.priced ? +r.cost.toFixed(4) : null,
    working: i === list.length - 1 && isWorking(s, now) }));
}

// The run to show first: the newest one that isn't a command of this plugin, as
// opening the stats page is a run too. The plugin's own runs stay in the list.
const isOwn = text => /^\/tokens-on-trial:/.test(text || '');
const lead = runs => { const r = runs.find(r => !isOwn(r.text)); return r ? [r, ...runs.filter(x => x !== r)] : runs; };
// The person's own session comes before what a project in the Claude app did here,
// unless it's over a day older. Someone who works through a project would otherwise
// be left looking at a session from long ago.
const RECENT = 864e5;
const isReal = s => s.session.steps.some(x => !isOwn((s.session.runs[x.run] || {}).text));
const latest = all => { const real = all.filter(isReal); const own = real.find(s => !s.byProject); return own && own.last > real[0].last - RECENT ? own : real[0] || all[0]; };

// Main sessions, newest first, each with the helpers it started.
function sessionsOf(projects) {
  const out = [];
  for (const p of projects) for (const s of p.sessions) {
    if (s.helper || !s.steps.length) continue;
    const first = s.runs.find(r => r.text && !/^(?:A picture|A file|\d+ (?:pictures|files)|Started by the Claude app|You stopped Claude|A background task reported back)$/.test(r.text)) || s.runs.find(r => r.text);
    out.push({ id: nameOf(s.file), name: first ? first.text : 'Untitled session', project: p, session: s, byProject: !!s.byProject, last: s.steps[s.steps.length - 1].at });
  }
  return out.sort((a, b) => b.last - a.last);
}
const helpersOf = (projects, id) => projects.flatMap(p => p.sessions).filter(s => s.helper && parentOf(s.file) === id);

module.exports = { label, split, runsOf, lead, latest, isReal, isWorking, stepsOf, sessionsOf, helpersOf, nameOf, parentOf, PARTS };
