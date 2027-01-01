'use strict';
const path = require('path'), os = require('os'), fs = require('fs');
const { stepCost, loadedOf } = require('./prices');
const { findTrims, plan, saving } = require('./trims');
const { History, readFile } = require('./history');
const md = require('./markdown'), { markUnknown } = require('./unknown'), { sendersOf, nameOf } = require('./runs');
const adapters = [require('./adapters/claude-code')];
const DAY = 864e5, COWORK = 'cowork', IN_APP = 'Cowork (Claude app)';
const same = p => process.platform === 'win32' ? p.toLowerCase() : p;

class Core {
  constructor({ adapter = 'claude-code', dir, historyDir } = {}) {
    this.adapter = adapters.find(a => a.id === adapter);
    this.dir = dir || this.adapter.defaultDir();
    this.history = new History(historyDir || path.join(os.homedir(), '.tokens-on-trial', 'history'));
    this.trims = new Map();
  }

  // Lets go of what was read, so it takes no memory.
  forget() { this.adapter.forget(); this.sessions = []; this.sent = []; this.projects = []; }

  async load() {
    // Set by the page, once the person lets it read the Claude app's own files too.
    const app = this.app ? this.app() : null, { sessions, sent = [], unreadable } = await this.adapter.readSessions(this.dir, app ? app.dirs : []); markUnknown(sessions);
    for (const s of [...sessions, ...sent]) s.title = s.helper ? null : app && app.titles.get(nameOf(s.file)) || s.named.own || s.named.ai || null;
    this.seenInApp = app ? { names: sessions.filter(s => !s.helper && app.titles.has(nameOf(s.file))).length, cowork: sessions.filter(s => !s.helper && s.cowork).length } : null;
    const projects = new Map(), rootOf = s => s && s.cwd && !s.cowork ? this.adapter.projectRoot(s.cwd) : null, sender = sendersOf(sessions);
    // A helper counts in the project of the session that sent it out, also when it
    // worked in a folder of its own, such as a worktree. home is that folder.
    for (const s of sessions) {
      if (sender.has(s)) Object.defineProperty(s, 'sender', { value: sender.get(s) });
      const own = rootOf(s), root = rootOf(sender.get(s)) || own, key = root ? same(root) : s.cowork ? COWORK : ''; if (own && same(own) !== key) s.home = same(own);
      if (!projects.has(key)) projects.set(key, { key, root, name: root ? path.basename(root) || root : s.cowork ? IN_APP : 'Unknown folder', sessions: [], last: 0 });
      const p = projects.get(key); p.sessions.push(s);
      for (const x of s.steps) if (x.at > p.last) p.last = x.at;
    }
    this.sessions = sessions; this.unreadable = unreadable;
    // Sessions whose first message was sent, with no finished step yet.
    this.sent = sent.map(s => { const root = rootOf(s); return { session: s, project: { key: root ? same(root) : s.cowork ? COWORK : '', name: root ? path.basename(root) || root : s.cowork ? IN_APP : 'Unknown folder' } }; });
    this.projects = [...projects.values()].sort((a, b) => b.last - a.last);
    for (const p of this.projects) {
      Object.defineProperty(p, 'all', { value: this.projects });
      // The newest session says which model counts the tokens, and from which
      // folder inside the project the files load.
      const main = p.sessions.filter(s => !s.helper && s.fresh && s.steps.length).sort((a, b) => b.steps[0].at - a.steps[0].at)[0];
      p.model = main ? main.steps[0].model : ''; p.start = main && p.root && main.cwd && same(main.cwd) !== same(p.root) ? main.cwd : undefined;
      if (!p.root) continue;
      const known = this.adapter.knownServers(this.dir, p.root, p.sessions);
      if ([...known].some(k => k.includes('__'))) for (const s of p.sessions) this.adapter.regroup(s, known);
    }
    return { found: fs.existsSync(path.join(this.dir, 'projects')), dir: this.dir, unreadable, tool: this.adapter.name,
      projects: this.projects.map(p => ({ key: p.key, name: p.name, root: p.root, last: p.last, sessions: p.sessions.filter(s => !s.helper && s.steps.length).length })) };
  }

