'use strict';
// Brings the token counts of online chats to this computer. An online chat can't
// reach the person's computer, and its workspace is wiped, so it leaves its
// counts in a private place of theirs, and the stats page fetches them from
// there. That place is a git repository. Anything with the same four methods
// (check, put, fetch, drop) can stand in for it.
const fs = require('fs'), path = require('path');
const { Share, checkRepo } = require('./share'), { writeFile } = require('./history'), { remove: wipe } = require('./remove'), { lock } = require('./lock');
const MARK = 'tokens-on-trial-mailbox.json', BOX = 'chats', GAP = 2 * 60e3, BIGGEST = 1e6, MOST = 10000, RUNS = 4000, TRIES = 5, SURE = 30 * 60e3;
const ALLOWED = ['.git', 'README.md', '.gitattributes', '.gitignore', 'LICENSE'];
const isId = v => typeof v === 'string' && /^[\w-]{8,100}$/.test(v), count = v => Number.isSafeInteger(v) && v >= 0;
const wait = ms => new Promise(r => setTimeout(r, ms));
const line = (v, n = 200) => { const t = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069\s]+/g, ' ').trim() : ''; return t ? [...t].slice(0, n).join('') : null; };
// Only addresses that are surely GitHub's, as no other place can be asked whether
// it's private. An online workspace can reach GitHub through an address of its own.
const ON_GITHUB = [/^https:\/\/github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i, /^(?:ssh:\/\/git@github\.com\/|git@github\.com:)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i, /^http:\/\/(?:\w+@)?127\.0\.0\.1:\d+\/git\/([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i];
const onGitHub = repo => { for (const r of ON_GITHUB) { const m = r.exec(repo); if (m && !/(\.|\.wiki)$/i.test(m[2])) return `${m[1]}/${m[2]}`; } return null; };
const PART = /^[a-z0-9]{4,16}$/, SIZES = ['fresh', 'read', 'written'];

// The only things that leave an online chat: the ids of the chat and of its
// runs, the names of the project and the task, times, and counts. Reading checks
// the same list, so nothing else gets in here either.
function clean(v) {
  if (!v || typeof v !== 'object' || v.version !== 1 || !isId(v.id) || !['chat', 'task'].includes(v.kind) || !Array.isArray(v.runs) || v.runs.length > RUNS) return null;
  const runs = [], seen = new Set();
  for (const r of v.runs) {
    const key = r && `${r.part} ${r.id}`; if (!r || !isId(r.id) || !(r.part === undefined || typeof r.part === 'string' && PART.test(r.part)) || seen.has(key) || !['at', 'end', 'steps', ...SIZES].every(k => count(r[k])) || r.end < r.at) return null;
    seen.add(key); runs.push({ id: r.id, ...(r.part && { part: r.part }), at: r.at, end: r.end, steps: r.steps, fresh: r.fresh, read: r.read, written: r.written, done: r.done === true });
  }
  return { version: 1, id: v.id, kind: v.kind, project: line(v.project), name: line(v.name), runs };
}
// Each time the counting program starts, it counts in a part of its own. A run that went on
// in a later part is one run again here.
function whole(runs) {
  const by = new Map();
  for (const { part, ...r } of [...runs].sort((a, b) => a.end - b.end)) { const o = by.get(r.id); by.set(r.id, !o ? r : { ...r, at: Math.min(o.at, r.at), steps: o.steps + r.steps, fresh: o.fresh + r.fresh, read: o.read + r.read, written: o.written + r.written }); }
  return [...by.values()];
}
// Two copies of one chat's counts, part by part. A part only grows, so of two copies the
// one with more steps holds the other. That way nothing is added twice or lost when the
// workspace is made anew or put back to an earlier state.
function merge(old, runs) {
  const parts = l => { const by = new Map(); for (const r of l) { const k = r.part || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(r); } return by; }, steps = l => l.reduce((n, r) => n + r.steps, 0);
  const all = parts(old); for (const [k, l] of parts(runs)) if (!all.has(k)) all.set(k, l); else if (steps(l) >= steps(all.get(k))) {
    // A run that was finished and has no step more is still finished, whatever an older copy says.
    const was = new Map(all.get(k).map(r => [r.id, r])); all.set(k, l.map(r => { const o = was.get(r.id); return o && o.done && !r.done && o.steps === r.steps ? { ...r, done: true } : r; }));
  }
  // Only a chat with more runs than fit has its older ones added up, in its longest part.
  for (;;) { const list = [...all], over = list.reduce((n, [, l]) => n + l.length, 0) - RUNS, [k, l] = list.reduce((a, b) => b[1].length > a[1].length ? b : a, ['', []]); if (over <= 0 || l.length < 2) return list.flatMap(([, l]) => l); all.set(k, short(l, Math.max(1, l.length - over))); }
}
// A very long part keeps its newest runs, and the older ones as one.
function short(runs, most = RUNS) {
  const l = [...runs].sort((a, b) => a.end - b.end); if (l.length <= most) return l;
  const old = l.splice(0, l.length - most + 1), sum = k => old.reduce((n, r) => n + r[k], 0);
  return [{ id: 'older-runs', ...(old[0].part && { part: old[0].part }), at: Math.min(...old.map(r => r.at)), end: Math.max(...old.map(r => r.end)), steps: sum('steps'), fresh: sum('fresh'), read: sum('read'), written: sum('written'), done: true }, ...l];
}
const totalOf = r => r.fresh + r.read + r.written;

const readChat = f => { try { if (fs.statSync(f).size > BIGGEST) return null; return clean(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { return null; } };
// Puts a chat's counts with what is already here. The same chat can come in more than
// once, in parts or from two places, so nothing that's here is lost or counted again.
// The names come from the copy that knows the chat's earliest run: a chat in a
// workspace made anew can't know its first message, and what it found can be wrong.
function take(folder, v) {
  fs.mkdirSync(folder, { recursive: true }); const free = lock(path.dirname(folder), 'online-chats.lock', 5000); if (!free) throw new Error('Another program is saving counts right now. It’s tried again later.');
  try {
    const f = path.join(folder, v.id + '.json'), old = readChat(f), first = c => c.runs.reduce((n, r) => Math.min(n, r.at), Infinity), named = c => !!(c.project || c.name), names = old && named(old) && !(named(v) && first(v) < first(old)) ? old : v;
    const c = clean({ version: 1, id: v.id, kind: names.kind, project: names.project, name: names.name, runs: old ? merge(old.runs, v.runs) : v.runs }); if (!c) throw new Error('The counts of that chat can’t be read.');
    if (!old || JSON.stringify(old) !== JSON.stringify(c)) writeFile(f, JSON.stringify(c));
  } finally { free(); }
}

const marked = dir => { try { const f = path.join(dir, MARK); return fs.lstatSync(f).isFile() && JSON.parse(fs.readFileSync(f, 'utf8')).made === 'tokens-on-trial'; } catch { return false; } };
// An online workspace starts empty, so it holds no settings. The repository
// itself says that it's the mailbox, wherever it was put.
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
    this.folder = path.join(this.home, 'online-chats'); this.ask = o.fetch || fetch; this.every = o.every === undefined ? GAP : o.every;
  }
  settings() { const s = this.daily.settings().mailbox; return s && typeof s.repo === 'string' ? s : null; }
  status() { const s = this.settings(), t = this.state(); return s ? { place: 'github', repo: s.repo, since: s.since || 0, fetched: t.fetched || null, error: t.error || null } : null; }

  // A public repository would show the counts to anyone. Without a clear answer it's a no.
  async check(repo) {
    // A folder on this computer isn't on the web.
    if (path.isAbsolute(repo)) return; const at = onGitHub(repo); if (!at) throw new Error('Only a GitHub repository works for now. Give its address as https://github.com/you/name.');
    // GitHub answers only so many questions an hour, so a yes holds for a while.
    if (this.sure && this.sure.at === at && Date.now() - this.sure.when < SURE) return;
    let r, v = {}; try { r = await this.ask(`https://api.github.com/repos/${at}`, { signal: AbortSignal.timeout(10000) }); if (r.status === 200) v = await r.json(); } catch { r = null; }
    if (r && (r.status === 404 || r.status === 200 && v.private === true)) { this.sure = { at, when: Date.now() }; return; }
    if (r && r.status === 200) throw new Error('That repository is public, so anyone could read your numbers. Make it private first, or use another one.');
    throw new Error('GitHub couldn’t be asked whether that repository is private, so nothing was sent or connected. Try again in a while.');
  }
  // A link in the repository must not lead to a file elsewhere on this computer.
  plain() { for (const f of [MARK, 'README.md', BOX]) { let s; try { s = fs.lstatSync(path.join(this.clone, f)); } catch { continue; } if (f === BOX ? !s.isDirectory() : !s.isFile()) throw new Error(`“${f}” in that repository isn’t a plain ${f === BOX ? 'folder' : 'file'}, so nothing was written.`); } }
  // Our copy, always as the repository has it. Git that was stopped midway can leave
  // it broken or locked, so a copy that doesn't work is made anew. And something
  // that was never taken there must not look sent.
  async fresh(s, ask) {
    const had = fs.existsSync(this.clone); let b; try { b = await super.fresh(s, ask); } catch (e) { if (!had) throw e; wipe(this.clone, { recursive: true, force: true }); b = await super.fresh(s, ask); }
    if (this.there) return b;
    let has = true; try { await this.git(['rev-parse', '--verify', '--quiet', 'HEAD']); } catch { has = false; }
    if (!has) { for (const f of fs.readdirSync(this.clone)) if (f !== '.git') wipe(path.join(this.clone, f), { recursive: true, force: true }); return b; }
    wipe(this.clone, { recursive: true, force: true }); return super.fresh(s, ask);
  }
  // change edits our copy, and says false when there's nothing to send. It runs again when another chat was first.
  async put(repo, message, change, ask) {
    for (let i = 0; ; i++) {
      const b = await this.fresh({ repo }, ask); this.plain(); if (change() === false) return false;
      await this.git(['add', '-A', '-f']); if (!await this.git(['status', '--porcelain'])) return true;
      try {
        await this.git(['-c', 'user.name=Tokens On Trial', '-c', 'user.email=tokens-on-trial@localhost', 'commit', '--quiet', '--no-verify', '-m', message]);
        await this.git(['push', '--quiet', '--no-verify', 'origin', `HEAD:refs/heads/${b}`], { ask }); return true;
      } catch (e) { if (i >= TRIES || !/\[rejected\]|fetch first|non-fast-forward|cannot lock ref|failed to update ref|already exists|incorrect old value/i.test(e.message)) throw e; await wait(200 + Math.random() * 1500); }
    }
  }

  // The chats' files from an earlier time are ours, so the same repository can be connected again.
  ours(f) { if (ALLOWED.includes(f)) return true; if (f !== BOX) return false; const dir = path.join(this.clone, BOX); return fs.readdirSync(dir).every(n => n.endsWith('.json') && this.read(path.join(dir, n))); }

  // On this computer.
  async connect(address) {
    this.daily.check(); const repo = checkRepo(address); await this.check(repo);
    await this.locked(() => this.put(repo, 'Set up the mailbox', () => {
      const other = fs.readdirSync(this.clone).filter(f => !this.ours(f)); if (!marked(this.clone) && other.length) throw new Error('That repository already holds other files. Use a new one, just for this.');
      fs.writeFileSync(path.join(this.clone, MARK), JSON.stringify({ made: 'tokens-on-trial', version: 1 }) + '\n');
      fs.writeFileSync(path.join(this.clone, 'README.md'), '# Token counts from online chats\n\nTokens On Trial leaves token counts, times, and the names of projects and tasks here, never messages. Keep this repository private.\n');
    }, true));
    this.daily.set({ mailbox: { repo, since: Date.now() } }); this.note({ tried: 0, fetched: null, error: null }); await this.pull(true); return this.status();
  }
  // Taking the mark away also tells online chats to stop sending. What was fetched stays until it's cleared.
  // It ends here in any case, also when the repository is gone or can't be reached.
  async disconnect() {
    const s = this.settings(); if (!s) return null; let error = null, got = false;
    // What chats sent up to now still counts.
    this.note({ error: null }); for (let i = 0; i < 40 && !(got = await this.pull(true)) && !this.state().error; i++) await wait(500); const missed = got ? null : this.state().error || 'Another program is still fetching.';
    const close = () => this.put(s.repo, 'Close the mailbox', () => { wipe(path.join(this.clone, MARK), { force: true }); }, true).then(() => true);
    // The page can be fetching just now. That takes a moment, so wait for it.
    let took = false; try { for (let i = 0; i < 60 && !(took = await this.locked(close, true)); i++) await wait(500); if (!took) throw Object.assign(new Error('The page is fetching right now, so nothing has changed. Try again in a minute.'), { busy: true }); } catch (e) { if (e.busy) throw e; error = e.message.slice(0, 300); }
    this.daily.set({ mailbox: undefined }); wipe(this.clone, { recursive: true, force: true }); wipe(this.stateFile, { force: true }); return { told: !error, error, missed };
  }
  clear() { const had = fs.existsSync(this.folder); wipe(this.folder, { recursive: true, force: true }); return had; }
  // From the repository into the folder that the page reads. A problem here must
  // not stop the page, so it's noted and shown.
  async pull(now) {
    const s = this.settings(); if (!s || (!now && Date.now() - (this.state().tried || 0) < this.every)) return false;
    try {
      return await this.locked(async () => {
        this.note({ tried: Date.now() }); await this.fresh(s, false); this.plain(); fs.mkdirSync(this.folder, { recursive: true });
        if (!marked(this.clone)) throw new Error('That repository isn’t set up for this any more. Connect it again.');
        let list = []; try { list = fs.readdirSync(path.join(this.clone, BOX), { withFileTypes: true }); } catch { /* no chat has sent anything yet */ }
        for (const e of list.filter(e => e.isFile() && e.name.endsWith('.json')).slice(0, MOST)) {
          const v = this.read(path.join(this.clone, BOX, e.name)); if (!v || v.id + '.json' !== e.name) continue;
          take(this.folder, v);
        }
        this.note({ fetched: Date.now(), error: null }); return true;
      }, true);
    } catch (e) { try { this.note({ error: e.message.slice(0, 300) }); } catch { /* the next one tries again */ } return false; }
  }
  read(f) { return readChat(f); }
  chats() { let l = []; try { l = fs.readdirSync(this.folder); } catch { /* nothing fetched yet */ } return l.filter(f => f.endsWith('.json')).map(f => this.read(path.join(this.folder, f))).filter(Boolean).map(c => ({ ...c, runs: whole(c.runs) })); }

  // In an online chat. make gives the chat's counts, and can read what was sent before
  // from the same chat, for when its workspace was made anew. False: the mailbox is closed.
  async leave(repo, make) {
    await this.check(repo);
    const was = await this.locked(async () => await this.put(repo, 'Add token counts', () => {
      if (!marked(this.clone)) return false; const dir = path.join(this.clone, BOX); fs.mkdirSync(dir, { recursive: true });
      const v = make(id => { const f = path.join(dir, id + '.json'); let s; try { s = fs.lstatSync(f); } catch { return null; } if (!s.isFile()) throw new Error('The file for this chat isn’t a plain file.'); return this.read(f); });
      if (!v) return false; const c = clean(v); if (!c) throw new Error('The counts of this chat aren’t complete.');
      fs.writeFileSync(path.join(dir, c.id + '.json'), JSON.stringify(c) + '\n');
    }) ? 'sent' : 'closed', true);
    if (!was) throw new Error('Another program is sending right now.'); return was === 'sent';
  }
}

module.exports = { Mailbox, onGitHub, clean, line, findMailbox, totalOf, MARK, BOX, RUNS, BIGGEST, whole, merge, short, take, readChat };
