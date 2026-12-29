'use strict';
// Token use over a range of days: what it cost, what the cost went to, and
// where a conversation had to be sent again in full.
const { stepCost, spanCost, sizeOf } = require('./prices'), { comeBack } = require('./back'), { smallJobs } = require('./small'), { failures } = require('./fails'), { usage } = require('./report'), { day, dayBefore } = require('./daily');
const { sessionsOf, helpersOf, runsOf, lead, latest, label } = require('./runs'), md = require('./markdown');
const POINTS = 500, FILES = 15, SHOWN = 7, RELOADS = 50, BIG = 1000, LONG = 4000, RESULTS = 10;
const BEFORE = [['files', 'CLAUDE.md, rules and memory'], ['skills', 'Skill descriptions'], ['connectors', 'Connectors'], ['agents', 'List of helper agents'], ['hooks', 'Text added by hooks'], ['own', 'Claude Code’s own instructions and tools']];
const DURING = [['writing', 'Claude’s own writing'], ['docs', 'Markdown files Claude read'], ['tickets', 'Tickets'], ['code', 'Code, files and commands'], ['messages', 'Messages and notes'], ['apps', 'Connected apps'], ['web', 'Web pages'], ['browser', 'Browser and screenshots'], ['agents', 'Reports from helper agents'], ['summary', 'Summaries of shortened conversations']];

// How big each part of the opening was. What isn't in the log is what's left.
function openingOf(s, files) {
  const model = s.steps[0] ? s.steps[0].model : '', size = (n, kind) => md.estimate(n, kind, model);
  const chars = (k, kind) => size(s.opening.filter(o => o.kind === k).reduce((n, o) => n + (o.text || '').length, 0), kind);
  const listed = size(s.opening.flatMap(o => o.files || []).reduce((n, f) => n + f.chars, 0), 'prose');
  const out = { files: s.helper ? listed : Math.max(listed, files), skills: chars('skills', 'list'), agents: chars('agents', 'list'), hooks: chars('hooks', 'prose'),
    connectors: size(s.opening.flatMap(o => Object.values(o.servers || {})).reduce((n, v) => n + v.chars, 0), 'connector') };
  const sum = Object.values(out).reduce((a, b) => a + b, 0), fit = sum > s.startup && sum ? s.startup / sum : 1;
  for (const k in out) out[k] *= fit;
  return { ...out, own: Math.max(0, s.startup - sum) };
}

// The step's prompt was sent before, but the saved copy was gone, so most of it
// was paid for as new. Leaving a chat for a while or reopening it does this.
function resent(x) {
  const all = x.input + x.read + x.write5m + x.write1h, again = Math.min(all, x.before);
  if (x.shortened || again < 5000 || x.read >= again / 2) return null;
  const moved = again - x.read, from5 = Math.min(x.write5m, moved), from1 = Math.min(x.write1h, moved - from5), a = stepCost(x, 0);
  const b = stepCost({ ...x, read: x.read + moved, write5m: x.write5m - from5, write1h: x.write1h - from1, input: Math.max(0, x.input - (moved - from5 - from1)) }, 0);
  return { tokens: moved, cost: a && b ? Math.max(0, a.total - b.total) : 0 };
}

// Why it happened, as far as the log can tell.
function reasonOf(x) {
  const p = x.prior; if (!p) return { why: 'other' };
  if (p.gap > p.life) return { why: 'break', gap: p.gap };
  if (p.model !== x.model) return { why: 'model', from: p.model, to: x.model };
  return { why: p.fast !== x.fast ? 'speed' : 'other' };
}

// What each long tool result cost: saved once, then sent again at every step
// until the conversation is shortened. Its place in the conversation tells
// which price each step paid for it.
function carried(s, inside) {
  const out = []; let live = [];
  for (const x of s.steps) {
    const all = sizeOf(x), room = Math.max(0, all - x.before), sum = x.got.reduce((n, g) => n + g.tokens, 0), fit = sum > room ? room / sum : 1; let at = x.before;
    // Much shorter than before means old parts were dropped, so nothing is assumed to be left.
    if (x.shortened || all < x.before * 0.8) live = [];
    const count = inside(x.at);
    if (count) for (const r of live) { r.later += spanCost(x, r.at, r.at + r.tokens); r.again++; }
    for (const g of x.shortened ? [] : x.got) {
      const n = Math.round(g.tokens * fit), r = { name: label(g.tool) + (g.what ? ': ' + g.what : ''), tool: g.tool, what: g.what, tokens: n, at, when: x.at, first: count ? spanCost(x, at, at + n) : 0, later: 0, again: 0 };
      at += n; if (n >= BIG) { live.push(r); out.push(r); }
    }
  }
  return out.map(r => ({ ...r, cost: r.first + r.later })).filter(r => r.cost > 0);
}

