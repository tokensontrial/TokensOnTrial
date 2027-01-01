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

const label = n => { const m = /^mcp__(.+?)__(.+)$/.exec(n); return m ? `${m[1]}: ${m[2]}` : n; };

// Claude is still at it when its newest step ended by using a tool, not long ago.
const isWorking = (s, now = Date.now()) => { const x = s.steps[s.steps.length - 1]; return !!x && x.stop === 'tool_use' && !(s.stops || []).some(t => t >= x.at) && now - Math.max(x.at, s.changed || 0) < 6e5; };

const nameOf = f => f.split(/[\\/]/).pop().replace(/\.jsonl$/, '');
const parentOf = f => { const m = /([^\\/]+)[\\/]subagents[\\/]/.exec(f); return m && m[1]; };

// Which run sent a helper out, as its place in the list of runs. The log says so
// by the id of the call. Without that it's the run that was going on when the
// helper took its first step. A helper can send out helpers of its own.
function placeOf(s, helpers, runs) {
  const sent = new Map(); for (const l of [s, ...helpers]) for (const c of l.sent || []) if (!sent.has(c.id)) sent.set(c.id, { at: c.sentAt, by: l });
  const during = t => { let i = 0; runs.forEach((r, n) => { if (r.at <= t) i = n; }); return i; };
  return h => {
    let from = h; for (let n = 0; n < 20; n++) { const c = from.callId && sent.get(from.callId); if (!c || c.by === from) break; if (c.by === s) return during(c.at); from = c.by; }
    return from.steps.length ? during(from.steps[0].at) : 0;
  };
}

// detail: the finer split of each step, as detail.js gives it. Only the page asks for it.
// minutes: also adds used, what the run took in the last of each of these, counted as recent.js does,
// last, when it took its last tokens, and lastOwn, the same without its helpers. A helper in the
// background can make last later than end.
function runsOf(s, helpers = [], now = Date.now(), detail = null, minutes = null) {
  const runs = new Map(), list = [], spend = (r, at, n) => { if (!minutes || at > now) return; r.last = Math.max(r.last || 0, at); minutes.forEach((m, i) => { if (at > now - m * 6e4) (r.used = r.used || minutes.map(() => 0))[i] += n; }); };
  for (const [i, x] of s.steps.entries()) {
    let r = runs.get(x.run);
    if (!r) {
      const asked = s.runs[x.run] || { at: x.at, text: '' };
      runs.set(x.run, r = { at: asked.at || x.at, end: 0, text: asked.text, steps: 0, helperCount: 0, cost: 0, priced: true, ...Object.fromEntries(PARTS.map(p => [p, 0])) });
      list.push(r);
    }
    const k = split(x, loadedOf(s)), c = stepCost(x, loadedOf(s));
    for (const p in k) r[p] += k[p];
    spend(r, x.at, x.input + x.read + x.write5m + x.write1h + x.output);
    if (detail) { r.more = r.more || {}; for (const g in detail[i]) { const to = r.more[g] = r.more[g] || {}; for (const c in detail[i][g]) to[c] = (to[c] || 0) + detail[i][g][c]; } }
    r.steps++; r.end = Math.max(r.end, x.at); if (minutes) r.lastOwn = r.end; if (c) r.cost += c.total; else r.priced = false;
  }
  // A helper counts towards the run it was started in. One in the background can
  // work on after that run, which still ended before the next one began.
  const place = placeOf(s, helpers, list);
  for (const h of helpers) {
    const i = place(h), r = list[i], next = list[i + 1]; if (!h.steps.length || !r) continue;
    r.helperCount++;
    for (const x of h.steps) {
      const c = stepCost(x, loadedOf(h));
      r.helpers += x.input + x.read + x.write5m + x.write1h + x.output; if (!next || x.at < next.at) r.end = Math.max(r.end, x.at);
      spend(r, x.at, x.input + x.read + x.write5m + x.write1h + x.output);
      if (c) r.cost += c.total; else r.priced = false;
    }
  }
  return list.map((r, i) => ({ at: r.at, end: r.end, text: r.text, steps: r.steps, helperCount: r.helperCount, ...Object.fromEntries(PARTS.map(p => [p, r[p]])),
    total: PARTS.reduce((n, p) => n + r[p], 0), cost: r.priced ? +r.cost.toFixed(4) : null,
    working: i === list.length - 1 && isWorking(s, now), ...(r.more && { more: r.more }), ...(r.used && { used: r.used }), ...(r.last && { last: r.last }), ...(r.lastOwn && { lastOwn: r.lastOwn }) }));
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
    out.push({ id: nameOf(s.file), name: s.title || (first ? first.text : 'Untitled session'), titled: !!s.title, from: s.from || null, project: p, session: s, byProject: !!s.byProject, last: s.steps[s.steps.length - 1].at });
  }
  return out.sort((a, b) => b.last - a.last);
}
// The session that sent each helper out: the one whose file its folder belongs to,
// or, where that isn't here, one with that name. A session that went on in another
// folder has two files with one name.
function sendersOf(sessions) {
  const by = new Map(), out = new Map(); for (const s of sessions) if (!s.helper) { const n = nameOf(s.file), had = by.get(n); if (!had || !had.cwd) by.set(n, s); by.set(s.file.replace(/\.jsonl$/, ''), s); }
  for (const h of sessions) if (h.helper) { const s = by.get(h.file.replace(/[\\/]subagents[\\/].*$/, '')) || by.get(parentOf(h.file)); if (s) out.set(h, s); } return out;
}
// of: a session as sessionsOf gives it, or only its name.
const helpersOf = (projects, of) => projects.flatMap(p => p.sessions).filter(s => s.helper && (of.session && s.sender ? s.sender === of.session : parentOf(s.file) === (of.id || of)));

module.exports = { label, split, runsOf, placeOf, lead, latest, isReal, isWorking, sessionsOf, helpersOf, sendersOf, nameOf, parentOf, PARTS };
