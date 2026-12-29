'use strict';
// Brings the numbers of chats that ran in the cloud to this computer. A cloud
// chat can't reach the person's computer, and its workspace is wiped, so it
// leaves its numbers in a private git repository of theirs. The stats page
// pulls them into a folder here and reads only that folder.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Share, checkRepo } = require('./share'), { writeFile } = require('./history'), { runsOf, sessionsOf, helpersOf } = require('./runs'), { overview } = require('./overview'), { sizeOf } = require('./prices'), { day } = require('./daily');
const MARK = 'tokens-on-trial-mailbox.json', BOX = 'chats', PULL_GAP = 5 * 60e3, BIGGEST = 20000, MOST = 5000, TRIES = 5;
const KEYS = ['files', 'skills', 'connectors', 'agents-before', 'hooks', 'own', 'docs', 'tickets', 'code', 'browser', 'writing', 'apps', 'web', 'agents-during', 'messages', 'summary', 'unknown'];
const isId = v => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v), amount = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const inCloud = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true';
const wait = ms => new Promise(r => setTimeout(r, ms));

// Only these fields leave the workspace: an id, the project's name, times,
// counts and costs. Reading checks the same list, so nothing else gets in.
function clean(v) {
  if (!v || typeof v !== 'object' || !isId(v.id) || typeof v.project !== 'string' || !['began', 'last', 'tokens', 'steps', 'runs', 'helpers'].every(k => amount(v[k])) || !(v.cost === null || amount(v.cost)) || !v.parts || typeof v.parts !== 'object') return null;
  const parts = {}; for (const k of KEYS) if (amount(v.parts[k]) && v.parts[k]) parts[k] = +v.parts[k].toFixed(4);
  return { version: 1, id: v.id, project: v.project.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80), began: v.began, last: v.last, runs: v.runs, steps: v.steps, helpers: v.helpers, tokens: v.tokens, cost: v.cost === null ? null : +v.cost.toFixed(4), parts };
}

// A cloud chat often starts above its project, so the repository it worked in
// the most names it.
function projectOf(core, session, skip) {
  const seen = new Map(); let text = ''; try { text = fs.readFileSync(session.file, 'utf8'); } catch { /* its own folder names it */ }
  for (const m of text.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)) { let d; try { d = JSON.parse(m[1]); } catch { continue; } seen.set(d, (seen.get(d) || 0) + 1); }
  const roots = new Map(); for (const [d, n] of seen) { const r = core.adapter.projectRoot(d); if (r && r !== skip && fs.existsSync(path.join(r, '.git'))) roots.set(r, (roots.get(r) || 0) + n); }
  const best = [...roots].sort((a, b) => b[1] - a[1])[0]; return best ? path.basename(best[0]) : 'Cloud chat';
}

function summaries(core, daily, skip, now = Date.now()) {
  return sessionsOf(core.projects).map(m => {
    const helpers = helpersOf(core.projects, m.id), logs = [m.session, ...helpers], steps = logs.flatMap(l => l.steps), ends = steps.map(x => x.at);
    const d = overview({ core, daily }, m.project, { from: day(m.session.steps[0].at), to: day(now), only: m.id }, now), parts = {}, add = (k, r) => { parts[k] = (parts[k] || 0) + r.by.reduce((a, b) => a + (b || 0), 0); };
    for (const r of d.before) add(r.key === 'agents' ? 'agents-before' : r.key, r); for (const r of d.during) add(r.key === 'agents' ? 'agents-during' : r.key, r); for (const r of d.unknown) add('unknown', r);
    const priced = runsOf(m.session, helpers).every(r => r.cost !== null), left = m.session.unknown || [];
    return clean({ id: m.id, project: projectOf(core, m.session, skip), began: m.session.steps[0].at, last: Math.max(...ends), runs: m.session.runs.filter(r => r.text).length, steps: steps.length, helpers: helpers.length,
      tokens: steps.reduce((n, x) => n + sizeOf(x) + x.output, 0) + left.reduce((n, u) => n + u.tokens, 0), cost: priced ? Object.values(parts).reduce((a, b) => a + b, 0) : null, parts });
  }).filter(Boolean);
}