// Commands that printed a lot, and what they'd have cost cut to 1,000 tokens.
function longOf(results) {
  const l = results.filter(r => r.tool === 'Bash' && r.tokens >= LONG);
  return { count: l.length, cost: l.reduce((n, r) => n + r.cost, 0), cheap: l.reduce((n, r) => n + r.cost * BIG / r.tokens, 0) };
}

function overview({ core, daily }, p, { from, to, only } = {}, now = Date.now()) {
  const today = day(now), days = daily.days(p), known = Object.keys(days).sort();
  to = to && to < today ? to : today; from = from && from <= to ? from : dayBefore(to, 6);
  const count = Math.round((new Date(to + 'T12:00') - new Date(from + 'T12:00')) / 864e5) + 1, inside = t => { const d = day(t); return d >= from && d <= to; };
  const u = usage(p, count, core.history.list(), days, new Date(to + 'T12:00').getTime());
  let files = 0; try { files = core.setupOf(p).files.reduce((n, f) => n + f.tokens, 0); } catch { /* the folder is gone */ }
  const cost = { before: {}, during: {} }, results = [], stops = { resent: { times: 0, tokens: 0, cost: 0, list: [] }, shortened: 0, blank: 0 }, reads = new Map(), shots = new Map(), chats = [], sessions = [], points = [];
  const add = (side, k, i, n) => { if (n > 0) { const r = cost[side][k] = cost[side][k] || []; r[i] = (r[i] || 0) + n; } };
  let sum = 0; const unknown = [];
  for (const m of sessionsOf([p]).reverse()) {
    if (only && m.id !== only) continue;
    const logs = [m.session, ...helpersOf([p], m.id)]; if (!logs.some(s => s.steps.some(x => inside(x.at)))) continue;
    const i = sessions.length, row = { name: m.name, at: m.session.steps[0].at, cost: 0, tokens: 0, helpers: logs.length - 1 }; sessions.push(row); chats.push({ name: m.name, session: m.session, helpers: logs.slice(1) });
    // In the order it happened, so the work of helpers is in the line where it was done.
    const parts = new Map(logs.map(s => [s, openingOf(s, files)]));
    for (const { s, x, n } of logs.flatMap(s => s.steps.map((x, n) => ({ s, x, n }))).filter(v => inside(v.x.at)).sort((a, b) => a.x.at - b.x.at)) {
      const all = x.input + x.read + x.write5m + x.write1h, c = stepCost(x, s.startup), opening = parts.get(s); row.tokens += all + x.output;
      for (const g of x.got) if (g.pictures) { const k = label(g.tool) || 'Another tool'; shots.set(k, (shots.get(k) || 0) + g.pictures); }
      const again = s.helper ? null : resent(x);
      if (again) { stops.resent.times++; stops.resent.tokens += again.tokens; stops.resent.cost += again.cost; stops.resent.list.push({ at: x.at, name: m.name, ...reasonOf(x), ...again }); }
      if (x.shortened && !s.helper) stops.shortened++;
      if (!s.helper && !x.said && x.stop === 'end_turn' && s.steps[n + 1]) stops.blank++;
      if (c) {
        row.cost += c.total; sum += c.total;
        for (const k in opening) add('before', k, i, s.startup ? c.startup * opening[k] / s.startup : 0);
        const quiet = stepCost({ ...x, output: 0 }, s.startup), mix = x.mix || {}, whole = Object.values(mix).reduce((a, b) => a + b, 0), work = quiet.total - c.startup;
        add('during', 'writing', i, c.total - quiet.total);
        if (whole) for (const k in mix) add('during', k, i, work * mix[k] / whole); else add('during', 'messages', i, work);
      }
      if (!s.helper) points.push([i, sum, all, !n ? 1 : again ? 2 : x.shortened ? 3 : 0, n + 1]);
    }
    for (const u of m.session.unknown || []) if (inside(u.at)) { row.tokens += u.tokens; row.cost += u.cost || 0; unknown[i] = (unknown[i] || 0) + (u.cost || 0); }
    for (const s of logs) {
      results.push(...carried(s, inside));
      for (const r of s.reads) if (inside(r.at)) { const v = reads.get(r.path) || { path: r.path, times: 0, tokens: 0, most: 0 }; v.times++; v.tokens += r.tokens; v.most = Math.max(v.most, r.tokens); reads.set(r.path, v); }
    }
  }
  // Colors tell sessions apart only while there are few, so the rest share one.
  const big = sessions.map((s, i) => [s.cost, i]).sort((a, b) => b[0] - a[0]).slice(0, sessions.length > SHOWN + 1 ? SHOWN : SHOWN + 1).map(x => x[1]).sort((a, b) => a - b), seat = sessions.map((_, i) => big.indexOf(i));
  const names = big.map(i => ({ n: i + 1, ...sessions[i] })), rest = sessions.filter((_, i) => seat[i] < 0);
  if (rest.length) names.push({ others: rest.length, cost: rest.reduce((n, s) => n + s.cost, 0), tokens: rest.reduce((n, s) => n + s.tokens, 0) });
  const place = i => seat[i] < 0 ? big.length : seat[i], split = r => { const o = names.map(() => 0); r.forEach((n, i) => { o[place(i)] += n; }); return o; };
  const rows = (side, list) => list.filter(([k]) => cost[side][k]).map(([k, name]) => ({ key: k, name, by: split(cost[side][k]) })).sort((a, b) => total(b.by) - total(a.by));
  const total = a => a.reduce((x, y) => x + y, 0), step = Math.max(1, Math.ceil(points.length / POINTS)), last = latest(sessionsOf([p])), runs = last ? lead(runsOf(last.session, helpersOf([p], last.id)).reverse()) : [];
  const line = points.filter((x, i) => i % step === 0 || x[3] || i === points.length - 1 || points[i + 1][0] !== x[0]).map(([i, c, t, mark, n]) => [place(i), +c.toFixed(4), t, mark, n]);
  results.sort((a, b) => b.cost - a.cost);
  const root = p.root ? p.root + (p.root.includes('\\') ? '\\' : '/') : null;
  const short = f => root && f.startsWith(root) ? f.slice(root.length) : f, reasons = {};
  for (const r of stops.resent.list) { const v = reasons[r.why] = reasons[r.why] || { why: r.why, times: 0, cost: 0 }; v.times++; v.cost += r.cost; }
  return { project: p.name, from, to, days: count, first: known[0] || null, logsStart: u.logsStart, now: u.now, lastRun: runs.length ? runs[0].total : null, sessions: names, steps: points.length, line,
    // The days whose logs Claude Code has deleted still count in the totals.
    logged: +(sum + unknown.reduce((a, b) => a + (b || 0), 0)).toFixed(2), unknown: unknown.some(Boolean) ? [{ name: 'Counted, but not in the logs', by: split(unknown) }] : [], before: rows('before', BEFORE), during: rows('during', DURING), stops: { ...stops, resent: { ...stops.resent, cost: +stops.resent.cost.toFixed(2), reasons: Object.values(reasons).sort((a, b) => b.cost - a.cost || b.times - a.times), list: stops.resent.list.sort((a, b) => b.at - a.at).slice(0, RELOADS) } },
    results: { cost: results.reduce((n, r) => n + r.cost, 0), count: results.length, list: results.slice(0, RESULTS).map(({ tool, what, at, ...r }) => ({ ...r, name: what ? `${label(tool)}: ${short(what)}` : r.name })) }, small: smallJobs(chats, inside), fails: failures(chats, inside), long: longOf(results),
    looks: { pictures: [...shots.values()].reduce((a, b) => a + b, 0), tokens: [...shots.values()].reduce((a, b) => a + b, 0) * core.adapter.PICTURE, cost: (cost.during.browser || []).reduce((a, b) => a + (b || 0), 0), tools: [...shots].map(([name, pictures]) => ({ name, pictures })).sort((a, b) => b.pictures - a.pictures) }, back: comeBack(sessionsOf([p]), now),
    files: [...reads.values()].sort((a, b) => b.tokens - a.tokens).slice(0, FILES).map(f => ({ ...f, path: short(f.path) })),
    byDay: known.filter(d => d >= from && d <= to).reverse().map(d => ({ day: d, sessions: days[d].sessions, startup: days[d].startup, reread: days[d].reread, total: days[d].startup + days[d].reread + days[d].newInput + days[d].output + days[d].unknown, cost: +days[d].cost.toFixed(2) })),
    trims: u.trims.filter(t => !t.other) };
}

module.exports = { overview, resent };
