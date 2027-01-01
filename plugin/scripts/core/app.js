'use strict';
// What the Claude app keeps about sessions on this computer. Claude Code's logs
// don't say what a session is called in the app, and Cowork keeps its logs in a
// place of its own. Only read after the person turned it on. The files are the
// app's own and can change with any update, so whatever doesn't look as expected
// is passed over.
const fs = require('fs'), os = require('os'), path = require('path');
const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const MOST = 2e7;
function appDir(at = os.homedir(), env = process.env, platform = process.platform) {
  return platform === 'win32' ? path.join(env.APPDATA || path.join(at, 'AppData', 'Roaming'), 'Claude') : platform === 'darwin' ? path.join(at, 'Library', 'Application Support', 'Claude') : path.join(env.XDG_CONFIG_HOME || path.join(at, '.config'), 'Claude');
}
// Every session that a project starts gets this title, so it doesn't tell one from another.
const SAME = /^Local session \(from a project\)$/;
function tidy(t) { const s = typeof t === 'string' ? t.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim() : ''; return SAME.test(s) ? '' : s.length > 120 ? [...s].slice(0, 119).join('') + '…' : s; }

class App {
  constructor(dir = appDir()) { this.dir = dir; this.known = new Map(); }
  found() { return ['claude-code-sessions', 'local-agent-mode-sessions'].some(d => fs.existsSync(path.join(this.dir, d))); }
  // { title, session } of one of the app's files. Read again only when it changed.
  record(f) {
    let st; try { st = fs.statSync(f); } catch { return null; }
    const tag = `${st.mtimeMs}:${st.size}`, had = this.known.get(f); if (had && had.tag === tag) return had.v;
    let v = null;
    if (st.size < MOST) try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && typeof j.cliSessionId === 'string') v = { session: j.cliSessionId, title: tidy(j.title) }; } catch { /* being written, or something else */ }
    this.known.set(f, { tag, v }); return v;
  }
  records(top) {
    const out = [], walk = (d, n) => { for (const e of list(d)) if (e.isDirectory()) { if (n) walk(path.join(d, e.name), n - 1); } else if (/^local_.*\.json$/.test(e.name)) { const v = this.record(path.join(d, e.name)); if (v) out.push(v); } };
    walk(path.join(this.dir, top), 2); return out;
  }
  // The name of each session, by its id.
  titles() {
    return new Map(['claude-code-sessions', 'local-agent-mode-sessions'].flatMap(d => this.records(d)).filter(v => v.title).map(v => [v.session, v.title]));
  }
  // The log folders of Cowork: each session has its own .claude folder. Only the
  // places where they are get looked at, as there's a lot more in there.
  coworkDirs() {
    const inside = d => list(d).filter(e => e.isDirectory()).map(e => path.join(d, e.name)), top = inside(path.join(this.dir, 'local-agent-mode-sessions')).flatMap(inside);
    return top.flatMap(d => [...inside(d).filter(f => path.basename(f).startsWith('local_')), ...inside(path.join(d, 'agent'))]).map(d => path.join(d, '.claude')).filter(d => fs.existsSync(path.join(d, 'projects')));
  }
  read() { return { titles: this.titles(), dirs: this.coworkDirs() }; }
}
module.exports = { App, appDir, tidy };
