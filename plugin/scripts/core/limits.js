'use strict';
// Three of Claude Code's own settings that decide how long a conversation gets
// and how many helpers run. Each is written to this project's own settings
// file, shown first and kept in the history, so it can be undone.
// From https://code.claude.com/docs/en/env-vars and /settings-reference (read 2026-12-23).
const fs = require('fs'), path = require('path');
const { readFile } = require('./history'), edits = require('./edits');
const fail = m => { throw new Error(m); }, num = n => n.toLocaleString('en-US');
const LIMITS = [
  { id: 'idle', env: 'CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', usual: 200000, least: 100000, choices: [100000, 150000], title: v => `Idle conversations shortened from ${num(v)} tokens` },
  { id: 'long', key: 'autoCompactWindow', usual: null, least: 100000, choices: [100000, 150000, 200000, 300000], title: v => `Long conversations shortened at ${num(v)} tokens` },
  { id: 'helpers', env: 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS', usual: 64, least: 1, choices: [3, 5, 10], title: v => `At most ${num(v)} helper agents at once` },
];
const NAMES = { idle: 'Idle limit', long: 'Conversation limit', helpers: 'Number of helpers' };

const parse = f => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const valueIn = (j, l) => { const v = l.env ? j.env && j.env[l.env] : j[l.key], n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

// What applies now. The project's private file wins, then its shared one, then the person's own.
function now(adapter, dir, root) {
  const files = adapter.settingsFiles(dir, root), all = files.map(parse), mine = all[all.length - 1];
  return LIMITS.map(l => {
    const set = all.map(j => valueIn(j, l)).filter(Boolean).pop() || null, v = set === null ? l.usual : Math.max(set, l.least);
    // These two beat a conversation limit in a settings file.
    const beaten = l.id === 'long' && (process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW || all.some(j => j.env && j.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW)) ? 'This computer also sets CLAUDE_CODE_AUTO_COMPACT_WINDOW, which wins over this.'
      : l.id === 'long' && Object.values(mine.modelSettings || {}).some(m => m && m.autoCompactWindow) ? 'A size picked with /autocompact wins over this for its model.'
        : l.id === 'idle' && all.map(j => j.idleCompaction).filter(x => typeof x === 'boolean').pop() === false ? 'Shortening idle conversations is turned off, so this does nothing.' : undefined;
    return { id: l.id, name: NAMES[l.id], now: v, usual: l.usual, here: valueIn(mine, l) !== null, choices: l.choices, note: beaten };
  });
}

// value: a number, or null to take this project's own setting out again.
function plan(adapter, root, id, value) {
  const l = LIMITS.find(x => x.id === id) || fail('That limit isn’t known. Use idle, long or helpers.');
  if (value !== null && (!Number.isInteger(value) || value < l.least || value > 1e7)) fail(`That has to be a whole number, at least ${num(l.least)}.`);
  const file = path.join(root, '.claude', 'settings.local.json');
  const list = edits.planValue(file, l.env ? { key: 'env', name: l.env } : { key: l.key }, value === null ? null : l.env ? String(value) : value, readFile);
  return { list, title: value === null ? `${NAMES[id]} back to the usual` : l.title(value), code: edits.codeOf(list) };
}

module.exports = { LIMITS, now, plan };
