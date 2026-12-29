'use strict';
// Asks the person's own Claude Code one thing, without saving a session.
const { spawn } = require('child_process'), { claudeProgram, safeEnv } = require('./program');

function ask({ cwd, prompt, model, args = [], minutes }) {
  return new Promise(done => {
    let cmd; try { cmd = claudeProgram(); } catch { return done({ ok: false, error: 'The claude command isn’t installed on this computer.' }); }
    // Windows starts the claude command through a shell, so each value is quoted.
    const win = process.platform === 'win32' && !/\.exe$/i.test(cmd), q = s => win && !/^--?[\w-]+$/.test(s) ? `"${s}"` : s;
    const all = ['-p', '--output-format', 'json', '--no-session-persistence', ...args, ...(model ? ['--model', model] : [])].map(q);
    const env = safeEnv(); delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
    const c = spawn(win ? `"${cmd}"` : cmd, all, { cwd, env, shell: win, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { err += `stopped after ${minutes} minutes`; c.kill(); }, minutes * 6e4);
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d);
    c.on('error', e => { clearTimeout(timer); done({ ok: false, error: e.code === 'ENOENT' ? 'The claude command isn’t installed on this computer.' : e.message }); });
    c.on('close', () => {
      clearTimeout(timer);
      let r = null; try { r = JSON.parse(out); if (Array.isArray(r)) r = r.find(x => x.type === 'result'); } catch { /* not a reply */ }
      if (!r || r.is_error) return done({ ok: false, error: String((r && r.result) || err || out || 'claude gave no answer').trim().slice(0, 400) });
      const u = r.usage || {}, tokens = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens'].reduce((n, k) => n + (u[k] || 0), 0);
      // What the settings didn't allow. Null when this Claude Code doesn't say.
      const refused = Array.isArray(r.permission_denials) ? r.permission_denials.map(d => { const i = d.tool_input || {}, what = String(i.command || i.file_path || '').trim().split('\n')[0].slice(0, 80); return what ? `${d.tool_name}: ${what}` : d.tool_name; }) : null;
      done({ ok: true, reply: String(r.result || ''), cost: r.total_cost_usd, turns: r.num_turns, tokens, refused });
    });
    c.stdin.on('error', () => {}); c.stdin.end(prompt);
  });
}

module.exports = { ask };
