'use strict';
// What the page's Tools and Settings tabs need: connectors, repeated rules,
// skill descriptions, tickets, trials, and how long the history is kept. Files
// change only with the code of the exact change that was shown.
const fs = require('fs'), path = require('path');
const { sha, findTrims } = require('./trims'), { readFile, isTrim } = require('./history'), report = require('./report'), edits = require('./edits'), tickets = require('./tickets'), trial = require('./trial'), md = require('./markdown');
const schedule = require('./schedule'), live = require('./live'), { megabytes } = require('./daily');
const fail = m => { throw new Error(m); }, short = s => sha(s).slice(0, 12), SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '.venv']);
const LINE = 'Tickets: read `tickets/current.md`. For any other ticket, search `tickets/index.md` for it, then read only that ticket.';

class Tools {
  constructor({ core, daily, exec, machine }) { Object.assign(this, { core, daily, exec, machine }); this.home = path.dirname(daily.file); }

  // Files that look like a long ticket list, biggest first.
  ticketFiles(p) {
    const out = [];
    const walk = (dir, depth) => {
      let all = []; try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* no access */ }
      for (const e of all) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 3 && !SKIP.has(e.name) && f !== path.join(p.root, 'tickets')) walk(f, depth + 1); continue; }
        if (!e.isFile() || !/\.md$/i.test(e.name) || !/ticket|backlog|todo|issue|task|stories/i.test(e.name)) continue;
        try {
          if (fs.statSync(f).size > 5e6) continue;
          const text = readFile(f), list = tickets.read(text).filter(t => t.id);
          if (list.length >= 3) out.push({ id: short(f), path: f, file: path.relative(p.root, f).replace(/\\/g, '/'), tokens: md.estimateTokens(text), text, list });
        } catch { /* not a ticket list */ }
      }
    };
    walk(p.root, 0); return out.sort((a, b) => b.tokens - a.tokens).slice(0, 5);
  }
  // The files made by an earlier split, with where each ticket is now.
  sorted(p) {
    const dir = path.join(p.root, 'tickets'); if (readFile(path.join(dir, 'index.md')) === null) return null;
    const files = {}, list = [];
    for (const place of tickets.PLACES) {
      const text = readFile(path.join(dir, place + '.md')) || ''; let had = []; try { had = tickets.read(text).filter(t => t.id); } catch { /* none in this one */ }
      files[place] = { tokens: md.estimateTokens(text), tickets: had.length }; had.forEach(t => list.push({ id: t.id, title: t.title, place }));
    }
    let problems = []; try { problems = tickets.check(dir, readFile).bad; } catch (e) { problems = [e.message]; }
    return { files, list: list.slice(0, 1000), problems: problems.slice(0, 5) };
  }

  trials(p) {
    const dir = path.join(this.home, 'trials'), list = this.core.history.list().filter(r => r.project === p.key), json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
    let all = []; try { all = fs.readdirSync(dir); } catch { /* none yet */ }
    const runs = all.map(d => {
      const rec = list.find(r => d.startsWith(r.id + '-')); if (!rec) return null;
      const o = json(path.join(dir, d, 'outcome.json')); if (o) return { what: rec.titles, verdict: o.verdict, runs: o.runsPerVersion, old: o.fullPasses.old, new: o.fullPasses.new, cost: o.cost, per: o.costPerVersion, costNote: o.costNote, tasks: o.tasks.map(t => ({ task: t.task, old: t.old.clean, new: t.new.clean, runs: t.old.runs })) };
      try { const s = trial.status(path.join(dir, d)); return { what: rec.titles, finished: s.finished, of: s.runs }; } catch { return null; }
    }).filter(Boolean);
    // Both copies of a trial load the same personal files, so only a trim inside the project can be tested.
    const inside = f => [p.root, fs.realpathSync(p.root)].some(r => f.startsWith(r + path.sep)), open = list.find(r => !r.undone && !r.cleared && isTrim(r) && r.files.every(f => inside(f.path))); return { runs, canTest: open ? { id: open.id, what: open.titles } : null };
  }

  list(p) {
    if (!p.root || !fs.existsSync(p.root)) return { project: p.name, missing: true, noFolder: !p.root };
    const setup = this.core.setupOf(p), c = report.connectors(p, this.core.adapter, this.core.dir), d = report.duplicates(p, setup);
    // The Trim tab cuts a repeat only when the kept copy reaches the same people.
    const cuts = new Set(findTrims({ ...setup, skills: [] }).filter(t => t.kind === 'repeat').flatMap(t => t.cuts.map(c => `${report.shown(t.path, p.root)}:${c.start + 1}`)));
    const used = s => { const pool = s.scope === 'personal' ? this.core.sessions : p.sessions; return pool.reduce((n, x) => n + x.skills.filter(k => s.names.includes(k)).length, 0); };
    return { project: p.name, sessions: c.sessions, overLimit: report.skillsOverLimit(p, setup, this.core.adapter.overrides(this.core.dir, p.root)),
      connectors: c.connectors.map(v => ({ name: v.label || v.name, about: v.about, calls: v.calls, lastUsed: v.lastUsed, loaded: v.sessionsLoaded, tools: v.tools, tokens: v.tokens, here: typeof v.switchOff === 'object', app: v.appPart, viaApp: v.viaApp, late: v.joinedLate, starting: v.stillStarting, now: !!v.inNewest, off: !!v.alreadyOff, enough: v.enough })),
      repeats: { tokens: d.tokens, list: d.wordForWord.slice(0, 50).map(x => ({ text: x.text.slice(0, 600), tokens: x.tokens, keep: x.keep, repeat: x.repeat, sameReach: x.sameReach, inTrim: cuts.has(`${x.repeat.file}:${x.repeat.line}`) })) },
      skills: setup.skills.map(s => ({ name: s.name, scope: s.scope, tokens: s.tokens, about: s.about, used: used(s), neededBy: s.neededBy })).sort((a, b) => b.tokens - a.tokens),
      tickets: { sorted: this.sorted(p), files: this.ticketFiles(p).map(({ id, file, tokens, list }) => ({ id, file, tokens, tickets: list.length })) }, trials: this.trials(p) };
  }

  file(p, id) { return this.ticketFiles(p).find(f => f.id === id) || fail('That ticket file has moved or changed. The list has been refreshed.'); }
  ticketList(p, id) { const f = this.file(p, id); return { id, file: f.file, tokens: f.tokens, list: f.list.map(t => ({ id: t.id, title: t.title.slice(0, 120), state: t.state === 'unclear' ? 'backlog' : t.state, unclear: t.state === 'unclear', why: t.why })) }; }

  // Scripts that read the old file by name would break if it were emptied.
  readers(p, name) {
    const out = [];
    try {
      for (const f of trial.filesOf(p.root).slice(0, 5000)) {
        if (!/\.(m?[jt]sx?|cjs|py|rb|sh|ps1|ya?ml|json|toml)$/i.test(f)) continue;
        const full = path.join(p.root, f); if (fs.statSync(full).size < 5e5 && (readFile(full) || '').includes(name)) out.push(f);
      }
    } catch { /* nothing to search */ }
    return out;
  }
  // Lines that send Claude to the old file would undo the split, so they point
  // to the current tickets instead. A line about a script that reads the old
  // file stays as it is. Every changed line is in the edit that's shown first.
  pointers(p, f, readers) {
    const base = path.basename(f.path), names = [f.file, f.file.replace(/\//g, '\\'), ...(f.file === base || readFile(path.join(p.root, base)) === null ? [base] : [])];
    const find = new RegExp(`(?<![\\w./\\\\-])(?:\\./)?(?:${[...new Set(names)].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`, 'gi'), scripts = readers.map(r => path.basename(r));
    return this.core.setupOf(p).files.filter(x => x.scope === 'project' && x.editable && x.path !== f.path)
      .map(x => ({ path: x.path, before: x.text, after: md.splitLines(x.text).map(l => scripts.some(s => l.includes(s)) ? l : l.replace(find, 'tickets/current.md')).join('') })).filter(c => c.after !== c.before);
  }
  sort(p, id, states = {}) {
    const f = this.file(p, id), guess = Object.fromEntries(f.list.map(t => [t.id, t.state === 'unclear' ? 'backlog' : t.state]));
    for (const [k, v] of Object.entries(states)) if (Object.hasOwn(guess, k) && tickets.PLACES.includes(v)) guess[k] = v;
    const dir = path.join(p.root, 'tickets'), unclear = f.list.filter(t => t.state === 'unclear' && !Object.hasOwn(states, t.id)).map(t => t.id);
    for (const n of [...tickets.PLACES, 'index']) if (readFile(path.join(dir, n + '.md')) !== null) fail(`tickets/${n}.md is already there, so nothing was changed.`);
    const made = tickets.split(f.text, guess, unclear), readers = this.readers(p, path.basename(f.path)), changes = Object.entries(made).map(([n, t]) => ({ path: path.join(dir, n + '.md'), before: null, after: t }));
    if (!readers.length) changes.push({ path: f.path, before: f.text, after: 'The tickets that were in this file are now in tickets/. Read tickets/current.md. For any other ticket, look it up in tickets/index.md and read only that one.\n' });
    const old = this.pointers(p, f, readers), at = path.join(p.root, 'CLAUDE.md'), text = readFile(at); let memo = at; try { memo = fs.realpathSync(at); } catch { /* there is none */ }
    if (text !== null && !text.includes('tickets/current.md')) {
      const eol = text.includes('\r\n') ? '\r\n' : '\n', c = old.find(x => x.path === memo) || { path: memo, before: text, after: text }; if (!old.includes(c)) old.push(c);
      c.after += (c.after.endsWith('\n') || !c.after ? '' : eol) + eol + LINE + eol;
    }
    changes.push(...old);
    return { changes, readers, code: edits.codeOf(changes), counts: Object.fromEntries(tickets.PLACES.map(n => [n, Object.values(guess).filter(v => v === n).length])), size: Object.fromEntries(tickets.PLACES.map(n => [n, md.estimateTokens(made[n])])), was: f.tokens, file: f.file, path: f.path };
  }
  show(p, f) { return report.shown(f, p.root); }
  previewSort(p, id, states) {
    const s = this.sort(p, id, states), cut = t => { const l = md.splitLines(t); return [...l.slice(0, 12).map(x => ['+', x]), ...(l.length > 12 ? [null] : [])]; };
    return { code: s.code, counts: s.counts, size: s.size, was: s.was, readers: s.readers, files: [...s.changes].sort((a, b) => (a.before === null) - (b.before === null)).map(c => ({ file: this.show(p, c.path).replace(/\\/g, '/'), isNew: c.before === null,
      rows: c.before === null ? cut(c.after) : c.path !== s.path ? edits.rowsOf(c) : [['-', `All ${s.was.toLocaleString('en-US')} tokens of ticket text, copied word for word into the new files`], ['+', c.after.trim()]] })) };
  }
  applySort(p, id, states, code) {
    const s = this.sort(p, id, states); if (s.code !== code) fail('A file changed since you looked. Nothing was saved. Review the changes again.');
    return this.core.history.apply(s.changes, { tool: this.core.adapter.id, project: p.key, kind: 'tickets', tokens: 0, titles: [`Tickets sorted from ${s.file}`] }).id;
  }
  move(p, ticket, to) {
    if (!tickets.PLACES.includes(to)) fail('A ticket can only go in current, backlog or finished.');
    const c = tickets.move(path.join(p.root, 'tickets'), ticket, to, readFile); if (!c.length) return null;
    return this.core.history.apply(c, { tool: this.core.adapter.id, project: p.key, kind: 'tickets', tokens: 0, titles: [`Ticket ${ticket} moved to ${to}`] }).id;
  }

  // Settings for the saved history
  keeping() { const s = this.daily.size(), v = this.daily.settings(); return { days: v.historyDays, at: v.collectAt || null, perDay: s.perDay, how: s.how, saved: megabytes(s.bytes), daysSaved: s.daysSaved, firstDay: s.firstDay, copies: this.copies() }; }
  copies() { const o = this.core.history.old(); return { count: o.count, saved: megabytes(o.bytes), days: this.daily.copyDays() }; }
  keepCopies(n, sure) {
    this.daily.check();
    if (n !== null && (n < 1 || n > 36500)) fail('The number of days has to be a whole number above 0.');
    const lost = n === null ? 0 : this.core.history.old(n).count; if (lost && sure !== lost) return { wouldDelete: lost };
    if (lost) this.core.history.clear(n); this.daily.set({ copyDays: n }); return this.keeping();
  }
  deleteCopies(sure) { const n = this.core.history.old().count; if (n && sure !== n) return { wouldDelete: n }; this.core.history.clear(); return this.keeping(); }
  keep(n, sure) {
    this.daily.check();
    if (!Number.isInteger(n) || n < 0 || n > 36500) fail('The number of days has to be a whole number, or 0 to stop saving.');
    // A shorter time deletes days that can't be worked out again, so it's asked first.
    const data = this.daily.read(), lost = n ? this.daily.prune(data, n) : 0; if (lost && sure !== lost) return { wouldDelete: lost };
    if (!n && this.daily.settings().collectAt) this.at(null);
    this.daily.set({ historyDays: n }); if (lost) this.daily.write(data); return this.keeping();
  }
  at(time, sure) {
    this.daily.check();
    const opts = { home: this.home, ...this.machine, keep: !!live.status(this.daily).hours };
    if (time === null) { if (this.daily.settings().collectAt) { schedule.turnOff(opts, this.exec); this.daily.set({ collectAt: undefined, claudeDir: undefined }); } return this.keeping(); }
    if (!this.daily.settings().historyDays) fail('Saving is turned off. Set how many days to keep first.');
    const t = schedule.parse(time).text; if (!sure) return { creates: schedule.job(t, opts).where, at: t };
    schedule.turnOn(t, opts, this.exec); this.daily.set({ collectAt: t, claudeDir: process.env.CLAUDE_CONFIG_DIR ? this.core.dir : undefined }); return this.keeping();
  }
}

module.exports = { Tools };
