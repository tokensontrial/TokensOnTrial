'use strict';
// List prices in US dollars per million tokens, from
// https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-22).
// read = price of a cache hit as a multiple of the input price.
const P = (input, output, read = 0.1) => ({ input, output, read });
const PRICES = {
  'fable-5-2': P(8, 40, 0.025), 'mythos-5-2': P(8, 40, 0.025),
  'fable-5-1': P(10, 50, 0.025), 'mythos-5-1': P(10, 50, 0.025),
  'fable-5': P(10, 50), 'mythos-5': P(10, 50),
  'opus-5-6': P(4, 20, 0.05), 'opus-5-5': P(4, 20, 0.05), 'opus-5': P(5, 25),
  'opus-4-8': P(5, 25), 'opus-4-7': P(5, 25), 'opus-4-6': P(5, 25), 'opus-4-5': P(5, 25),
  'opus-4-1': P(15, 75), 'opus-4': P(15, 75),
  'sonnet-5-6': P(2, 10, 0.05), 'sonnet-5-5': P(2, 10, 0.05), 'sonnet-5': P(2, 10),
  'sonnet-4-6': P(3, 15), 'sonnet-4-5': P(3, 15), 'sonnet-4': P(3, 15),
  'haiku-5-5': P(0.1, 0.5), 'haiku-4-5': P(1, 5),
};
const WRITE_5M = 1.25, WRITE_1H = 2;

function priceFor(model) {
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model || '');
  return m ? PRICES[m[1] + '-' + m[2] + (m[3] ? '-' + m[3] : '')] || null : null;
}

const sizeOf = step => step.input + step.read + step.write5m + step.write1h;
function unitOf(step, p) {
  let unit = p.input / 1e6;
  if (/haiku-5-5/.test(step.model) && sizeOf(step) > 100000) unit *= 5;
  return step.fast ? unit * 2 : unit;
}

// What one stretch of the conversation cost in one step. The front is served
// from the cache first, then comes what was saved to it, then plain input.
function spanCost(step, from, to) {
  const p = priceFor(step.model); if (!p) return 0;
  const written = step.write5m + step.write1h, a = step.read, b = a + written, part = (x, y) => Math.max(0, Math.min(to, y) - Math.max(from, x));
  const writeRate = written ? (step.write5m * WRITE_5M + step.write1h * WRITE_1H) / written : 0;
  return unitOf(step, p) * (part(0, a) * p.read + part(a, b) * writeRate + part(b, sizeOf(step)));
}

// What loaded before the person said anything. startup is the measured size of
// the first step, which holds their first message too, so that is taken off.
const loadedOf = s => s.loaded === undefined ? s.startup : s.loaded;

// Cost of one step, split into the part that was there before any work started
// and the rest. Returns null for a model that is not in the table.
function stepCost(step, startupTokens) {
  const p = priceFor(step.model);
  if (!p) return null;
  const unit = unitOf(step, p);
  const total = unit * (step.input + step.read * p.read + step.write5m * WRITE_5M + step.write1h * WRITE_1H + step.output * (p.output / p.input));
  // Startup content sits at the front of the context.
  return { total, startup: spanCost(step, 0, startupTokens) };
}

// Tokens don't all cost the same, so a raw count can mislead. The weighted count
// says how many new tokens would have cost as much, on the same model: a
// re-read token counts for a small part of one, and a written token for several.
function weigh(steps) {
  const kinds = { again: { tokens: 0, weighted: 0 }, saved: { tokens: 0, weighted: 0 }, fresh: { tokens: 0, weighted: 0 }, written: { tokens: 0, weighted: 0 } }; let cost = 0, known = true;
  for (const x of steps) {
    const p = priceFor(x.model), rate = p ? unitOf(x, p) / (p.input / 1e6) : 0; if (!p) known = false;
    const add = (k, n, w) => { kinds[k].tokens += n; kinds[k].weighted += w * rate; };
    add('again', x.read, x.read * (p ? p.read : 0)); add('saved', x.write5m + x.write1h, x.write5m * WRITE_5M + x.write1h * WRITE_1H);
    add('fresh', x.input, x.input); add('written', x.output, x.output * (p ? p.output / p.input : 0));
    if (p) cost += stepCost(x, 0).total;
  }
  const all = k => Object.values(kinds).reduce((n, v) => n + v[k], 0);
  return { tokens: all('tokens'), weighted: known ? all('weighted') : null, cost: known ? cost : null, kinds };
}

module.exports = { loadedOf, weigh, priceFor, stepCost, spanCost, sizeOf };