  stats(p, days, now = Date.now()) {
    const from = days ? now - days * DAY : 0;
    const r = { sessions: 0, helpers: 0, tokens: 0, cost: 0, startupCost: 0, unpriced: 0, startupTokens: 0, first: 0 };
    let opened = 0;
    for (const s of p.sessions) {
      const steps = s.steps.filter(x => x.at >= from);
      if (!steps.length) continue;
      s.helper ? r.helpers++ : r.sessions++;
      if (s.fresh && steps[0] === s.steps[0] && !s.helper) { opened++; r.startupTokens += s.startup; }
      for (const x of steps) {
        if (!r.first || x.at < r.first) r.first = x.at;
        const context = x.input + x.read + x.write5m + x.write1h, c = stepCost(x, loadedOf(s));
        r.tokens += context + x.output;
        if (!c) { r.unpriced += context + x.output; continue; }
        r.cost += c.total; r.startupCost += c.startup;
      }
    }
    r.startupTokens = opened ? Math.round(r.startupTokens / opened) : 0;
    r.share = r.cost ? r.startupCost / r.cost : null;
    return r;
  }

  // What the project loads at the start of a session, with sizes for its model.
  setupOf(p) { md.forModel(p.model); return this.adapter.readSetup(this.dir, p.root, p.start); }

  project(key, days, now) {
    const p = this.projects.find(x => x.key === key);
    if (!p) throw new Error('That project is no longer in the logs. Refresh to update the list.');
    const stats = this.stats(p, days, now);
    this.trims = new Map();
    if (!p.root || !fs.existsSync(p.root)) return { stats, trims: [], loads: [], missing: true };
    const setup = this.setupOf(p);
    // Only sessions that could have used the skill count: ones whose log lists
    // it, or, where the log has no list, ones that began after its file did.
    const usage = s => {
      const pool = s.scope === 'personal' ? this.sessions : p.sessions, had = x => { const l = x.opening.filter(o => o.kind === 'skills'); return l.length ? l.some(o => o.names.some(n => s.names.includes(n))) : x.steps[0].at >= s.since; };
      return { sessions: pool.filter(x => !x.helper && x.steps.length && had(x)).length, times: pool.reduce((n, x) => n + x.skills.filter(k => s.names.includes(k)).length, 0) };
    };
    const trims = findTrims(setup, usage);
    this.trims = new Map(trims.map(t => [t.id, t]));
    // File paths are resolved through links, so the folder they sit in has to be too.
    const root = [p.root, fs.realpathSync(p.root)].map(r => r.endsWith(path.sep) ? r : r + path.sep);
    const show = f => { const r = root.find(x => f.startsWith(x)); return r ? f.slice(r.length) : f.replace(os.homedir(), '~'); };
    return { stats, missing: false,
      loads: [...setup.files.map(f => ({ name: show(f.path), tokens: f.tokens, from: f.from })), { name: 'Skill list', tokens: setup.skills.reduce((n, s) => n + s.tokens, 0), count: setup.skills.length }].filter(x => x.tokens).sort((a, b) => b.tokens - a.tokens),
      trims: trims.map(({ id, kind, group, scope, tokens, name, about, title, count, sessions, check, parts, path: f, where }) => ({ id, kind, group, scope, tokens, name, about, title, count, sessions, check, parts, file: f && show(f), where: where && where.map(show) })) };
  }

  picked(ids) {
    const t = ids.map(i => this.trims.get(i));
    if (!t.length || t.some(x => !x)) throw new Error('Those picks are out of date. Refresh, then pick again.');
    return t;
  }

  preview(ids) { return plan(this.picked(ids), readFile).map(c => ({ path: c.path, isNew: c.before === null, hunks: c.hunks })); }

  apply(ids, project) {
    const t = this.picked(ids);
    return this.history.apply(plan(t, readFile), { tool: this.adapter.id, project, tokens: saving(t),
      titles: t.map(x => x.kind === 'skill' ? `Skill ${x.name} hidden from Claude` : x.kind === 'section' ? `“${x.title}” cut from ${path.basename(x.path)}` : `${x.count} repeated ${x.count === 1 ? 'passage' : 'passages'} cut from ${path.basename(x.path)}`) });
  }
}

module.exports = { Core, adapters, same };
