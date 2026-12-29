'use strict';
// Looks for a newer version of the plugin when asked, and installs it with
// Claude Code's own update commands. A copy that came through the Claude app
// can only be updated there, so that is said instead of tried.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { claudeProgram, safeEnv } = require('./program');
const NAME = 'tokens-on-trial', NEWEST = 'https://raw.githubusercontent.com/tokensontrial/TokensOnTrial/main/plugin/.claude-plugin/plugin.json';
const isVersion = v => typeof v === 'string' && /^\d{1,5}(\.\d{1,5}){2}$/.test(v);
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const versionIn = f => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')).version; return isVersion(v) ? v : null; } catch { return null; } };
const ROOT = path.join(__dirname, '..', '..');

// Where this copy runs from tells how it was installed.
function placeOf(root) {
  const parts = root.split(/[\\/]/), i = parts.lastIndexOf('cache');
  if (i > 0 && parts[i - 1] === 'plugins' && parts[i + 2] === NAME && /^\w[\w.-]*$/.test(parts[i + 1] || '')) return { by: 'commands', market: parts[i + 1], versions: path.dirname(root) };
  return { by: parts.includes('synced') || root.startsWith('/mnt/skills/') ? 'app' : 'folder' };
}

class Update {
  constructor({ root = path.resolve(ROOT), get = fetch, env = process.env } = {}) { Object.assign(this, { root, get, env, place: placeOf(path.resolve(root)) }); }
  installed() { return versionIn(path.join(this.root, '.claude-plugin', 'plugin.json')) || versionIn(path.join(this.root, 'package.json')); }
  commands() { const m = this.place.market || 'tokensontrial'; return [`/plugin marketplace update ${m}`, `/plugin update ${NAME}@${m}`]; }

  // Asks GitHub for one small file. Nothing about the person is sent.
  async check() {
    let v; try { const r = await this.get(NEWEST, { signal: AbortSignal.timeout(10000), cache: 'no-store' }); if (!r.ok) throw new Error(); v = (await r.json()).version; } catch { v = null; }
    if (!isVersion(v)) throw new Error('GitHub couldn’t be reached to look for a newer version. Try again in a while.');
    const now = this.installed(); return { installed: now, newest: v, available: !!now && newer(v, now), by: this.place.by, commands: this.commands() };
  }

  run(args) {
    return new Promise((ok, no) => {
      const missing = () => new Error(`The claude command wasn’t found on this computer. In Claude Code, type ${this.commands().join(' and then ')}.`);
      let cmd; try { cmd = claudeProgram(this.env); } catch { return no(missing()); }
      const win = process.platform === 'win32', shell = win && !/\.exe$/i.test(cmd), env = safeEnv(this.env); delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
      const c = spawn(shell ? `"${cmd}"` : cmd, args, { cwd: this.root, env, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let text = '';
      const t = setTimeout(() => c.kill(), 180e3); c.stdout.on('data', d => text += d); c.stderr.on('data', d => text += d);
      c.on('error', e => { clearTimeout(t); no(e.code === 'ENOENT' ? missing() : e); });
      c.on('close', n => { clearTimeout(t); if (n === 0) ok(); else no(new Error(`Claude Code couldn’t update the plugin: ${text.trim().split('\n').pop().slice(0, 300) || 'it stopped before it finished'}`)); });
    });
  }

  // The copy on disk is what proves it worked, whatever the command printed.
  async install() {
    const c = await this.check(); if (!c.available) return { ...c, updated: false };
    if (c.by === 'app') throw new Error('This copy came through the Claude app, so only the app can update it. Open Plugins there, find the tokensontrial marketplace and pick “Check for updates”.');
    if (c.by !== 'commands') throw new Error('This copy runs from a folder of its own, so it isn’t updated from here.');
    await this.run(['plugin', 'marketplace', 'update', this.place.market]); await this.run(['plugin', 'update', `${NAME}@${this.place.market}`]);
    let best = null; for (const d of fs.readdirSync(this.place.versions)) { const root = path.join(this.place.versions, d), v = versionIn(path.join(root, '.claude-plugin', 'plugin.json')); if (v && newer(v, best ? best.v : c.installed)) best = { v, root }; }
    if (!best) throw new Error('Claude Code said it was done, but the new version isn’t there. Try again in a while.');
    return { ...c, updated: true, version: best.v, root: best.root };
  }
}

// The new version starts the page itself, and that closes this one. Its address
// and key stay the same.
function handOver(root, { home, dir }) {
  const run = `require(${JSON.stringify(path.join(root, 'scripts', 'core', 'page.js'))}).start(${JSON.stringify({ home, dir, open: false })}).catch(()=>process.exit(1))`;
  spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home }).unref();
}

module.exports = { Update, handOver, newer, placeOf };
