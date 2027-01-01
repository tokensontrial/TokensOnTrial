'use strict';
// Ways of working that cost more than they need to, found in the last 30 days
// of logs, and a rule for the project's instruction file where a rule can help.
// Claude treats such a rule as guidance. It can't change the model by itself.
const fs = require('fs'), path = require('path');
const { overview } = require('./overview'), { dayBefore, day } = require('./daily'), { readFile } = require('./history'), edits = require('./edits'), md = require('./markdown');
const DAYS = 30, TIMES = 3, SHARE = 0.01, HEAD = 'Saving tokens', fail = m => { throw new Error(m); };
const many = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

const HABITS = [
  { id: 'small-chats', title: 'Quick jobs in a chat on a big model', of: o => o.small.kinds.chat, found: h => `${many(h.times, 'chat')} on a big model only looked things up or made a small edit.`,
    tip: 'For a quick job, type /model sonnet before your first message.',
    rule: 'If my first message in a chat is a quick lookup or a small edit and you’re an Opus or larger model, do it, then add one line saying that `/model sonnet` in a new chat costs less for jobs like this.' },
  { id: 'small-helpers', title: 'Helper agents on a big model for quick jobs', of: o => o.small.kinds.helper, found: h => `${many(h.times, 'helper agent')} on a big model only looked things up or made a small edit.`,
    tip: 'Ask Claude to use Sonnet for helper agents that only search.',
    rule: 'When you start a helper agent that only looks things up or makes one or two small edits, set its model to `sonnet`.' },
  { id: 'long-output', title: 'Commands that print a lot', of: o => o.long, found: h => `${many(h.times, 'command')} printed over 4,000 tokens each, and all of it was sent again at every later step.`,
    tip: 'Ask for only the lines that matter, such as the errors.',
    rule: 'Keep command output short. Filter it or show only the end, unless you need all of it.' },
  { id: 'repeat-reads', title: 'Reading the same file again', of: o => ({ ...o.repeats, cheap: 0 }), found: h => `${many(h.times, 'time')} Claude read a file again that was still in the conversation, unchanged.`,
    tip: 'Ask Claude to use what it has already read. It should read a file again only after it changed.',
    rule: 'Don’t read a file again if its text is still in this conversation and it hasn’t changed. Use what you have, or read only the lines you’re missing.' },
  { id: 'screenshots', title: 'Many screenshots', of: o => ({ count: o.looks.pictures, cost: o.looks.cost }), found: h => `Claude looked at ${many(h.times, 'picture')}. The cost includes browser text.`, times: 10, share: 0.05,
    tip: 'Ask for a screenshot only when the look matters.',
    rule: 'Check a page by reading its text. Take a screenshot only when how it looks matters.' },
  { id: 'breaks', title: 'Coming back to old chats', of: o => why(o, 'break'), found: h => `${many(h.times, 'time')} you came back after a break, and the whole chat was paid for again.`,
    tip: 'When a task is done, type /clear before the next one.',
    rule: 'When a task is finished, say in one line that it’s a good time to type `/clear` before starting something else.' },
  { id: 'switching', title: 'Changing model in the middle of a chat', of: o => { const a = why(o, 'model'), b = why(o, 'speed'); return { count: a.count + b.count, cost: a.cost + b.cost }; }, found: h => `${many(h.times, 'time')} the model or fast mode changed in the middle of a chat, and the whole chat was paid for again.`,
    tip: 'Pick the model before your first message. A rule can’t help here, because only you can change it.', rule: null },
];
const why = (o, k) => { const r = o.stops.resent.reasons.find(x => x.why === k); return r ? { count: r.times, cost: r.cost } : { count: 0, cost: 0 }; };
const flat = t => t.replace(/\s+/g, ' ');

// The file that Claude Code reads for this project. One that only points to
// another file isn't where the rules are kept.
function target(setup, root) {
  const at = p => { const f = path.join(root, p); try { return fs.realpathSync(f); } catch { return f; } }, find = p => setup.files.find(f => f.path === at(p));
  const own = find('CLAUDE.md') || find(path.join('.claude', 'CLAUDE.md')), agents = find('AGENTS.md');
  if (own && agents && !own.text.replace(/^\uFEFF/, '').replace(/^\s*@\S+\s*$/gm, '').trim()) return agents.path;
  return (own || agents || { path: path.join(fs.realpathSync(root), 'CLAUDE.md') }).path;
}

function find(ctx, p, now = Date.now()) {
  const o = overview(ctx, p, { from: dayBefore(day(now), DAYS - 1) }, now), here = !!p.root && fs.existsSync(p.root), setup = here ? ctx.core.setupOf(p) : { files: [] };
  const list = HABITS.map(({ of, found, times = TIMES, share = SHARE, ...h }) => {
    const v = of(o); if (v.count < times || !(v.cost > 0) || v.cost < share * o.logged) return null;
    const has = h.rule && setup.files.find(f => flat(f.text).includes(flat(h.rule)));
    return { ...h, times: v.count, cost: v.cost, saves: v.cheap === undefined ? null : v.cost - v.cheap, found: found({ times: v.count }), adds: h.rule ? md.estimateTokens(`- ${h.rule}\n`) : 0, already: has ? path.basename(has.path) : null };
  }).filter(Boolean).sort((a, b) => !!a.already - !!b.already || b.cost - a.cost);
  return { project: p.name, days: DAYS, cost: o.logged, spent: o.spent, missing: !here, list };
}

// Adds the picked rules under one heading, so they stay together.
function plan(ctx, p, ids, now) {
  const { list } = find(ctx, p, now), setup = ctx.core.setupOf(p);
  const picked = [...new Set(ids)].map(id => list.find(h => h.id === id) || fail(HABITS.some(h => h.id === id) ? 'That habit no longer shows up in the last 30 days.' : `There is no habit “${id}”. Run habits to list them.`));
  for (const h of picked) { if (!h.rule) fail(`${h.title}: there is no rule for this one. ${h.tip}`); if (h.already) fail(`That rule is already in ${h.already}.`); }
  if (!picked.length) fail('Pick at least one rule.');
  const file = target(setup, p.root), before = readFile(file), text = before || '', eol = text.includes('\r\n') ? '\r\n' : '\n', rows = picked.map(h => `- ${h.rule}`);
  const lines = md.splitLines(text), kinds = md.annotate(lines), at = lines.findIndex((l, i) => kinds[i] === 'text' && new RegExp(`^#{1,6}\\s+${HEAD}\\s*$`, 'i').test(l));
  let after;
  if (at < 0) after = `${text}${text && !/\n$/.test(text) ? eol : ''}${text.trim() && !/\n\r?\n$/.test(text) ? eol : ''}## ${HEAD}${eol}${eol}${rows.join(eol)}${eol}`;
  else {
    let end = lines.findIndex((l, i) => i > at && kinds[i] === 'text' && /^#{1,6}\s/.test(l)); if (end < 0) end = lines.length;
    while (end > at + 1 && !lines[end - 1].trim()) end--;
    const head = lines.slice(0, end).join('');
    after = `${head}${/\n$/.test(head) ? '' : eol}${end === at + 1 ? eol : ''}${rows.join(eol)}${eol}${lines.slice(end).join('')}`;
  }
  // Counted from the edit itself, because the first rule brings its heading too.
  const changes = [{ path: file, before, after }], adds = md.estimate(after.length - text.length);
  return { list: changes, titles: picked.map(h => `Rule added: ${h.title.replace(/^./, c => c.toLowerCase())}`), adds, code: edits.codeOf(changes) };
}

module.exports = { HABITS, find, plan };
