'use strict';
// The one command that the plugin's skills call. It prints JSON, except for a
// diff, which is printed as text so it can be shown to the person as it is.
const fs = require('fs'), os = require('os'), crypto = require('crypto'), path = require('path');
const { Core, same } = require('./index'), report = require('./report'), edits = require('./edits'), examples = require('./examples'), tickets = require('./tickets'), trial = require('./trial');
const { readFile, isTickets, isTrim, isNew, ownFolder, COPY_DAYS } = require('./history'), { Daily, megabytes, day, dayBefore } = require('./daily'), schedule = require('./schedule'), live = require('./live'), collect = require('./collect');
const { sha } = require('./trims'), { Suggest } = require('./suggest'), { Share, checkRepo } = require('./share'), { MARK } = require('./mailbox'), ways = require('./ways'), rules = require('./rules'), { warning } = require('./back'), limits = require('./limits'), habits = require('./habits'), { names } = require('./names'), { fits } = require('./replay'), { overview } = require('./overview'), { spent, keep: keepCosts } = require('./spent');
const md = require('./markdown');
const fail = m => { throw new Error(m); };

const EXAMPLE = { version: 1, id: 'session_01Example', kind: 'task', project: 'Garden', name: 'Plan the beds', runs: [{ id: '46634472-c929-4eb2-9204-a0223739c03a', part: 'a3f09c41d2', at: 1798835600000, end: 1798835660000, steps: 4, fresh: 21000, read: 310000, written: 2400, done: true }] };
const HELP = `tot.js <command> [--project <folder>]

audit                               what loads when a session opens
duplicates                          instructions that load twice, word for word
names <file>                        a file’s passages, and the files it names that aren’t there
skills                              your own skills, longest description first
connectors                          connector use and what each one adds
usage [--days 7]                   tokens over time, and what trims saved
back                                warn about a costly reload (runs by itself)
record                              save the daily summary, if it’s due
summary [--keep <days>] [--at <21:00|off>] [--code <code>]
                                    how long the summary is kept, its size, and when it runs
copies [--keep <days|off>] [--code <code>]
                                    the saved originals and trial files: how many, and for how long
copies delete [--code <code>]       delete them now
page [--open no]                    open the stats page, on this computer only
page stop                           turn it off completely
page shortcut [off]                 add an icon that opens it without Claude Code, or remove it
online --plan <file>                add what a Claude app project used online to the stats page
online connect --repo <address> [--code <code>]
                                    show what online chats would leave in a private repository; with its code, connect it
online connect --place <onedrive|googledrive|dropbox|cloudflare|tailscale>
                                    the other ways, which are connected under Settings on the stats page
online fetch                        get the newest counts now
online disconnect [--place <name>]  stop one way, or all of them, and tell online chats to stop too
online clear                        forget what came in from online chats; what is still connected comes back with the next fetch
share --repo <address> [--folder tokens] [--branch <name>] [--code <code>]
                                    show what would go on your own site; with its code, put it there
share status|now|on|off             the page on your own site
share remove [--code <code>]        take it down
apply --plan <file> [--code <code>] show a change; with its code, make it
history [<id>]                      changes made so far, or what one took out and put in
newfile                             a free name in the temp folder, for a plan
draft --plan <file>                 the old examples that drafted trims still quote; changes nothing
undo <id>                           put a change back
cuts                                skills to hide and sections to cut, with their size
cuts --pick <id,id> [--code <code>] show those edits; with the code, make them
limits                              Claude Code’s own limits, and what others would have cost
limits --set <idle|long|helpers>=<number|default> [--code <code>]
failures [--days 7]                 helper agents that failed, requests sent again, and what they cost
habits                              ways of working that cost more than they need to
habits --add <id,id> [--code <code>] add a rule about them to the project’s instructions
tickets scan <file>                 list the tickets in one long file
tickets split --plan <file> [--code <code>]
tickets show|move|check|index       work with the split files
trial commits                       commits that would make fair tasks
trial start --change <id> --tasks <file> [--code <code>]
trial status|reveal <folder> [--scores <file>]`;

function parse(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+)$/.exec(argv[i]);
    if (!m) o._.push(argv[i]); else if (m[1] === 'json') o.json = true;
    else { if (argv[i + 1] === undefined) fail(`${argv[i]} needs a value.`); o[m[1]] = argv[++i]; }
  }
  return o;
}
// The chat this runs in, but only when its log has that name. It isn't always so.
function chatNow(dir) {
  const id = process.env.CLAUDE_CODE_SESSION_ID, top = path.join(dir, 'projects'); if (!/^[\w-]{8,80}$/.test(id || '')) return undefined;
  try { return fs.readdirSync(top).some(d => fs.existsSync(path.join(top, d, id + '.jsonl'))) ? id : undefined; } catch { return undefined; }
}
const planFile = f => { if (!f) fail('Name the plan file with --plan.'); try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { fail(`Couldn’t read ${f}: ${e.message}`); } };

