'use strict';
// Helper agents that failed or were stopped, and requests that Claude Code sent
// again without saying so. What was lost is counted in tokens, in weighted
// tokens, and in dollars.
const { weigh } = require('./prices');
const SHOWN = 20, KINDS = ['again', 'saved', 'fresh', 'written'];
const DECLINED = /doesn.t want to proceed|tool use was rejected|interrupted by user/i;
const REASONS = [
  [/agent type .* not found/i, 'Claude asked for a kind of helper that doesn’t exist.'],
  [/\b(401|403)\b|authenticat|permission_error/i, 'Claude’s service refused the request. The sign-in or its permissions may be the cause.'],
  [/\b429\b|rate.?limit|(usage|session|weekly) limit/i, 'It ran into a usage limit.'],
  [/too long|context (window|limit)|max.?tokens/i, 'It ran out of room in its conversation.'],
  [/\b5\d\d\b|overloaded/i, 'Claude’s service was busy or had a problem.'],
  [/connection|network|econn|socket|timed? ?out/i, 'The connection dropped.'],
];
const reasonOf = (text, stopped) => stopped ? 'It was stopped before it finished.' : (REASONS.find(([r]) => r.test(text)) || [0, 'It stopped with an error.'])[1];

// Every helper that a chat sent out, with how it ended. The chat's log holds
// the request and the outcome, and the helper's own log holds what it used.
function sentIn(session, helpers) {
  const logs = [session, ...helpers], ends = Object.assign({}, ...logs.map(l => l.ends)), out = [];
  for (const s of logs.flatMap(l => l.sent)) {
    const h = helpers.find(h => h.callId === s.id) || helpers.find(h => h.agent && h.agent === s.agent), last = ends[(h && h.agent) || s.agent], steps = h ? h.steps : [];
    // The newest word on it counts: a helper can fail, go on, and finish.
    const end = last && (!s.failed || last.at >= s.failed.at) ? last : s.failed, declined = !!end && DECLINED.test(end.text);
    if (declined && !steps.length) continue;
    const failed = !!end && end.status !== 'completed', resumed = failed ? steps.some(x => x.at > end.at) : !!s.failed && !!end;
    out.push({ ...s, steps, at: end ? end.at : s.at, failed: failed && !resumed, resumed, stopped: declined || (!!end && end.status === 'killed'), text: end ? end.text : '' });
  }
  return out.sort((a, b) => a.sentAt - b.sentAt);
}

const sum = l => l.reduce((t, w) => { t.tokens += w.tokens; t.weighted += w.weighted || 0; t.cost += w.cost || 0; for (const k of KINDS) { t.kinds[k].tokens += w.kinds[k].tokens; t.kinds[k].weighted += w.kinds[k].weighted || 0; } return t; }, { tokens: 0, weighted: 0, cost: 0, kinds: Object.fromEntries(KINDS.map(k => [k, { tokens: 0, weighted: 0 }])) });

// What a reply that was cut off may have used. Claude had read the whole
// conversation again by then, but the log doesn't say how far it got.
function dropped(session) {
  const by = new Map(session.steps.map(x => [x.id, x]));
  return session.retries.filter(r => r.dropped).map(r => ({ at: r.at, step: by.get(r.next) })).filter(r => r.step).map(r => ({ at: r.at, ...weigh([{ ...r.step, output: 0 }]) }));
}

// The page asks for every run of a session by itself. What is the same for all of them is worked out once.
const kept = new WeakMap(), once = (k, name, f) => { const m = kept.get(k) || {}; kept.set(k, m); return m[name] || (m[name] = f()); };

function failures(chats, inside) {
  const list = [], retries = [], drops = [], ends = []; let sent = 0, resumed = 0;
  for (const { name, session, helpers } of chats) {
    const all = once(helpers, session.file || 'sent', () => sentIn(session, helpers));
    for (const s of all) {
      if (!inside(s.at)) continue; sent++; if (s.resumed) resumed++; if (!s.failed) continue;
      // The same job sent again after it failed. That one is the real work, so it's shown but not added to the loss.
      const next = all.filter(x => x.sentAt > s.at && x.prompt === s.prompt), w = weigh(s.steps);
      list.push({ at: s.at, name: s.what || 'A helper agent', chat: name, why: reasonOf(s.text, s.stopped), stopped: s.stopped, steps: s.steps.length, ...w,
        again: next.length ? { times: next.length, worked: next.some(x => !x.failed), tokens: next.reduce((n, x) => n + weigh(x.steps).tokens, 0), cost: next.reduce((n, x) => n + (weigh(x.steps).cost || 0), 0) } : null });
    }
    retries.push(...session.retries.filter(r => inside(r.at))); drops.push(...once(session, 'dropped', () => dropped(session)).filter(r => inside(r.at))); ends.push(...session.gaveUp.filter(g => inside(g.at)));
  }
  const cut = retries.filter(r => r.dropped).length, { kinds, ...upTo } = sum(drops);
  return { helpers: { sent, count: list.length, stopped: list.filter(x => x.stopped).length, again: list.filter(x => x.again).length, resumed, ...sum(list), list: list.sort((a, b) => b.tokens - a.tokens || b.at - a.at).slice(0, SHOWN) },
    retries: { times: retries.length, refused: retries.length - cut, dropped: cut, waited: retries.reduce((n, r) => n + r.wait, 0), gaveUp: ends.length, upTo } };
}

// The same for one run, for the line under its breakdown. Null when all went well.
function failedRun(chat, from, to) {
  const f = failures([chat], t => t >= from && t < to), h = f.helpers;
  return h.count || f.retries.times ? { helpers: h.count, tokens: h.tokens, weighted: Math.round(h.weighted), retries: f.retries.times } : null;
}

module.exports = { failures, failedRun };
