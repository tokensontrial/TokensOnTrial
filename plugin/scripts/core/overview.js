'use strict';
// Token use over a range of days: what it cost, what the cost went to, and
// where a conversation had to be sent again in full.
const { stepCost, spanCost, sizeOf, loadedOf } = require('./prices'), { comeBack } = require('./back'), { smallJobs } = require('./small'), { failures } = require('./fails'), { spent: trimUse } = require('./spent'), { usage } = require('./report'), { day, dayBefore, total: usedOn } = require('./daily');
const { sessionsOf, helpersOf, runsOf, lead, latest, label, split: partsOf, PARTS } = require('./runs'), { openingOf, filesOf, detailOf, add: addTo, none } = require('./detail');
const POINTS = 500, FILES = 15, SHOWN = 7, RELOADS = 50, BIG = 1000, LONG = 4000, RESULTS = 10;
const BEFORE = [['files', 'CLAUDE.md, rules and memory'], ['skills', 'Skill descriptions'], ['connectors', 'Connectors'], ['agents', 'List of helper agents'], ['hooks', 'Text added by hooks'], ['own', 'Claude Code’s own instructions and tools']];
const DURING = [['writing', 'Claude’s own writing'], ['code', 'Code, files and commands'], ['messages', 'Messages and notes'], ['apps', 'Connected apps'], ['web', 'Web pages'], ['browser', 'Browser and screenshots'], ['agents', 'Reports from helper agents'], ['summary', 'Summaries of shortened conversations']];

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
  // prints: what Claude has read of files and still has in the conversation.
  const out = []; let live = [], prints = new Set();
  for (const x of s.steps) {
    const all = sizeOf(x), room = Math.max(0, all - x.before), sum = x.got.reduce((n, g) => n + g.tokens, 0), fit = sum > room ? room / sum : 1; let at = x.before;
    // Much shorter than before means old parts were dropped, so nothing is assumed to be left.
    if (x.shortened || all < x.before * 0.8) { live = []; prints = new Set(); }
    if (x.shortened) for (const g of x.got) if (g.print) prints.add(g.print);
    const count = inside(x.at);
    if (count) for (const r of live) { r.later += spanCost(x, r.at, r.at + r.tokens); r.again++; }
    for (const g of x.shortened ? [] : x.got) {
      const n = Math.round(g.tokens * fit), r = { name: label(g.tool) + (g.what ? ': ' + g.what : ''), tool: g.tool, what: g.what, tokens: n, at, when: x.at, first: count ? spanCost(x, at, at + n) : 0, later: 0, again: 0, repeat: !!g.print && prints.has(g.print), file: g.file, counted: count };
      if (g.print) prints.add(g.print);
      at += n; if (n >= BIG || r.repeat) { live.push(r); out.push(r); }
    }
  }
  return out.map(r => ({ ...r, cost: r.first + r.later }));
}

// Files that Claude read again while the same text was still in the
// conversation. A changed file, another part of it, or a read after the
// conversation was shortened isn't one of these.
function repeatsOf(results, short) {
  const l = results.filter(r => r.repeat && r.counted), by = new Map(), sum = k => l.reduce((n, r) => n + r[k], 0);
  for (const r of l) { const v = by.get(r.file) || { path: short(r.file), times: 0, tokens: 0, cost: 0 }; v.times++; v.tokens += r.tokens; v.cost += r.cost; by.set(r.file, v); }
  return { count: l.length, files: by.size, tokens: sum('tokens'), cost: sum('cost'), list: [...by.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens).slice(0, FILES) };
}

// Commands that printed a lot, and what they'd have cost cut to 1,000 tokens.
function longOf(results) {
  const l = results.filter(r => r.tool === 'Bash' && r.tokens >= LONG);
  return { count: l.length, cost: l.reduce((n, r) => n + r.cost, 0), cheap: l.reduce((n, r) => n + r.cost * BIG / r.tokens, 0) };
}

// Several projects as one: all of them, or the folders that have the same name.
// parts: those projects. wanted: picks the saved days that go with them by name.
const wide = (core, name, parts, wanted) => ({ key: null, root: null, name, parts, wanted, model: parts.length ? parts[0].model : '', sessions: parts.flatMap(p => p.sessions) });
// A trim belongs to one project, so its saving is worked out there.
function trimsOf({ core, daily }, p, count, until) {
  const list = core.history.list();
  return p.parts.filter(x => list.some(h => h.project === x.key || h.project === x.root)).flatMap(x => usage(x, count, list, daily.days(x), until, trimUse(core, x)).trims);
}
// A file under its project's name, as more than one project can have a file with that name.
function shortIn(parts) {
  const roots = parts.filter(p => p.root).map(p => [p.root + (p.root.includes('\\') ? '\\' : '/'), p.name]).sort((a, b) => b[0].length - a[0].length);
  return f => { const r = roots.find(([root]) => f.startsWith(root)); return r ? `${r[1]}: ${f.slice(r[0].length)}` : f; };
}

