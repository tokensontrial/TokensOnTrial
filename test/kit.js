'use strict';
// Made-up logs for the tests that save, change the logs and read again.
const fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily, total } = require('../src/core/daily');
function world() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-kit-'))), claude = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(home, { recursive: true });
  const w = {
    base, claude, home, daily: new Daily(home), core: null,
    // A folder with its own repository. link: a worktree, whose .git is a file.
    proj(rel, link) { const r = path.join(base, rel); fs.mkdirSync(r, { recursive: true }); if (link) fs.writeFileSync(path.join(r, '.git'), `gitdir: ${link}\n`); else fs.mkdirSync(path.join(r, '.git'), { recursive: true }); return r; },
    log(name, rows, dir = 'p') { const f = path.join(claude, 'projects', dir, name + '.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n'); return f; },
    async load() { const c = w.core = new Core({ dir: claude, historyDir: path.join(home, 'history') }); await c.load(); return c.projects; },
    async save(at) { await w.load(); return w.daily.save(w.core.projects, at); },
    // Every token of every day, for one project.
    async all(i = 0) { await w.load(); return sum(w.daily.days(w.core.projects[i])); },
  };
  return w;
}
const sum = days => Object.values(days).reduce((n, d) => n + total(d), 0);
const say = (cwd, at, text = 'hello there', more) => ({ type: 'user', cwd, timestamp: new Date(at).toISOString(), uuid: 'u' + at + text, promptId: 'p' + at, message: { role: 'user', content: text }, ...more });
const rep = (cwd, at, id, input, output, { request, model = 'claude-opus-5-6', stop = 'end_turn', content = [{ type: 'text', text: 'ok' }] } = {}) => ({ type: 'assistant', cwd, timestamp: new Date(at).toISOString(), requestId: request || 'r' + id, message: { id, model, stop_reason: stop, usage: { input_tokens: input, output_tokens: output }, content } });
const counted = (session, at, tokens) => ({ type: 'cost-state', sessionId: session, modelUsage: { x: { inputTokens: tokens } }, timestamp: new Date(at).toISOString() });
module.exports = { world, say, rep, counted, sum };