async function main(argv, { dir, historyDir, print = s => console.log(s), exec, machine, input } = {}) {
  const o = parse(argv), [cmd, sub, ...rest] = o._, out = v => print(JSON.stringify(v, null, 1));
  if (!cmd || cmd === 'help') return print(HELP);
  const core = new Core({ dir, historyDir }), history = core.history, home = path.dirname(core.history.dir), daily = new Daily(home);
  try { ownFolder(home); } catch { /* what needs it says so */ }
  // Runs by itself with each message of an online chat. The message is read only
  // for the names of the project and the task, and isn't kept.
  if (cmd === 'said') return collect.hook('said', { home, dir, input: input === undefined ? fs.readFileSync(0, 'utf8') : input });
  // Runs by itself when a session starts, so it stays silent and never fails loudly.
  if (cmd === 'record') {
    await collect.hook('start', { home, dir });
    // Counts that come through a tunnel need a program here that waits for them.
    if (!collect.isOnline()) try { await ways.ensure({ home, dir }); } catch { /* the page says so */ }
    try { require('./version').noteInstalled(home); } catch { /* it tries again next session */ }
    try { history.scrub(); const n = daily.copyDays(), time = daily.ageFrom(); if (n && time !== null) history.clear(n, time); } catch { /* it tries again next session */ }
    try {
      // Nothing is cleaned up unless the settings could really be read.
      const sure = daily.known(), s = sure || daily.settings();
      if (s.collectAt || live.status(daily, s).hours) schedule.copyScript(home); // A page that runs from the copy still needs it.
      else if (sure && fs.existsSync(path.join(home, 'collector')) && !await require('./page').running(home)) schedule.tidy(home);
      if (s.claudeDir && !dir && !process.env.CLAUDE_CONFIG_DIR) core.dir = s.claudeDir;
      if (daily.due()) { await core.load(); if (daily.save(core.projects)) keepCosts(core, core.projects); await new Suggest({ core, daily }).collect(core.projects); }
    } catch { /* it tries again next session */ }
    // Without the settings it can't tell whether there is a shortcut.
    if (daily.known()) try { const s = require('./shortcut'), at = { home, daily, exec, machine }; s.refresh(at); await s.tidy(at); } catch { /* it tries again next session */ }
    try { require('./plan').refresh({ home, core }); } catch { /* it tries again next session */ }
    try { new Share({ core, daily }).hand(core.dir); } catch { /* the page shows what went wrong */ }
    return;
  }
  // Runs when a session is reopened. It speaks to the person, not to Claude.
  if (cmd === 'back') {
    try { const v = JSON.parse(input === undefined ? fs.readFileSync(0, 'utf8') : input), say = daily.settings().comeBack !== false && await warning(v, core.adapter); if (say) print(JSON.stringify({ systemMessage: say })); } catch { /* a warning is never worth stopping a session for */ }
    return;
  }
  if (cmd === 'page') {
    const page = require('./page');
    if (sub === 'serve') return page.serve({ core, daily });
    // What the computer's scheduler runs, so it stays silent.
    if (sub === 'scheduled') { try { await live.byClock({ home, daily, dir }); } catch { /* the shortcut and the command still open it */ } return; }
    if (sub === 'stop') return out({ stopped: await page.stop(home) });
    const shortcut = require('./shortcut'), at = { home, core, daily, exec, machine };
    if (sub === 'shortcut' && (!rest.length || rest[0] === 'on')) return out(await shortcut.add(at));
    if (sub === 'shortcut' && rest[0] === 'off') return out(await shortcut.remove(at));
    if (sub) fail('Use “page”, “page stop”, “page shortcut” or “page shortcut off”.');
    return out(await page.start({ home, dir, open: o.open !== 'no' }));
  }
  if (cmd === 'online') {
    const online = require('./online');
    const all = new ways.Ways({ core, daily }), box = all.github;
    // The program that counts inside an online chat's workspace.
    if (sub === 'collect') { if (collect.isOnline() && rest[0]) await collect.serve({ home, core, daily, repo: rest[0] === 'settings' ? null : await collect.repoOf(rest[0], box) }); return; }
    // The program that waits on this computer for what comes through a tunnel.
    if (sub === 'receive') { await ways.receive({ home }); return; }
    if (o.place !== undefined && !ways.isPlace(o.place)) fail(`--place has to be one of: ${ways.PLACES.join(', ')}.`);
    if (sub === 'clear') { const had = online.clear(home); return out({ cleared: all.clear() || had }); }
    if (sub === 'connect') {
      if (o.place && o.place !== 'github') return out({ connected: false, place: o.place, next: `Nothing has changed. ${ways.nameOf(o.place)} is connected on the stats page, under Settings, Online chats, so that no key passes through a chat. Open the page for the person, and never ask them to type a key or a code here` });
      if (!o.repo) fail('Name the private repository with --repo.');
      const repo = checkRepo(o.repo), code = crypto.createHash('sha256').update('mailbox ' + repo).digest('hex').slice(0, 8); await box.check(repo);
      if (o.code === code) return out({ connected: true, ...await box.connect(repo), settings: collect.SETTINGS });
      if (o.code) fail('That code belongs to a different repository. Run it without --code first.');
      return out({ connected: false, code, repo, adds: [MARK, 'README.md'], eachChatSends: EXAMPLE, never: 'messages, replies, files, commands, models or costs', settings: collect.SETTINGS,
        next: `Nothing has changed yet. Show this to the person. After their yes, run it again with --code ${code}. Then the repository has to be added to the project in the Claude app, and the settings to its cloud environment` });
    }
    if (sub === 'disconnect') { const l = await all.disconnect(o.place), bad = l.filter(d => d.error), late = l.filter(d => d.missed); return out({ disconnected: l.length > 0, places: l.map(d => d.place), ...(late.length && { missed: `The newest counts in ${late.map(d => d.name).join(' and ')} couldn’t be fetched first. If they’re still there, they come in when it’s connected again` }), ...(bad.length && { note: `This computer has stopped, but ${bad.map(d => d.name).join(' and ')} couldn’t be told, so chats that can still reach it go on sending. ${bad.some(d => d.place === 'github') ? 'Remove the repository from the project in the Claude app, or delete it.' : `Take ${ways.VAR} out of the cloud environment in the Claude app.`} What went wrong: ${bad.map(d => d.error).join(' ')}` }) }); }
    if (sub === 'fetch') { if (!all.status()) fail('Nothing is connected. Use “online connect --repo <address>” first, or Settings on the stats page.'); await all.pull(true); return out({ ...all.status(), projects: online.show(home, Date.now(), all.chats()).map(({ runs, messages, ...p }) => ({ ...p, runs: runs.length })) }); }
    if (sub) fail('Use “online --plan <file>”, “online connect”, “online fetch”, “online disconnect” or “online clear”.');
    return out(o.plan ? online.add(home, planFile(o.plan)) : { mailbox: all.status(), projects: online.show(home, Date.now(), all.chats()) });
  }
  if (cmd === 'share') {
    const share = new Share({ core, daily });
    // Runs by itself after each run, so it stays silent.
    if (sub === 'send') { await collect.hook('done', { home, dir }); return share.hand(core.dir); }
    if (sub === 'deliver') { try { await share.send(); } catch { /* the page shows what went wrong */ } return; }
    if (sub === 'on' || sub === 'off') { share.turn(sub === 'on'); return out(share.status()); }
    if (sub === 'remove') return out(await share.remove(o.code));
    if (sub === 'now') { await core.load(); return out(await share.now()); }
    if (sub === 'status' || (!sub && !o.repo)) return out(share.status() || { setUp: false });
    if (sub) fail('share needs one of: status, now, on, off, remove, or --repo with an address.');
    await core.load(); if (o.code) return out({ online: true, ...await share.setUp(o) });
    const p = await share.preview(o), d = p.data;
    return out({ online: false, code: p.code, repo: p.repo, branch: p.branch, adds: p.files, link: p.link, sends: { runs: d.runs.length, days: d.days.length, exampleRun: d.runs[0], exampleDay: d.days[0] },
      next: `Nothing has been sent. Show this to the person. After their yes, run the same command with --code ${p.code}` });
  }
  if (cmd === 'summary') {
    daily.check();
    const s = daily.size(), at = daily.settings().collectAt || null, about = n => megabytes(s.perDay * n), now = daily.settings().historyDays;
    const state = keep => ({ keepsDays: keep, on: keep > 0, collectAt: at, collects: at ? `every day at ${at}, or the next chance if the computer is off` : 'when a Claude Code session starts, at most twice a day', savedNow: megabytes(s.bytes), daysSaved: s.daysSaved, firstDay: s.firstDay, file: daily.file, choices: [90, 180, 365, 1095, 1825].map(n => ({ days: n, size: about(n) })), sizeHow: s.how });
    if (o.keep !== undefined && o.at !== undefined) fail('Change the days and the time one at a time.');
    if (o.at === 'off') { if (at) { schedule.turnOff({ home, ...machine, keep: !!live.status(daily).hours || await require('./page').running(home) }, exec); daily.set({ collectAt: undefined, claudeDir: undefined }); } return out({ changed: !!at, collects: 'when a Claude Code session starts, at most twice a day' }); }
    if (o.at !== undefined) {
      if (!now) fail('Saving is turned off. Set how many days to keep first.');
      const t = schedule.parse(o.at).text, j = schedule.job(t, { home, ...machine }), code = 'at-' + t.replace(':', '');
      if (o.code !== code) return out({ changed: false, collectAt: t, creates: j.where, runs: `${machine && machine.node || process.execPath} ${path.join(home, 'collector', 'tot.js')} record`, code, next: `Nothing has changed yet. This adds a daily job to this computer’s own scheduler. After the person’s yes, run it again with --code ${code}` });
      schedule.turnOn(t, { home, ...machine, keep: !!live.status(daily).hours || await require('./page').running(home) }, exec); daily.set({ collectAt: t, claudeDir: process.env.CLAUDE_CONFIG_DIR ? core.dir : undefined });
      return out({ changed: true, collectAt: t, created: j.where, remove: 'summary --at off' });
    }
    if (o.keep === undefined) return out(state(now));
    const n = Number(o.keep); if (!Number.isInteger(n) || n < 0 || n > 36500) fail('--keep needs a whole number of days, or 0 to stop saving.');
    // A shorter time deletes days that can't be worked out again, so it's shown first.
    const data = daily.read(), lost = n ? daily.prune(data, n) : 0, code = `keep-${n}-${lost}`;
    if (lost && o.code !== code) return out({ changed: false, days: n, size: about(n), wouldDelete: lost, code, next: `Nothing has changed yet. This deletes ${lost} saved ${lost === 1 ? 'day' : 'days'} for good. After the person’s yes, run it again with --code ${code}` });
    if (!n && at) { schedule.turnOff({ home, ...machine, keep: !!live.status(daily).hours || await require('./page').running(home) }, exec); daily.set({ collectAt: undefined, claudeDir: undefined }); }
    daily.set({ historyDays: n }); if (lost) daily.write(data);
    return out({ changed: true, ...state(n), collectAt: n ? at : null, collects: n ? state(n).collects : 'never', size: n ? about(n) : undefined, deleted: lost, note: n ? undefined : 'Nothing new is saved. Days already saved are still in the file.' });
  }
  if (cmd === 'copies') {
    daily.check();
    const days = daily.copyDays(), state = () => { const a = history.old(); return { saved: a.count, changes: a.changes.length, trials: a.trials.length, size: megabytes(a.bytes), deletedAfterDays: daily.copyDays(), folder: home }; };
    if (sub && sub !== 'delete') fail('Use “copies”, “copies --keep 90” or “copies delete”.');
    if (!sub && o.keep === undefined) return out(state());
    const n = sub ? 0 : o.keep === 'off' ? null : Number(o.keep); if (n !== null && (!Number.isInteger(n) || n < (sub ? 0 : 1) || n > 36500)) fail('--keep needs a whole number of days above 0, or off to keep them until you delete them.');
    const gone = n === null ? { count: 0 } : history.old(n), code = `delete-${gone.count}`;
    if (gone.count && o.code !== code) return out({ changed: false, wouldDelete: gone.count, changes: gone.changes.length, trials: gone.trials.length, size: megabytes(gone.bytes), code, next: `Nothing has been deleted yet. Those changes can’t be undone afterwards. After the person’s yes, run it again with --code ${code}` });
    if (n !== null) history.clear(n); if (!sub) daily.set({ copyDays: n });
    return out({ changed: true, deleted: gone.count, ...state() });
  }
  const cwd = path.resolve(o.project || process.cwd());
  if (!fs.existsSync(cwd)) fail(`There is no folder ${cwd}.`);
  const root = core.adapter.projectRoot(cwd), where = { root, dir: core.dir };
  const project = async () => {
    await core.load();
    const real = p => { try { return same(fs.realpathSync(p)); } catch { return same(p); } };
    return found = core.projects.find(p => p.root && real(p.root) === real(root)) || { key: same(root), root, name: path.basename(root), sessions: [], last: 0 };
  };
  // Sizes are for the model of the newest session, and files load from the folder it was opened in.
  let found = null; const setup = () => { md.forModel(found && found.model); return core.adapter.readSetup(core.dir, root, found ? found.start : undefined); };
  const show = f => { const r = fs.realpathSync(root) + path.sep; return f.startsWith(r) ? f.slice(r.length) : f; };

  const named = ({ path: f, ...s }) => ({ file: show(f), ...s }), some = a => a.length ? a : undefined;

  // First call: show the change and its code. Second call, with the code: make it.
  const change = (changes, title, tokens, putsBack, whenRead, held, more) => {
    if (!changes.length) fail('Nothing would change.');
    const code = edits.codeOf(changes), saving = tokens === null ? {} : { tokensSaved: tokens, tokensSavedWhenRead: whenRead || undefined, how: 'estimated' };
    if (!o.code) {
      if (cmd !== 'tickets') print(changes.map(c => edits.diff(c, show(c.path))).join('\n\n'));
      return out({ applied: false, code, files: changes.map(c => show(c.path)), ...saving, ...more, rules: held || undefined, next: `Nothing has changed yet. Show this to the person. After their yes, run the same command with --code ${code}` });
    }
    if (o.code !== code) fail('That code belongs to a different change, or a file was edited since. Run it without --code, and show the new version first.');
    const rec = history.apply(changes, { tool: core.adapter.id, project: same(root), via: 'chat', session: chatNow(core.dir), ...(cmd === 'tickets' ? { kind: 'tickets' } : cmd === 'limits' ? { kind: 'limit' } : cmd === 'habits' && { kind: 'rule' }), tokens: tokens || 0, titles: [].concat(title || 'Wording trimmed') });
    if (putsBack) history.close(putsBack, rec.id);
    return out({ applied: true, id: rec.id, files: rec.files.map(f => show(f.path)), ...saving, undo: putsBack ? undefined : `undo ${rec.id}` });
  };

  if (cmd === 'audit') return out(report.audit(await project(), setup(), core.sessions));
  // A name for the plan the skill writes next. Nothing is made here.
  const spare = () => ({ planFile: path.join(os.tmpdir(), `tot-${crypto.randomBytes(5).toString('hex')}.json`) });
  if (cmd === 'newfile') return out(spare());
  if (cmd === 'names') {
    if (!sub) fail('Name the file to check.');
    const f = path.resolve(root, sub.replace(/^~(?=[\\/])/, os.homedir())); if (!fs.existsSync(f)) fail(`${sub} doesn’t exist.`);
    return out({ file: show(f), ...names(fs.realpathSync(f), root), ...spare() });
  }
  if (cmd === 'skills') return out({ ...report.ownSkills(await project(), setup()), ...spare() });
  if (cmd === 'duplicates') return out({ ...report.duplicates(await project(), setup()), ...spare() });
  if (cmd === 'connectors') return out({ ...report.connectors(await project(), core.adapter, core.dir), ...spare() });
  if (cmd === 'usage') { const d = +(o.days || 7); if (!Number.isInteger(d) || d < 1) fail('--days needs a whole number above 0.'); const p = await project(), days = daily.days(p); try { if (daily.save(core.projects)) keepCosts(core, core.projects); } catch { /* the report still works without it */ } const a = report.audit(p, setup(), core.sessions); return out({ ...report.usage(p, d, history.list(), days, undefined, spent(core, p)), opening: { tokens: a.opening && a.opening.tokens, changeable: a.changeable, changeableHow: a.changeableHow, next: a.next } }); }
  // What one change took out and put in, next to the file as it is now.
  const looked = rec => rec.files.map(f => { const now = readFile(f.path); return { path: f.path, keys: f.keys || undefined, lost: !f.keys && !f.copy && !isNew(f) || undefined, before: !f.copy ? null : readFile(path.join(history.dir, rec.id, f.copy)), after: now, edited: now === null || sha(now) !== f.after }; });
  const lines = (c, sign) => edits.rowsOf(c).filter(r => r && r[0] === sign && r[1].trim()).map(r => r[1]);
  if (cmd === 'history' && sub) {
    const rec = history.list().find(r => r.id === sub); if (!rec) fail('No such change. “history” lists them.');
    const all = looked(rec);
    return out({ id: rec.id, ...spare(), date: rec.at, what: rec.titles, undone: rec.undone, editedSince: !rec.undone && all.some(c => c.edited) || undefined, files: all.map(c => c.lost ? { file: show(c.path), removed: [], added: [], note: rec.undone ? 'This change was put back.' : 'The saved original was deleted, so what changed can’t be shown.' } : ({ file: show(c.path), removed: lines(c, '-'), added: lines(c, '+') })), rules: rules.summary(rules.compare(all.filter(c => !c.keys && !c.lost).map(c => ({ ...c, after: c.after || '' })), setup().files), show) || undefined });
  }
  if (cmd === 'history') return out(history.list().map(r => ({ id: r.id, date: r.at, what: r.titles, tokensSaved: r.tokens, how: 'estimated', tickets: isTickets(r) || undefined, files: r.files.map(f => f.path), undone: r.undone, originalDeleted: r.cleared || undefined, thisProject: r.project === same(root) })));
  if (cmd === 'undo') {
    if (!sub) fail('Name the change to undo. “history” lists them.');
    const r = history.undo(sub);
    return out({ restored: r.record.files.filter(f => f.restored).map(f => f.path), leftAlone: r.blocked.map(p => { const f = r.record.files.find(x => x.path === p); return { file: p, why: readFile(p) === null ? 'the file is gone' : 'it was edited after the trim', savedOriginal: f.copy && path.join(r.folder, f.copy) }; }) });
  }
  // Counts the examples each drafted trim still quotes. Nothing is changed.
  if (cmd === 'draft') {
    const p = planFile(o.plan); if (!Array.isArray(p.edits) || !p.edits.length) fail('The plan needs "edits", one for each drafted trim.');
    const sets = examples.left(edits.planEdits(p.edits, where)).map(named), more = sets.filter(s => s.cutMore).length;
    return out({ applied: false, sets, cutMore: more, next: more ? 'More than half of the old examples are still quoted where cutMore is true. Shorten those drafts, write the plan again, and run this again. Leave only examples that hold something the rule doesn’t say.' : sets.length ? 'Every drafted trim drops at least half of the old examples it touches.' : 'No set of examples was recognised in these trims. If one of them cuts examples, count what is left by hand.' });
  }
  if (cmd === 'apply') {
    const p = planFile(o.plan), who = await project(), changes = p.edits && p.edits.length ? edits.planEdits(p.edits, where) : [];
    const known = () => report.connectors(who, core.adapter, core.dir).connectors, off = new Set();
    if (p.connectorsOff && p.connectorsOff.length) {
      const own = core.adapter.projectServers(root), rest = p.connectorsOff.filter(n => !own.includes(n)), can = rest.length ? known().filter(c => typeof c.switchOff === 'object').map(c => c.name) : [], odd = rest.filter(n => !can.includes(n));
      if (odd.length) fail(`The exact name of ${odd.join(', ')} isn’t known, so it has to be turned off by hand: type /mcp, pick it, and turn it off.`);
      const made = new Map(); for (const [names, where] of [[p.connectorsOff.filter(n => own.includes(n)), 'serverOff'], [rest, 'serverDeny']]) if (names.length) for (const c of edits.planList(core.adapter[where](root), names, f => made.has(f) ? made.get(f).after : readFile(f))) { const was = made.get(c.path); made.set(c.path, was ? { ...c, before: was.before, keys: [...was.keys, ...c.keys] } : c); }
      changes.push(...made.values()); for (const c of made.values()) for (const k of c.keys) off.add(k.name);
    }
    if (p.putsBack && !history.list().some(r => r.id === p.putsBack && !r.undone)) fail(`There is no open change ${p.putsBack} to put back.`);
    const now = setup(), skill = changes.some(c => path.basename(c.path) === 'SKILL.md'), links = off.size ? known().filter(c => off.has(c.name)).reduce((n, c) => n + c.tokens, 0) : 0;
    const s = edits.saved(changes, new Suggest({ core, daily }).atStart(who, now)), over = skill && report.skillsOverLimit(who, now, core.adapter.overrides(core.dir, root));
    return change(changes, p.title, s.start + links, p.putsBack, s.whenRead, rules.summary(rules.compare(changes, now.files), show), { note: over ? report.OVER : undefined, examplesLeft: some(examples.left(changes).filter(s => s.cutMore).map(named)) });
  }
  // The same picks as on the page's Trim tab, for someone who stays in Claude Code.
  if (cmd === 'cuts') {
    const p = await project(), s = new Suggest({ core, daily }); if (!p.sessions.length) fail('There are no sessions of this project on this computer yet, so there’s nothing to go by. Use it once in Claude Code, then try again.');
    if (o.pick !== undefined) {
      const c = s.changes(p, o.pick.split(',').map(x => x.trim()).filter(Boolean));
      return change(c.list, s.titles(c.trims), c.tokens, undefined, undefined, rules.summary(rules.compare(c.list, c.setup.files), show));
    }
    const a = s.all(p), of = k => a.items.filter(t => t.kind === k), everywhere = t => t.scope === 'personal' || undefined;
    return out({ project: p.name, startup: a.stats.startupTokens, how: 'sizes are estimated', covers: report.COVERS, note: a.overLimit ? report.OVER : undefined, skills: of('skill').map(t => ({ id: t.id, name: t.name, about: t.about, tokens: t.tokens, descriptionTokens: t.full, timesUsed: 0, inSessions: t.sessions, enoughSessions: t.group === 'suggested', everyProject: everywhere(t) })),
      sections: of('section').map(t => ({ id: t.id, title: t.title, file: t.file, tokens: t.tokens, everyProject: everywhere(t) })) });
  }
  if (cmd === 'limits') {
    const tooSmall = r => `A chat here opens at about ${r.opening.toLocaleString('en-US')} tokens, and about ${r.keeps.toLocaleString('en-US')} more stay after a summary. A limit this close would sum the chat up again and again, which costs more.`;
    const p = await project(), s = new Suggest({ core, daily });
    if (o.set !== undefined) {
      const [, id, v] = /^([a-z]+)=(\d+|default)$/.exec(o.set) || fail('Name the limit and a whole number, such as --set long=150000, or default to go back.');
      const c = limits.plan(core.adapter, root, id, v === 'default' ? null : Number(v)); const w = id !== 'helpers' && v !== 'default' && s.replay(p), small = w && !fits(Number(v), w.opening, w.keeps);
      return change(c.list, c.title, null, undefined, undefined, undefined, small ? { warning: tooSmall(w) } : undefined);
    }
    const r = s.replay(p), cents = n => +n.toFixed(2);
    return out({ project: r.project, days: r.days, sessions: r.sessions, cost: cents(r.cost), how: 'worked out from the logs at list prices. Each saving is “at most”, because files that Claude would have to read again aren’t counted', afterASummary: { tokensLeft: r.keeps, how: r.measured ? 'measured here' : 'a guess, as no conversation here was shortened yet' },
      helpers: { count: r.helperCount, cost: cents(r.helperCost), mostAtOnce: r.mostHelpers },
      opening: r.opening,
      limits: r.limits.map(l => ({ id: l.id, name: l.name, now: l.now, usual: l.usual, here: l.here, note: l.note, leftOut: l.leftOut, leftOutWhy: l.leftOut && tooSmall(r), options: l.options.map(x => x.saves === undefined ? { value: x.value } : { value: x.value, savesAtMost: cents(Math.max(0, x.saves)), costsMore: x.saves < -0.005 ? cents(-x.saves) : undefined, summaries: x.times, sessionsThatDidntFit: x.didntFit }) })) });
  }
  if (cmd === 'failures') {
    const d = +(o.days || 7); if (!Number.isInteger(d) || d < 1) fail('--days needs a whole number above 0.');
    const p = await project(), v = overview({ core, daily }, p, { from: dayBefore(day(Date.now()), d - 1) }), { helpers: h, retries: r } = v.fails, cents = n => n === null ? 'unknown' : n > 0 && n < 0.01 ? 'under 0.01' : +n.toFixed(2), size = w => ({ tokens: w.tokens, weightedTokens: w.weighted === null ? 'unknown' : Math.round(w.weighted), cost: cents(w.cost) });
    return out({ project: v.project, days: d, totalCost: cents(v.now.cost), weighted: 'One weighted token is worth one new token on the same model. Re-read tokens count for a small part of one, and written tokens for several',
      helpers: { sentOut: h.sent, failed: h.count - h.stopped, stopped: h.stopped, wentOnLater: h.resumed, lost: size(h), byKind: { reRead: h.kinds.again, savedForLater: h.kinds.saved, new: h.kinds.fresh, written: h.kinds.written },
        list: h.list.map(x => ({ name: x.name, chat: x.chat, at: new Date(x.at).toISOString(), why: x.why, ...size(x), sentAgain: x.again ? { times: x.again.times, worked: x.again.worked, cost: cents(x.again.cost) } : undefined })) },
      silentRetries: { times: r.times, refused: r.refused, cutOff: r.dropped, secondsWaited: Math.round(r.waited / 1000), gaveUp: r.gaveUp, mayHaveCostUpTo: r.dropped ? size(r.upTo) : undefined, how: 'Refused requests show no tokens in the log. For cut off replies the log doesn’t say what was used, so that is an estimate and not part of what was lost. Retries inside helper agents aren’t recorded' } });
  }
  if (cmd === 'habits') {
    const p = await project(), ctx = { core, daily };
    if (o.add !== undefined) { const c = habits.plan(ctx, p, o.add.split(',').map(x => x.trim()).filter(Boolean)); return change(c.list, c.titles, null, undefined, undefined, undefined, { addsPerSession: c.adds }); }
    const r = habits.find(ctx, p), cents = n => +n.toFixed(2);
    return out({ project: r.project, days: r.days, cost: cents(r.cost), how: 'worked out from the logs at list prices, so estimated', habits: r.list.map(h => ({ id: h.id, title: h.title, found: h.found, cost: cents(h.cost), savesAtMost: h.saves === null ? undefined : cents(h.saves), rule: h.rule || undefined, ruleAddsPerSession: h.adds || undefined, alreadyIn: h.already || undefined, tip: h.tip })) });
  }
  if (cmd === 'tickets') {
    const folder = d => path.resolve(root, d || 'tickets');
    if (sub === 'scan') {
      if (!rest[0]) fail('Name the ticket file.');
      const text = readFile(edits.resolve(rest[0], where)); if (text === null) fail(`${rest[0]} doesn’t exist.`);
      const all = tickets.read(text, +o.level || 0), t = all.filter(x => x.id), n = s => t.filter(x => x.state === s).length;
      return out({ file: rest[0], tokens: md.estimateTokens(text), how: 'estimated', tickets: t.length, guess: { current: n('current'), backlog: n('backlog'), finished: n('finished'), unclear: n('unclear') },
        boxes: { allTicked: t.filter(x => x.boxes && x.ticked === x.boxes).length, someTicked: t.filter(x => x.ticked && x.ticked < x.boxes).length, noneTicked: t.filter(x => x.boxes && !x.ticked).length, noBoxes: t.filter(x => !x.boxes).length },
        otherText: all.filter(x => !x.id).map(x => ({ title: x.title || '(top of the file)', tokens: md.estimateTokens(x.text) })),
        list: t.map(x => [x.id, x.title.length > 90 ? x.title.slice(0, 90) + '…' : x.title, x.state, x.why]) });
    }
    if (sub === 'split') {
      const p = planFile(o.plan); if (!p.file) fail('The plan needs "file", the ticket file to split.');
      const src = edits.resolve(p.file, where), text = readFile(src); if (text === null) fail(`${p.file} doesn’t exist.`);
      const to = edits.resolve(p.folder || 'tickets', where), states = { ...p.states };
      // "rest" places every ticket that isn't named, so a long list stays short.
      if (p.rest) for (const t of tickets.read(text, p.level).filter(x => x.id)) if (!(t.id in states)) states[t.id] = p.rest;
      for (const f of [...tickets.PLACES, 'index']) if (path.join(to, f + '.md') !== src && readFile(path.join(to, f + '.md')) !== null) fail(`${show(path.join(to, f + '.md'))} is already there, so nothing was changed.`);
      const made = tickets.split(text, states, p.unclear, p.level), rel = path.relative(root, to).replace(/\\/g, '/') || '.';
      const changes = Object.entries(made).map(([f, t]) => ({ path: path.join(to, f + '.md'), before: null, after: t }));
      const pointer = `The tickets that were in this file are now in ${rel}/. Read ${rel}/current.md. For any other ticket, look it up in ${rel}/index.md and read only that one.\n`;
      if (!p.keepOriginal) { const at = changes.findIndex(c => c.path === src); if (at >= 0) changes[at].before = text; else changes.push({ path: src, before: text, after: pointer }); }
      if (p.edits && p.edits.length) changes.push(...edits.planEdits(p.edits, where));
      if (!o.code) out({ perFile: Object.fromEntries(Object.entries(made).map(([f, t]) => [f + '.md', { tokens: md.estimateTokens(t), tickets: f === 'index' ? undefined : Object.values(states).filter(s => s === f).length }])), before: { file: p.file, tokens: md.estimateTokens(text) }, everyTicketKept: true, original: p.keepOriginal ? 'left as it is' : 'replaced by a short note that says where the tickets went', editsDiff: p.edits && p.edits.length ? edits.planEdits(p.edits, where).map(c => edits.diff(c, show(c.path))) : undefined });
      change(changes, `Tickets split from ${path.basename(src)}`, null);
      if (o.code) { const now = Object.fromEntries(tickets.PLACES.map(f => [f, readFile(path.join(to, f + '.md'))])), bad = tickets.compare(text, now, p.level).concat(tickets.check(to, readFile).bad); out(bad.length ? { problem: bad, next: 'Run undo with the id above.' } : { checked: 'every ticket is in exactly one file, word for word, and the index matches' }); }
      return;
    }
    if (sub === 'check') { const r = tickets.check(folder(o.folder), readFile); return out({ ok: !r.bad.length, problems: r.bad, counts: r.counts }); }
    if (sub === 'show') { if (!rest[0]) fail('Name the ticket.'); return tickets.find(folder(o.folder), rest[0], readFile).forEach(t => print(`(${t.place}.md)\n${t.text}`)); }
    if (sub === 'move' || sub === 'index') {
      if (sub === 'move' && rest.length < 2) fail('Say which ticket, and where: tickets move APP-12 finished');
      const c = tickets.move(folder(o.folder), rest[0], sub === 'move' ? rest[1] : null, readFile);
      if (!c.length) return out({ changed: false });
      const rec = history.apply(c, { tool: core.adapter.id, project: same(root), kind: 'tickets', tokens: 0, titles: [sub === 'move' ? `Ticket ${rest[0]} moved to ${rest[1]}` : 'Ticket index rebuilt'] });
      return out({ changed: true, id: rec.id, files: c.map(x => show(x.path)) });
    }
    fail('tickets needs one of: scan, split, show, move, check, index.');
  }
  if (cmd === 'trial') {
    if (sub === 'commits') return out({ commits: trial.commits(root), next: 'Use one as "commit" in a task, with its tests in "bring". Write the prompt yourself, without giving the answer away.' });
    if (sub === 'start') {
      const list = history.list(), rec = o.change ? list.find(r => r.id === o.change) : list.find(r => r.project === same(root) && !r.undone && isTrim(r));
      if (!rec) fail('No such change. “history” lists them.');
      const tasks = planFile(o.tasks), p = await project(), last = p.sessions.filter(s => !s.helper && s.fresh && s.steps.length).sort((a, b) => b.steps[0].at - a.steps[0].at)[0];
      const plan = trial.prepare(path.join(path.dirname(history.dir), 'trials'), rec, root, tasks, last);
      const cmds = trial.commands(tasks), watched = trial.watching(tasks, looked(rec).flatMap(c => lines(c, '-')).join('\n'), looked(rec).map(c => c.after || '').join('\n'));
      if (!o.code) return out({ started: false, code: plan.code, change: { id: rec.id, what: rec.titles }, tasks: tasks.tasks.map(t => ({ id: t.id, prompt: t.prompt, checks: t.checks.map(c => ({ name: c.name, runs: c.run, judgedByReading: c.run ? undefined : true })) })), commandsThisRuns: cmds, commandsSessionsMayRun: tasks.allow || [], sessionsMayEditFiles: 'yes, in their own copies of the project', watched, warning: watched.length ? undefined : 'No check watches the text the trim took out, so this trial can’t show whether losing it matters. Add "watches" to a check first.', cost: plan.cost, next: `Nothing has run yet. Show this to the person, with every command word for word. After their yes, run it again with --code ${plan.code}` });
      if (o.code !== plan.code) fail('That code belongs to different tasks. Run it without --code, and show the new plan first.');
      return out(await trial.run(plan, rec, root, tasks, history.dir, m => process.stderr.write(m + '\n')));
    }
    if (sub === 'status' && rest[0]) return out(trial.status(rest[0]));
    if (sub === 'reveal' && rest[0]) return out(trial.reveal(rest[0], o.scores ? planFile(o.scores) : {}));
    fail('trial needs one of: commits, start, status <folder>, reveal <folder>.');
  }
  fail(`There is no command “${cmd}”.\n\n${HELP}`);
}

module.exports = { main };