function overview({ core, daily }, p, { from, to } = {}, now = Date.now()) {
  const chats0 = p.parts ? sessionsOf(p.parts) : sessionsOf([p]), today = day(now), days = p.parts ? daily.daysOfAll(core.projects, p.wanted, now) : daily.days(p), known = Object.keys(days).sort();
  to = to && to < today ? to : today; from = from && from <= to ? from : dayBefore(to, 6);
  const count = Math.round((new Date(to + 'T12:00') - new Date(from + 'T12:00')) / 864e5) + 1, inside = t => { const d = day(t); return d >= from && d <= to; };
  const until = new Date(to + 'T12:00').getTime(), u = p.parts ? { ...usage(p, count, [], days, until), trims: trimsOf({ core, daily }, p, count, until) } : usage(p, count, core.history.list(), days, until, trimUse(core, p));
  // In more than one project, a session's name alone doesn't say where it was.
  const many = p.parts && new Set(p.parts.map(x => x.name)).size > 1, nameIn = m => many ? `${m.project.name}: ${m.name}` : m.name;
  const cost = { before: {}, during: {} }, results = [], stops = { resent: { times: 0, tokens: 0, cost: 0, list: [] }, shortened: 0, blank: 0 }, reads = new Map(), shots = new Map(), chats = [], sessions = [], points = [], carry = [];
  const add = (side, k, i, n) => { if (n > 0) { const r = cost[side][k] = cost[side][k] || []; r[i] = (r[i] || 0) + n; } };
  // The tokens of these days in the same parts as a run, with their smaller pieces.
  const whole = { steps: 0, helperCount: 0, total: 0, ...Object.fromEntries(PARTS.map(k => [k, 0])), more: none() };
  let sum = 0; const unknown = [];
  for (const m of [...chats0].reverse()) {
    const files = filesOf(core, m.project, now), logs = [m.session, ...helpersOf(core.projects, m)]; if (!logs.some(s => s.steps.some(x => inside(x.at)))) continue;
    const i = sessions.length, row = { name: nameIn(m), at: m.session.steps[0].at, cost: 0, tokens: 0, helpers: logs.length - 1 }; sessions.push(row); chats.push({ name: nameIn(m), session: m.session, helpers: logs.slice(1) });
    // In the order it happened, so the work of helpers is in the line where it was done.
    const parts = new Map(logs.map(s => [s, openingOf(s, files)])); whole.helperCount += logs.slice(1).filter(s => s.steps.some(x => inside(x.at))).length;
    for (const { s, x, n } of logs.flatMap(s => s.steps.map((x, n) => ({ s, x, n }))).filter(v => inside(v.x.at)).sort((a, b) => a.x.at - b.x.at)) {
      const all = x.input + x.read + x.write5m + x.write1h, front = loadedOf(s), c = stepCost(x, front), opening = parts.get(s); row.tokens += all + x.output; whole.total += all + x.output;
      if (s.helper) whole.helpers += all + x.output; else { const k = partsOf(x, front); whole.steps++; for (const p in k) whole[p] += k[p]; addTo(whole.more, detailOf(s, files)[n]); }
      for (const g of x.got) if (g.pictures) { const k = label(g.tool) || 'Another tool'; shots.set(k, (shots.get(k) || 0) + g.pictures); }
      const again = s.helper ? null : resent(x);
      if (again) { stops.resent.times++; stops.resent.tokens += again.tokens; stops.resent.cost += again.cost; stops.resent.list.push({ at: x.at, name: nameIn(m), ...reasonOf(x), ...again }); }
      if (x.shortened && !s.helper) stops.shortened++;
      if (!s.helper && !x.said && x.stop === 'end_turn' && s.steps[n + 1]) stops.blank++;
      if (c) {
        row.cost += c.total; sum += c.total;
        for (const k in opening) add('before', k, i, front ? c.startup * opening[k] / front : 0);
        const quiet = stepCost({ ...x, output: 0 }, front), mix = x.mix || {}, held = Object.values(mix).reduce((a, b) => a + b, 0), work = quiet.total - c.startup;
        add('during', 'writing', i, c.total - quiet.total);
        if (held) for (const k in mix) add('during', k, i, work * mix[k] / held); else add('during', 'messages', i, work);
      }
      if (!s.helper) points.push([i, whole.total, all, !n ? 1 : again ? 2 : x.shortened ? 3 : 0, n + 1]);
    }
    for (const u of m.session.unknown || []) if (inside(u.at)) { row.tokens += u.tokens; row.cost += u.cost || 0; unknown[i] = (unknown[i] || 0) + (u.cost || 0); }
    // Helpers can work on after the last step of the chat, and the chart has to end at the total.
    if (points.length) points[points.length - 1][1] = whole.total;
    for (const s of logs) {
      for (const r of carried(s, inside)) carry.push(r);
      for (const r of s.reads) if (inside(r.at)) { const v = reads.get(r.path) || { path: r.path, times: 0, tokens: 0, most: 0 }; v.times++; v.tokens += r.tokens; v.most = Math.max(v.most, r.tokens); reads.set(r.path, v); }
    }
  }
  // Colors tell sessions apart only while there are few, so the rest share one.
  const big = sessions.map((s, i) => [s.tokens, i]).sort((a, b) => b[0] - a[0]).slice(0, sessions.length > SHOWN + 1 ? SHOWN : SHOWN + 1).map(x => x[1]).sort((a, b) => a - b), seat = sessions.map((_, i) => big.indexOf(i));
  const names = big.map(i => ({ n: i + 1, ...sessions[i] })), rest = sessions.filter((_, i) => seat[i] < 0);
  if (rest.length) names.push({ others: rest.length, cost: rest.reduce((n, s) => n + s.cost, 0), tokens: rest.reduce((n, s) => n + s.tokens, 0) });
  const place = i => seat[i] < 0 ? big.length : seat[i], split = r => { const o = names.map(() => 0); r.forEach((n, i) => { o[place(i)] += n; }); return o; };
  const rows = (side, list) => list.filter(([k]) => cost[side][k]).map(([k, name]) => ({ name, by: split(cost[side][k]) })).sort((a, b) => total(b.by) - total(a.by));
  const total = a => a.reduce((x, y) => x + y, 0), step = Math.max(1, Math.ceil(points.length / POINTS)), last = latest(chats0), runs = last ? lead(runsOf(last.session, helpersOf(core.projects, last)).reverse()) : [];
  const line = points.filter((x, i) => i % step === 0 || x[3] || i === points.length - 1 || points[i + 1][0] !== x[0]).map(([i, ...x]) => [place(i), ...x]);
  for (const r of carry) if (r.tokens >= BIG && r.cost > 0) results.push(r); results.sort((a, b) => b.cost - a.cost);
  // Not rounded to cents, because the page takes shares of these and a small total would become 0.
  const fine = n => +n.toFixed(6), logged = fine(sum + unknown.reduce((a, b) => a + (b || 0), 0)), spent = k => fine(known.filter(d => d >= from && d <= to).reduce((n, d) => n + days[d][k], 0));
  const root = p.root ? p.root + (p.root.includes('\\') ? '\\' : '/') : null;
  const short = p.parts ? shortIn(p.parts) : f => root && f.startsWith(root) ? f.slice(root.length) : f, reasons = {};
  for (const r of stops.resent.list) { const v = reasons[r.why] = reasons[r.why] || { why: r.why, times: 0, tokens: 0, cost: 0 }; v.times++; v.tokens += r.tokens; v.cost += r.cost; }
  return { project: p.name, folders: p.parts && p.parts.length, sameName: p.parts ? 0 : [...core.projects.filter(x => x !== p), ...daily.gone(core.projects, now).filter(x => Object.keys(x.days).length)].filter(x => x.name === p.name).length, older: known.filter(d => d >= from && d <= to && days.older && days.older[d] && usedOn(days.older[d])).length, from, to, days: count, first: known[0] || null, logsStart: u.logsStart, now: u.now, split: whole, lastRun: runs.length ? runs[0].total : null, sessions: names, steps: points.length, line,
    // The days whose logs Claude Code has deleted still count in the totals.
    logged, spent: Math.max(logged, spent('cost')), startupSpent: spent('startupCost'), unknown: unknown.some(Boolean) ? [{ name: 'Counted, but not in the logs', by: split(unknown) }] : [], before: rows('before', BEFORE), during: rows('during', DURING), stops: { ...stops, resent: { ...stops.resent, cost: +stops.resent.cost.toFixed(2), reasons: Object.values(reasons).sort((a, b) => b.cost - a.cost || b.times - a.times), list: stops.resent.list.sort((a, b) => b.at - a.at).slice(0, RELOADS) } },
    results: { cost: results.reduce((n, r) => n + r.cost, 0), count: results.length, list: results.slice(0, RESULTS).map(({ tool, what, at, repeat, file, counted, ...r }) => ({ ...r, name: what ? `${label(tool)}: ${short(what)}` : r.name })) }, small: smallJobs(chats, inside), fails: failures(chats, inside), long: longOf(results),
    looks: { pictures: [...shots.values()].reduce((a, b) => a + b, 0), tokens: [...shots.values()].reduce((a, b) => a + b, 0) * core.adapter.PICTURE, cost: (cost.during.browser || []).reduce((a, b) => a + (b || 0), 0), tools: [...shots].map(([name, pictures]) => ({ name, pictures })).sort((a, b) => b.pictures - a.pictures) }, back: comeBack(many ? chats0.map(m => ({ ...m, name: nameIn(m) })) : chats0, now),
    repeats: repeatsOf(carry, short),
    files: [...reads.values()].sort((a, b) => b.tokens - a.tokens).slice(0, FILES).map(f => ({ ...f, path: short(f.path) })),
    byDay: known.filter(d => d >= from && d <= to).reverse().map(d => ({ day: d, sessions: days[d].sessions, startup: days[d].startup, reread: days[d].reread, total: days[d].startup + days[d].reread + days[d].newInput + days[d].output + days[d].unknown, cost: +days[d].cost.toFixed(2) })),
    trims: u.trims.filter(t => !t.other) };
}

module.exports = { overview, resent, wide };
