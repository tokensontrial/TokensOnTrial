'use strict';
// Asks the person's own Claude Code one thing, without saving a session.
const { spawn } = require('child_process'), { program, safeEnv, system } = require('./program');

function ask({ cwd, prompt, model, args = [], minutes, signal }) {
  return new Promise(done => {
    let cmd; try { cmd = process.env.TOT_CLAUDE || program('claude'); } catch { return done({ ok: false, error: 'The claude command isn’t installed on this computer.' }); }
    // Windows starts the claude command through a shell, so each value is quoted.
    const win = process.platform === 'win32', q = s => win && !/^--?[\w-]+$/.test(s) ? `"${s}"` : s;
    const all = ['-p', '--output-format', 'json', '--no-session-persistence', ...args, ...(model ? ['--model', model] : [])].map(q);
    const env = safeEnv(); delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
    const c = spawn(win ? `"${cmd}"` : cmd, all, { cwd, env, shell: win, windowsHide: true });
    let out = '', err = '';
    // On Windows the shell is what would end, and not the Claude inside it.
    const end = () => { if (!win) return c.kill(); spawn(system('taskkill'), ['/pid', String(c.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => c.kill()); };
    const timer = setTimeout(() => { err += `stopped after ${minutes} minutes`; end(); }, minutes * 6e4);
    if (signal) { if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); }
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d);
    c.on('error', e => { clearTimeout(timer); done({ ok: false, error: e.code === 'ENOENT' ? 'The claude command isn’t installed on this computer.' : e.message }); });
    c.on('close', () => {
      clearTimeout(timer);
      let r = null; try { r = JSON.parse(out); if (Array.isArray(r)) r = r.find(x => x.type === 'result'); } catch { /* not a reply */ }
      // The total by model is the fuller one, as it has the helper agents in it too.
      const add = (o, keys) => keys.reduce((n, k) => n + (+(o && o[k]) || 0), 0), said = r && (r.usage || r.modelUsage);
      const tokens = said ? Math.max(add(r.usage, ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']), Object.values(r.modelUsage || {}).reduce((n, u) => n + add(u, ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens']), 0)) : null;
      if (!r || r.is_error) return done({ ok: false, tokens, error: String((r && r.result) || err || out || 'claude gave no answer').trim().slice(0, 400) });
      // What the settings didn't allow. Null when this Claude Code doesn't say.
      const refused = Array.isArray(r.permission_denials) ? r.permission_denials.map(d => { const i = d.tool_input || {}, what = String(i.command || i.file_path || '').trim().split('\n')[0].slice(0, 80); return what ? `${d.tool_name}: ${what}` : d.tool_name; }) : null;
      done({ ok: true, reply: String(r.result || ''), cost: r.total_cost_usd, turns: r.num_turns, tokens, refused });
    });
    c.stdin.on('error', () => {}); c.stdin.end(prompt);
  });
}

module.exports = { ask };
