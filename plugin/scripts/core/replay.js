'use strict';
// Works out what past sessions would have cost with other limits, from the logs
// alone. It can't see the files Claude would have had to read again after a
// summary, so a saving is always "at most".
const { stepCost, spanCost, sizeOf } = require('./prices'), { middle } = require('./daily'), { LIMITS } = require('./limits');
const HOUR = 36e5, GUESS = 20000, WRITTEN = 4000;

// What was left after a summary, on top of startup. It's measured where this
// project's own logs show one, and otherwise a guess.
function kept(sessions) {
  const seen = sessions.filter(s => !s.helper).flatMap(s => s.steps.filter(x => x.shortened).map(x => sizeOf(x) - s.startup)).filter(n => n > 0);
  return { keeps: seen.length ? Math.round(middle(seen)) : GUESS, measured: seen.length > 0 };
}
// Claude reads the whole conversation from its saved copy and writes a summary.
const summary = (x, size) => stepCost({ model: x.model, fast: x.fast, input: 0, read: size, write5m: 0, write1h: 0, output: WRITTEN }, 0).total;

// Right after a summary a chat still holds its opening and the summary. A limit
// close to that would sum it up again and again, so it needs room to work in.
const ROOM = 0.8, fits = (limit, opening, keeps) => opening + keeps <= limit * ROOM;

function again(s, set, keeps, inside, now) {
  // This one chat is too big for the limit, so nothing sensible can be worked out for it.
  const limitOf = set.long || set.idle, stuck = !fits(limitOf, s.startup, keeps); if (stuck) set = {};
  let gone = 0, cost = 0, times = 0; const { steps } = s;
  const add = (x, n) => { if (inside(x.at)) cost += n; };
  for (let i = 0; i < steps.length; i++) {
    const x = steps[i], c = stepCost(x, 0), all = sizeOf(x), last = steps[i - 1]; if (!c) continue;
    if (x.shortened || all < x.before * 0.8) gone = 0;
    const was = x.before - gone, room = was - s.startup - keeps, can = last && !x.shortened && room > 0 && stepCost(last, 0);
    const rested = can && set.idle && x.prior.life === HOUR && x.prior.gap > HOUR && was >= set.idle && was < set.idleNow;
    if (rested || (can && set.long && all - gone > set.long)) {
      gone += room; const size = all - gone, front = rested ? 0 : Math.min(s.startup, x.read), hour = rested || x.write1h > x.write5m;
      add(x, summary(last, was) + stepCost({ ...x, input: 0, read: front, write5m: hour ? 0 : size - front, write1h: hour ? size - front : 0 }, 0).total); if (inside(x.at)) times++;
    } else add(x, c.total - spanCost(x, s.startup, s.startup + gone));
  }
  // An idle chat is shortened whether or not the person comes back to it.
  const end = steps[steps.length - 1], size = sizeOf(end) + end.output - gone;
  if (set.idle && s.life === HOUR && !s.cut && now - end.at > HOUR && size >= set.idle && size < set.idleNow && size - s.startup > keeps && stepCost(end, 0)) { add(end, summary(end, size)); if (inside(end.at)) times++; }
  return { cost, times, stuck: stuck && s.steps.some(x => inside(x.at) && sizeOf(x) > (limitOf || Infinity)) };
}

// The most helpers of one conversation that worked at the same time.
function busiest(helpers) {
  const by = new Map(); for (const h of helpers) { const k = h.file.split(/[\\/]subagents[\\/]/)[0]; by.set(k, [...(by.get(k) || []), [h.steps[0].at, 1], [h.steps[h.steps.length - 1].at + 1, -1]]); }
  let most = 0; for (const v of by.values()) { let n = 0; for (const [, d] of v.sort((a, b) => a[0] - b[0] || a[1] - b[1])) most = Math.max(most, n += d); }
  return most;
}

// What a chat here usually opens with. The newest one counts too, as that's how it is now.
function openingOf(main) {
  const all = main.filter(s => s.startup); if (!all.length) return 0;
  const newest = all.reduce((a, b) => b.steps[0].at > a.steps[0].at ? b : a); return Math.round(Math.max(middle(all.map(s => s.startup)), newest.startup));
}

function replay(p, limits, { days = 30, now = Date.now() } = {}) {
  const inside = t => t >= now - days * 864e5, used = p.sessions.filter(s => s.steps.some(x => inside(x.at))), main = used.filter(s => !s.helper), helpers = used.filter(s => s.helper), k = kept(p.sessions), opening = openingOf(main);
  const sum = list => list.reduce((n, s) => n + s.steps.filter(x => inside(x.at)).reduce((m, x) => { const c = stepCost(x, 0); return m + (c ? c.total : 0); }, 0), 0), mine = sum(main), theirs = sum(helpers);
  const tryOne = (id, v) => { const set = { [id]: v, idleNow: limits.idle || 200000 }, r = main.map(s => again(s, set, k.keeps, inside, now)); return { value: v, saves: mine - r.reduce((n, x) => n + x.cost, 0), times: r.reduce((n, x) => n + x.times, 0), didntFit: r.filter(x => x.stuck).length || undefined }; };
  return { days, sessions: main.length, cost: mine + theirs, helperCost: theirs, helperCount: helpers.length, mostHelpers: busiest(helpers), opening, ...k,
    limits: LIMITS.map(l => {
      if (l.id === 'helpers') return { id: l.id, now: limits[l.id], options: l.choices.map(value => ({ value })) };
      const good = l.choices.filter(v => fits(v, opening, k.keeps)), leftOut = l.choices.filter(v => !good.includes(v));
      return { id: l.id, now: limits[l.id], options: good.map(v => tryOne(l.id, v)), leftOut: leftOut.length ? leftOut : undefined };
    }) };
}

module.exports = { replay, fits };
