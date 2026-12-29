'use strict';
// The price of coming back to an old conversation. Claude keeps a saved copy of
// each conversation for five minutes or an hour. After that, the first new
// message pays for all of it as new.
const { stepCost, sizeOf } = require('./prices');
const SHOWN = 10, WORTH = 20000;
const num = n => Math.round(n).toLocaleString('en-US'), money = n => n < 0.01 ? 'under a cent' : `$${n.toFixed(2)}`;

// What it would cost to go on with each of the newest conversations now.
function comeBack(sessions, now = Date.now()) {
  const out = [];
  for (const { id, name, session: s, last } of sessions) {
    if (out.length >= SHOWN) break;
    // After it was shortened, the log doesn't know its size until the next step.
    if (s.cut) continue;
    const x = s.steps[s.steps.length - 1], tokens = sizeOf(x) + x.output, hour = s.life > 5 * 6e4;
    const price = (n, saved) => { const c = stepCost({ model: x.model, fast: x.fast, input: 0, output: 0, read: saved ? n : 0, write5m: saved || hour ? 0 : n, write1h: !saved && hour ? n : 0 }, 0); return c ? c.total : null; };
    const until = last + s.life, saved = until > now, full = price(tokens, false); if (full === null) continue;
    out.push({ id, name, last, tokens, startup: s.startup, full, fresh: price(s.startup, false), saved: saved ? until : null, cost: saved ? price(tokens, true) : full });
  }
  return out;
}

// The line that Claude Code shows the person when they reopen a conversation.
// Claude Code gives the numbers, so this uses no tokens. Null when there's
// little to save.
async function warning(v, adapter) {
  if (!v || v.prompt_cache_likely_expired !== true || !(v.context_tokens > 0) || !(v.estimated_cache_write_usd > 0)) return null;
  let start = 0; try { const [x] = (await adapter.readLog(v.transcript_path)).steps; start = sizeOf(x); } catch { /* the size of a new chat stays unknown */ }
  if (v.context_tokens - start < WORTH) return null;
  const unit = v.estimated_cache_write_usd / v.context_tokens;
  return `Tokens On Trial: your next message here reloads this whole conversation, about ${num(v.context_tokens)} tokens or ${money(v.estimated_cache_write_usd)} at list price. `
    + (start ? `If you don’t need it, /clear starts fresh for about ${num(start)} tokens or ${money(start * unit)}. ` : 'If you don’t need it, /clear starts fresh for less. ')
    + 'Shortening it with /compact reads it all once too, but makes every message after that cheaper.';
}

module.exports = { comeBack, warning };
