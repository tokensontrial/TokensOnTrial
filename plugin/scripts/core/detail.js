'use strict';
// Splits the four parts of a step further: startup into files, skills and so on,
// the conversation into what it holds, new material into where it came from, and
// Claude's writing into words, commands and thinking. The log gives one size for
// each part, so the split is an estimate from the length of the texts. The pieces
// are whole numbers that always add up to the part they belong to.
const { split } = require('./runs'), { loadedOf } = require('./prices'), md = require('./markdown');
const GROUPS = ['startup', 'reread', 'newInput', 'output'];
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

// How big each part of the opening was. What isn't in the log is what's left.
function openingOf(s, files) {
  const model = s.steps[0] ? s.steps[0].model : '', size = (n, kind) => md.estimate(n, kind, model);
  const chars = (k, kind) => size(s.opening.filter(o => o.kind === k).reduce((n, o) => n + (o.text || '').length, 0), kind);
  const listed = size(s.opening.flatMap(o => o.files || []).reduce((n, f) => n + f.chars, 0), 'prose');
  const out = { files: s.helper ? listed : Math.max(listed, files), skills: chars('skills', 'list'), agents: chars('agents', 'list'), hooks: chars('hooks', 'prose'),
    connectors: size(s.opening.flatMap(o => Object.values(o.servers || {})).reduce((n, v) => n + v.chars, 0), 'connector') };
  const whole = loadedOf(s), all = sum(out), fit = all > whole && all ? whole / all : 1;
  for (const k in out) out[k] *= fit;
  return { ...out, own: Math.max(0, whole - all) };
}

// Divides n over the weights, in whole numbers. Without any weight it's all "other".
function share(n, weights) {
  const all = sum(weights), out = {}; if (n <= 0) return out; if (!(all > 0)) return { other: n };
  const l = Object.entries(weights).filter(([, w]) => w > 0).map(([k, w]) => ({ k, whole: Math.floor(n * w / all), rest: (n * w / all) % 1 }));
  let left = n - l.reduce((a, x) => a + x.whole, 0); l.sort((a, b) => b.rest - a.rest);
  for (const x of l) { const v = x.whole + (left > 0 ? 1 : 0); left--; if (v) out[x.k] = v; }
  return out;
}
// Texts that come to less than n leave a rest that the log doesn't name.
const fill = (n, sizes, rest) => { const all = sum(sizes); return share(n, all < n ? { ...sizes, [rest]: (sizes[rest] || 0) + n - all } : sizes); };

function add(to, from) { for (const g of GROUPS) for (const k in from[g]) { to[g][k] = (to[g][k] || 0) + from[g][k]; } return to; }
const none = () => Object.fromEntries(GROUPS.map(g => [g, {}]));

// The log reader sizes a result like prose, at 3.5 characters a token. In 617 real
// steps that added only command results it was 2.3, so here they count for more.
const MORE = 3.5 / 2.3, DENSE = ['code', 'apps', 'web'];
// What Claude Code adds in between is in the log, but not whether all of it was
// sent. So it only gets a row as far as the other texts leave room for it.
const EXTRA = ['attached', 'loaded', 'hooks'];
function fit(n, sizes) {
  const sure = Object.fromEntries(Object.entries(sizes).filter(([k]) => !EXTRA.includes(k)).map(([k, v]) => [k, DENSE.includes(k) ? v * MORE : v])), extra = Object.fromEntries(EXTRA.map(k => [k, (sizes[k] || 0) * (k === 'attached' ? MORE : 1)])), room = Math.max(0, n - sum(sure)), all = sum(extra), scale = all > room ? room / all : 1;
  for (const k in extra) extra[k] *= scale; return { ...sure, ...extra };
}

// One entry for each step of a session, in the same order.
const saved = new WeakMap();
function detailOf(s, files = 0) {
  const had = saved.get(s); if (had && had.files === files && had.steps === s.steps.length) return had.list;
  const loaded = loadedOf(s), opening = openingOf(s, files); let held = {}, was = null;
  const list = s.steps.map(x => {
    const k = split(x, loaded), all = y => ({ ...y.mix, ...y.plus }), mix = all(x), base = x.shortened || !was ? {} : all(was), came = {};
    // A session that goes on from another log starts with a conversation in it.
    if (!was && k.reread) held = fit(k.reread, mix); else for (const c in mix) if (c !== 'writing') came[c] = Math.max(0, mix[c] - (base[c] || 0));
    const wrote = x.wrote || {}, thought = typeof x.thought === 'number' ? Math.min(x.thought, k.output) : null;
    const output = thought === null ? fill(k.output, { words: wrote.words || 0, tools: wrote.tools || 0 }, 'thinking')
      : add(none(), { output: { ...share(k.output - thought, wrote.words || wrote.tools ? wrote : { words: 1 }), ...(thought && { thinking: thought }) } }).output;
    const d = { startup: share(k.startup, opening), reread: share(k.reread, held), newInput: fill(k.newInput, fit(k.newInput, came), 'other'), output };
    // All of this is in the conversation from the next step on.
    held = { ...d.reread }; for (const c in d.newInput) held[c] = (held[c] || 0) + d.newInput[c]; held.writing = (held.writing || 0) + k.output; was = x;
    return d;
  });
  saved.set(s, { files, steps: s.steps.length, list }); return list;
}

// The size of the instruction files of a project as they are now, for sessions
// whose log doesn't list them. The page asks often, so it's kept for a minute.
const sizes = new WeakMap();
function filesOf(core, p, now = Date.now()) {
  const had = sizes.get(p); if (had && now - had.at < 6e4) return had.n;
  let n = 0; try { n = core.setupOf(p).files.reduce((a, f) => a + f.tokens, 0); } catch { /* the folder is gone */ }
  sizes.set(p, { at: now, n }); return n;
}
module.exports = { detailOf, openingOf, filesOf, add, none, GROUPS };
