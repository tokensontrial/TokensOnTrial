'use strict';
// How much of the plan's 5-hour and weekly limits is used. Claude Code tells
// only its status line, so this adds one, shown first and only with a yes.
// From https://code.claude.com/docs/en/statusline (read 2026-12-31).
const fs = require('fs'), path = require('path');
const { readFile, writeFile, ownFolder } = require('./history'), edits = require('./edits'), line = require('./plan-line');
const fail = m => { throw new Error(m); };
const folder = home => path.join(home, 'plan'), script = home => path.join(folder(home), 'line.js'), settingsOf = core => path.join(core.dir, 'settings.json');
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) || {}; } catch { return {}; } };

// Git Bash and PowerShell both read a path with forward slashes, and both start node by its name.
function command(home) {
  const f = script(home).replace(/\\/g, '/'); if (/["`$\r\n]/.test(f)) fail('The path of your home folder has a character that a status line can’t hold, so this can’t be turned on.');
  return `node "${f}"`;
}
const isOurs = (v, home) => !!v && typeof v === 'object' && typeof v.command === 'string' && v.command.includes(script(home).replace(/\\/g, '/'));

function status({ home, core }, now = Date.now()) {
  const v = json(settingsOf(core)).statusLine, on = isOurs(v, home), saved = on ? line.read(path.join(folder(home), 'plan.json')) : {};
  const one = k => { const x = saved[k]; return x && Number.isFinite(x.used) && Number.isFinite(x.resets) ? { used: x.used, resets: x.resets * 1000, at: x.at, over: x.resets * 1000 <= now } : null; };
  return { on, other: !!v && !on, five: one('five_hour'), week: one('seven_day') };
}

function change({ home, core }, on) {
  const f = settingsOf(core), s = status({ home, core });
  if (on && s.other) fail('You already have a status line of your own in Claude Code, so it’s left alone. There can be only one.');
  const list = s.on === on ? [] : edits.planValue(f, { key: 'statusLine' }, on ? { type: 'command', command: command(home) } : null, readFile);
  return { list, code: edits.codeOf(list) };
}
function preview(at, on) { const c = change(at, on); return { code: c.code, files: c.list.map(x => ({ file: x.path, isNew: x.before === null, rows: edits.rowsOf(x) })) }; }
function apply(at, on, code) {
  const c = change(at, on); if (!c.list.length) return status(at);
  if (c.code !== code) fail('Your settings file changed since you looked. Nothing was saved. Try again.');
  if (on) copy(at.home);
  for (const x of c.list) { fs.mkdirSync(path.dirname(x.path), { recursive: true }); writeFile(x.path, x.after); }
  if (!on) fs.rmSync(folder(at.home), { recursive: true, force: true });
  return status(at);
}
function copy(home) { ownFolder(home); fs.mkdirSync(folder(home), { recursive: true }); writeFile(script(home), fs.readFileSync(path.join(__dirname, 'plan-line.js'), 'utf8')); }
// After an update, and when the person took the status line out by hand.
function refresh(at) { if (status(at).on) { if (readFile(script(at.home)) !== readFile(path.join(__dirname, 'plan-line.js'))) copy(at.home); } else fs.rmSync(folder(at.home), { recursive: true, force: true }); }

module.exports = { status, preview, apply, refresh };