const marked = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, MARK), 'utf8')).made === 'tokens-on-trial'; } catch { return false; } };
// A cloud workspace starts empty every time, so it holds no settings. The
// repository itself says it's the mailbox, wherever it was put.
function findMailbox(places) {
  for (const p of new Set(places.filter(Boolean).flatMap(p => [p, path.dirname(p)]))) {
    if (marked(p)) return p; let list = []; try { list = fs.readdirSync(p, { withFileTypes: true }); } catch { continue; }
    for (const e of list) if (e.isDirectory() && marked(path.join(p, e.name))) return path.join(p, e.name);
  }
  return null;
}

class Mailbox extends Share {
  constructor(o) {
    super(o); this.clone = path.join(this.home, 'mailbox'); this.stateFile = path.join(this.home, 'mailbox.json'); this.lock = path.join(this.home, 'mailbox.lock');
    this.folder = path.join(this.home, 'cloud'); this.ask = o.fetch || fetch;
  }
  settings() { const s = this.daily.settings().mailbox; return s && s.repo ? s : null; }
  status() { const s = this.settings(), t = this.state(); return s ? { repo: s.repo, pulled: t.pulled || null, error: t.error || null, folder: this.folder } : null; }

  // Puts files in the repository, starting again when another chat was first.
  async put(repo, message, change, ask) {
    for (let i = 0; ; i++) {
      const b = await this.fresh({ repo }, ask); this.plain(); if (await change() === false) return false;
      await this.git(['add', '-A']); if (!await this.git(['status', '--porcelain'])) return false;
      try {
        await this.git(['-c', 'user.name=Tokens On Trial', '-c', 'user.email=tokens-on-trial@localhost', 'commit', '--quiet', '--no-verify', '-m', message]);
        await this.git(['push', '--quiet', '--no-verify', 'origin', `HEAD:refs/heads/${b}`], { ask }); return true;
      } catch (e) { if (i >= TRIES || !/rejected|fetch first|non-fast-forward|cannot lock ref/i.test(e.message)) throw e; await wait(200 + Math.random() * 800); }
    }
  }
  // A link in the repository must not lead to a file elsewhere on this computer.
  plain() { for (const f of [MARK, 'README.md', BOX]) { let s; try { s = fs.lstatSync(path.join(this.clone, f)); } catch { continue; } if (f === BOX ? !s.isDirectory() : !s.isFile()) throw new Error(`“${f}” in that repository isn’t a plain ${f === BOX ? 'folder' : 'file'}, so nothing was written.`); } }

