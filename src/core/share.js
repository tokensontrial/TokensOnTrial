'use strict';
// Keeps a numbers-only copy of the stats on the person's own website. The site
// has to live in a git repository. It uses the git sign-in already on this
// computer, stores no passwords, and works in its own copy of the repository,
// so it never touches the person's own files or unfinished work.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { remove: wipe } = require('./remove');
const { day, dayBefore } = require('./daily');
const { program, safeEnv } = require('./program');
const { writeFile } = require('./history'), { runsOf, sessionsOf, helpersOf, lead, PARTS } = require('./runs');
// Hosts such as GitHub Pages allow about 10 updates an hour.
const GAP = 10 * 60e3, RUNS = 20, DAYS = 30, MARK = 'tokens-on-trial';
const FILES = { 'index.html': 'share/index.html', 'share.js': 'share/share.js', 'view.js': 'page/view.js', 'about.js': 'page/about.js', 'page.css': 'page/page.css', 'look.css': 'look/look.css', 'manrope.woff2': 'look/manrope.woff2', 'manrope-license.txt': null,
  'tot-logo.svg': 'look/tot-logo.svg', 'tot-icon.svg': 'look/tot-icon.svg' };
const fail = m => { throw new Error(m); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const LICENSE = fs.readdirSync(path.join(__dirname, 'look')).find(f => /licen[cs]e|ofl/i.test(f));

// What goes online: numbers and times. Each field is named here, so nothing
// else can slip in. There are no messages, project names, files or models.
function numbers(core, daily, now = Date.now()) {
  // Runs that were switched off must not go online because the list can't be read.
  const known = daily.known(); if (!known) fail('Your settings can’t be read right now, so nothing was sent.');
  const b = known.breakdown || {}, off = new Set(Array.isArray(b.off) ? b.off : []), runs = [];
  if (b.on !== false) for (const s of sessionsOf(core.projects).filter(s => !off.has(s.id)).slice(0, RUNS)) runs.push(...runsOf(s.session, helpersOf(core.projects, s)).filter(r => !r.working));
  const pick = r => ({ end: r.end, steps: r.steps, helperCount: r.helperCount, ...Object.fromEntries(PARTS.map(p => [p, r[p]])), total: r.total });
  const days = {};
  for (const l of [...core.projects.map(p => daily.days(p, now)), ...daily.gone(core.projects, now).map(p => p.days)]) for (const [d, v] of Object.entries(l)) {
    const t = days[d] = days[d] || { day: d, sessions: 0, startup: 0, reread: 0, total: 0 };
    t.sessions += v.sessions; t.startup += v.startup; t.reread += v.reread; t.total += v.startup + v.reread + v.newInput + v.output + v.unknown;
  }
  return { made: MARK, version: 1, runs: lead(runs.sort((a, b) => b.end - a.end)).slice(0, RUNS).map(pick), days: Object.keys(days).filter(d => d > dayBefore(day(now), DAYS) && d <= day(now)).sort().reverse().map(d => days[d]) };
}

function checkRepo(v) {
  const s = String(v || '').trim();
  if (!s || s.startsWith('-') || /[\s\0]/.test(s) || /^\w+::/.test(s)) fail('Give the address of the git repository your site is in, such as https://github.com/you/your-site.');
  if (/^http:/i.test(s)) fail('Use the https address of the repository.');
  if (/^https:\/\/[^/]*@/i.test(s)) fail('Leave names and passwords out of the address. Git uses the sign-in that’s already on this computer.');
  return s;
}
function checkFolder(v) {
  const s = String(v === undefined ? 'tokens' : v).replace(/\\/g, '/').replace(/\/+$/, '');
  if (s === '.') return s;
  if (!/^\w[\w.-]*(\/\w[\w.-]*)*$/.test(s)) fail('The folder has to be a plain name inside the site, such as tokens.');
  return s;
}
const checkBranch = v => { if (v === undefined) return v; if (!/^[\w][\w./-]*$/.test(v) || v.includes('..')) fail('That isn’t a branch name.'); return v; };

// Where GitHub would show the page, if Pages is on for that repository.
function linkOf(repo, folder) {
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(\.git)?\/?$/i.exec(repo); if (!m) return undefined;
  const own = m[2].toLowerCase() === `${m[1].toLowerCase()}.github.io`;
  return `https://${m[1].toLowerCase()}.github.io/${own ? '' : m[2] + '/'}${folder === '.' ? '' : folder + '/'}`;
}

class Share {
  constructor({ core, daily, gap = GAP, settle = 2000 }) {
    Object.assign(this, { core, daily, gap, settle }); const home = path.dirname(daily.file);
    this.home = home; this.clone = path.join(home, 'site'); this.stateFile = path.join(home, 'site.json'); this.lock = path.join(home, 'site.lock');
  }
  settings() { const s = this.daily.settings().share; return s && s.repo ? s : null; }
  state() { try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch { return {}; } }
  note(v) { writeFile(this.stateFile, JSON.stringify({ ...this.state(), ...v })); }
  status() { const s = this.settings(), t = this.state(); return s ? { on: s.on, link: s.link, sent: t.sent || null, error: t.error || null } : null; }
  turn(on) { this.daily.check(); const s = this.settings(); if (!s) fail('No page is set up yet. Type /tokens-on-trial:share-stats in Claude Code first.'); this.daily.set({ share: { ...s, on } }); }

  // Never waits for a password. Only setting up may open a sign-in window.
  git(args, { cwd = this.clone, ask = false } = {}) {
    const env = { ...safeEnv(), GIT_TERMINAL_PROMPT: '0', ...(!ask && { GCM_INTERACTIVE: 'never' }) };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
    if (!env.GIT_SSH_COMMAND && !ask) env.GIT_SSH_COMMAND = 'ssh -oBatchMode=yes';
    return new Promise((ok, no) => {
      let at; try { at = program('git'); } catch { return no(new Error('Git isn’t installed on this computer.')); }
      const c = spawn(at, ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'protocol.ext.allow=never', '-c', 'core.fsmonitor=false', ...args], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = '';
      // What git itself started can go on and hold these open, so don't wait for it.
      const t = setTimeout(() => { c.kill(); c.stdout.destroy(); c.stderr.destroy(); c.unref(); no(new Error('Git got no answer in time.')); }, this.gitLimit || 180e3);
      c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d);
      c.on('error', e => { clearTimeout(t); no(new Error(e.code === 'ENOENT' ? 'Git isn’t installed on this computer.' : e.message)); });
      c.on('close', n => { clearTimeout(t); if (n === 0) ok(out.trim()); else no(new Error(err.trim().split('\n').filter(l => l && !l.startsWith('hint:')).slice(0, 4).join(' ') || 'Git stopped before it finished.')); });
    });
  }

  // Brings our own copy of the site up to date with the one online.
  async fresh({ repo, branch }, ask) {
    let has = false; try { has = await this.git(['config', 'remote.origin.url']) === repo; } catch { /* no copy yet */ }
    if (!has) {
      wipe(this.clone, { recursive: true, force: true }); fs.mkdirSync(this.home, { recursive: true });
      await this.git(['clone', '--quiet', '--depth', '1', '--no-tags', ...(branch ? ['--branch', branch] : []), '--', repo, this.clone], { cwd: this.home, ask });
    }
    const b = branch || await this.git(['symbolic-ref', '--short', 'HEAD']);
    const there = await this.git(['ls-remote', '--heads', 'origin', `refs/heads/${b}`], { ask });
    this.there = !!there; // false: nothing is online yet, or it was emptied
    if (there) { await this.git(['fetch', '--quiet', '--depth', '1', 'origin', `+refs/heads/${b}:refs/remotes/origin/${b}`], { ask }); await this.git(['checkout', '--quiet', '-f', '-B', b, `refs/remotes/origin/${b}`]); await this.git(['clean', '-fdq']); }
    return b;
  }
  // The folder in our copy. A link inside the site must not lead out of it.
  place(folder) {
    let at = this.clone;
    for (const part of folder === '.' ? [] : folder.split('/')) { at = path.join(at, part); let s; try { s = fs.lstatSync(at); } catch { break; } if (!s.isDirectory()) fail(`“${folder}” in that site isn’t a folder. Pick another name.`); }
    return path.join(this.clone, folder);
  }
  // One of our file names could be a link to a file elsewhere on this computer,
  // and writing to it would overwrite that file.
  noLinks(dir) { for (const f of this.names()) { let s; try { s = fs.lstatSync(path.join(dir, f)); } catch { continue; } if (!s.isFile()) fail(`“${f}” in that folder of the site is a link or a folder, not a plain file, so nothing was written. Remove it from the site, or pick another folder.`); } }
  ours(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8')).made === MARK; } catch { return false; } }
  names() { return [...Object.keys(FILES), 'data.json']; }
  free(folder) {
    const dir = this.place(folder); this.noLinks(dir); const there = this.names().filter(f => { try { fs.lstatSync(path.join(dir, f)); return true; } catch { return false; } });
    if (there.length && !this.ours(dir)) fail(`The site already has ${there.join(', ')} in ${folder === '.' ? 'its main folder' : `“${folder}”`}. Pick another folder, so nothing is overwritten.`);
    return dir;
  }

  async preview(o) {
    const repo = checkRepo(o.repo), folder = checkFolder(o.folder), branch = await this.locked(async () => { const b = await this.fresh({ repo, branch: checkBranch(o.branch) }, true); this.free(folder); return b; });
    const code = crypto.createHash('sha256').update(JSON.stringify([repo, folder, branch])).digest('hex').slice(0, 8);
    return { repo, folder, branch, code, link: linkOf(repo, folder), files: this.names().map(f => folder === '.' ? f : `${folder}/${f}`), data: numbers(this.core, this.daily) };
  }
  async setUp(o) {
    const p = await this.preview(o); if (o.code !== p.code) fail('That code belongs to a different site. Run it without --code, and show the plan first.');
    const share = { repo: p.repo, folder: p.folder, branch: p.branch, link: p.link, on: true };
    await this.locked(() => this.push(share, true)); this.daily.set({ share }); return this.status();
  }

  async push(s, ask) {
    const data = numbers(this.core, this.daily), print = crypto.createHash('sha256').update(JSON.stringify([s.repo, s.folder, s.branch, data])).digest('hex');
    if (!ask && this.state().print === print && !this.state().error) return false;
    const now = Date.now(), body = JSON.stringify({ ...data, updated: now });
    for (let i = 0; ; i++) {
      const b = await this.fresh(s, ask), dir = this.free(s.folder); fs.mkdirSync(dir, { recursive: true });
      for (const [f, from] of Object.entries(FILES)) fs.copyFileSync(path.join(__dirname, from || path.join('look', LICENSE)), path.join(dir, f));
      fs.writeFileSync(path.join(dir, 'data.json'), body);
      try { await this.commit(s.folder, 'Update token stats', b, ask); break; } catch (e) { if (i || !/rejected|fetch first|non-fast-forward/i.test(e.message)) throw e; /* someone else pushed first, so start from theirs */ }
    }
    this.note({ sent: now, tried: now, error: null, print }); return true;
  }
  async commit(folder, message, branch, ask) {
    await this.git(['add', '-A', '-f', '--', ...this.names().map(f => folder === '.' ? f : `${folder}/${f}`)]);
    if (!await this.git(['status', '--porcelain'])) return;
    // Your own git name is used, as some hosts only accept known people.
    let who = []; try { await this.git(['config', 'user.email']); } catch { who = ['-c', 'user.name=Tokens On Trial', '-c', 'user.email=tokens-on-trial@localhost']; }
    await this.git([...who, 'commit', '--quiet', '--no-verify', '-m', message]);
    await this.git(['push', '--quiet', '--no-verify', 'origin', `HEAD:refs/heads/${branch}`], { ask });
  }

  // Only one at a time, across every open session.
  async locked(fn, quiet) {
    const take = () => { try { fs.mkdirSync(this.home, { recursive: true }); fs.writeFileSync(this.lock, String(process.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; return false; } };
    const alive = () => { try { process.kill(+fs.readFileSync(this.lock, 'utf8') || -1, 0); return Date.now() - fs.statSync(this.lock).mtimeMs < 30 * 60e3; } catch (e) { return e.code === 'EPERM'; } };
    if (!take()) { if (alive()) { if (quiet) return false; fail('An update is running or waiting for its turn. Try again in a few minutes.'); } wipe(this.lock, { force: true }); if (!take()) return false; }
    try { return await fn(); } finally { wipe(this.lock, { force: true }); }
  }

  // Called by the hook. The sending goes on by itself, because it can wait for
  // the gap to end and Claude Code stops its hooks when it closes.
  hand(dir) {
    if (!this.settings() || !this.settings().on) return;
    const run = `require(${JSON.stringify(path.join(__dirname, 'cli.js'))}).main(['share','deliver'],${JSON.stringify({ dir, historyDir: path.join(this.home, 'history') })}).catch(()=>process.exit(1))`;
    spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', windowsHide: true, cwd: this.home }).unref();
  }
  // After a run. Runs close together share one update, sent when the gap is over.
  async send() {
    if (!this.settings() || !this.settings().on) return false;
    this.note({ asked: Date.now() });
    return this.locked(async () => {
      let sent = false, seen;
      do {
        const left = (this.state().tried || 0) + this.gap - Date.now(); await wait(Math.max(this.settle, Math.min(left, this.gap))); // Claude Code may still be writing its log
        const s = this.settings(); if (!s || !s.on) return sent;
        seen = Date.now();
        try { await this.core.load(); sent = await this.push(s) || sent; } catch (e) { this.note({ tried: Date.now(), error: e.message.slice(0, 300) }); return sent; }
      } while ((this.state().asked || 0) > seen);
      return sent;
    }, true);
  }
  async now() { const s = this.settings(); if (!s) this.turn(true); await this.locked(() => this.push(s, true)); return this.status(); }

  async remove(code) {
    const s = this.settings(); if (!s) fail('No page is set up.');
    if (code !== 'remove') return { removed: false, code: 'remove', deletes: this.names().map(f => s.folder === '.' ? f : `${s.folder}/${f}`), from: s.repo };
    await this.locked(async () => {
      const b = await this.fresh(s, true), dir = this.place(s.folder);
      if (this.ours(dir)) { for (const f of this.names()) wipe(path.join(dir, f), { force: true }); await this.commit(s.folder, 'Remove token stats', b, true); }
      this.daily.set({ share: undefined }); wipe(this.clone, { recursive: true, force: true }); wipe(this.stateFile, { force: true });
    });
    return { removed: true, note: 'The page is gone from the site. Older versions stay in the repository’s history.' };
  }
}

module.exports = { Share, numbers, linkOf, checkRepo, checkFolder };