  // GitHub shows a public repository to anyone, so asking without a sign-in tells.
  async isPublic(repo) {
    const m = /github\.com[/:]([^/]+)\/([^/]+?)(\.git)?\/?$/i.exec(repo); if (!m) return false;
    let r; try { r = await this.ask(`https://api.github.com/repos/${m[1]}/${m[2]}`, { signal: AbortSignal.timeout(10000) }); } catch { r = null; }
    if (!r || ![200, 404].includes(r.status)) throw new Error('GitHub couldn’t be asked whether that repository is private, so nothing was connected. Try again in a while.');
    return r.status === 200;
  }
  async connect(address) {
    const repo = checkRepo(address); if (await this.isPublic(repo)) throw new Error('That repository is public, so anyone could read your numbers. Make it private first, or use another one.');
    await this.locked(() => this.put(repo, 'Set up the mailbox', () => {
      const other = fs.readdirSync(this.clone).filter(f => !['.git', 'README.md', '.gitattributes', '.gitignore', 'LICENSE'].includes(f)); if (!marked(this.clone) && other.length) throw new Error('That repository already holds other files. Use a new, empty one.');
      fs.writeFileSync(path.join(this.clone, MARK), JSON.stringify({ made: 'tokens-on-trial', version: 1 }) + '\n');
      if (!fs.existsSync(path.join(this.clone, 'README.md'))) fs.writeFileSync(path.join(this.clone, 'README.md'), '# Token counts from cloud chats\n\nTokens On Trial leaves counts, costs, times and project names here, never messages. Keep this repository private.\n');
    }, true)); this.daily.set({ mailbox: { repo } }); await this.pull(true); return this.status();
  }
  // Taking the mark away also tells cloud chats to stop sending.
  async disconnect() {
    const s = this.settings(); if (!s) return;
    await this.locked(() => this.put(s.repo, 'Close the mailbox', () => { fs.rmSync(path.join(this.clone, MARK), { force: true }); }, true));
    this.daily.set({ mailbox: undefined }); fs.rmSync(this.clone, { recursive: true, force: true }); fs.rmSync(this.stateFile, { force: true });
  }

  // On this computer: from the repository into the folder that the page reads.
  // Another problem here must not stop the page, so it's noted and shown.
  async pull(now) {
    const s = this.settings(); if (!s || (!now && Date.now() - (this.state().tried || 0) < PULL_GAP)) return;
    try {
      await this.locked(async () => {
        this.note({ tried: Date.now() }); await this.fresh(s, false); this.plain(); fs.mkdirSync(this.folder, { recursive: true });
        let list = []; try { list = fs.readdirSync(path.join(this.clone, BOX), { withFileTypes: true }); } catch { /* no chat has sent anything yet */ }
        for (const e of list.filter(e => e.isFile() && e.name.endsWith('.json')).slice(0, MOST)) { const v = this.read(path.join(this.clone, BOX, e.name)); if (!v || v.id + '.json' !== e.name) continue; const to = path.join(this.folder, e.name), was = this.read(to); if (!was || was.last < v.last || was.tokens < v.tokens) writeFile(to, JSON.stringify(v)); }
        this.note({ pulled: Date.now(), error: null });
      }, true);
    } catch (e) { this.note({ error: e.message.slice(0, 300) }); }
  }
  read(f) { try { if (fs.statSync(f).size > BIGGEST) return null; return clean(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { return null; } }
  chats() { let l = []; try { l = fs.readdirSync(this.folder); } catch { /* nothing pulled yet */ } return l.filter(f => f.endsWith('.json')).map(f => this.read(path.join(this.folder, f))).filter(Boolean).sort((a, b) => b.last - a.last); }

  // In the cloud, after every reply.
  async leave(places) {
    const at = findMailbox(places); if (!at) return false;
    const repo = checkRepo(await this.git(['config', 'remote.origin.url'], { cwd: at }));
    // An earlier reply can still be on its way, and this one is newer.
    for (let i = 0; i < 30; i++) {
      const sent = await this.locked(async () => {
        await this.core.load(); const list = summaries(this.core, this.daily, at), print = crypto.createHash('sha256').update(JSON.stringify(list)).digest('hex'); if (!list.length || this.state().print === print) return 'same';
        const put = await this.put(repo, 'Add token counts', () => { if (!marked(this.clone)) return false; fs.mkdirSync(path.join(this.clone, BOX), { recursive: true }); for (const v of list) { const f = path.join(this.clone, BOX, v.id + '.json'); if (fs.existsSync(f) && !fs.lstatSync(f).isFile()) continue; fs.writeFileSync(f, JSON.stringify(v) + '\n'); } });
        this.note({ print, sent: Date.now() }); return put ? 'sent' : 'same';
      }, true);
      if (sent) return sent === 'sent'; await wait(2000);
    }
    return false;
  }
}

module.exports = { Mailbox, summaries, clean, findMailbox, inCloud, MARK };
