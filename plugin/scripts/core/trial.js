'use strict';
// Runs the same small tasks on a project with the old text and with the new
// text. Each run gets its own copy, and results stay unlabelled until scored.
// Before any session is paid for, each check has to fail on the starting code
// and pass on the finished code.
const fs = require('fs'), os = require('os'), path = require('path'), { spawn, spawnSync } = require('child_process'), crypto = require('crypto');
const { remove: wipe } = require('./remove');
const { program, safeEnv } = require('./program');
const { readFile, isNew, settingsBefore } = require('./history'), { sha } = require('./trims');
const { stepCost } = require('./prices');
const { ask } = require('./claude');
const fail = m => { throw new Error(m); };
const json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const save = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.tokens-on-trial']);
const LOADED = ['CLAUDE.local.md', path.join('.claude', 'settings.local.json')];

const PLAIN = ['-c', 'core.fsmonitor=false']; // a project can name a program there
const git = (cwd, ...a) => spawnSync(program('git'), [...PLAIN, ...a], { env: safeEnv(), cwd, encoding: 'utf8', maxBuffer: 1 << 28 });

// Files to copy: what git tracks or would track, so ignored secrets stay behind.
function filesOf(root) {
  const r = git(root, 'ls-files', '-co', '--exclude-standard', '-z');
  if (r.status === 0) return [...new Set([...r.stdout.split('\0').filter(Boolean), ...LOADED])].filter(f => { try { return fs.statSync(path.join(root, f)).isFile(); } catch { return false; } });
  const out = [], walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { if (SKIP.has(e.name) || /^\.env/.test(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.isFile()) out.push(f); } };
  walk(''); return out;
}

const safe = f => { if (typeof f !== 'string' || !f || path.isAbsolute(f) || /^[A-Za-z]:/.test(f) || f.split(/[\\/]/).some(x => x === '..' || x === '.git')) fail(`${f} isn’t a file inside the project.`); return f; };
function checkTasks(t) {
  if (!t || !Array.isArray(t.tasks) || !t.tasks.length || t.tasks.length > 3) fail('Give one to three tasks.');
  const ids = new Set();
  for (const k of t.tasks) {
    if (!/^[a-z0-9-]{1,40}$/.test(k.id || '') || ids.has(k.id)) fail('Each task needs its own short "id" in small letters, numbers and dashes.');
    ids.add(k.id);
    if (!k.prompt || !Array.isArray(k.checks) || !k.checks.length || k.checks.some(c => !c.name)) fail(`Task ${k.id} needs a "prompt" and at least one check with a "name".`);
    if (k.commit !== undefined && !/^[0-9a-f]{4,40}$/.test(k.commit)) fail(`"commit" in task ${k.id} has to be the id of a commit.`);
    if (k.commit && k.done) fail(`Task ${k.id} has both "commit" and "done". Use one.`);
    if (k.bring && (!k.commit || !Array.isArray(k.bring))) fail(`"bring" in task ${k.id} lists files from its "commit".`);
    (k.bring || []).forEach(safe); for (const n of ['done', 'slip']) Object.entries(k[n] || {}).forEach(([f, text]) => { safe(f); if (typeof text !== 'string') fail(`"${n}" in task ${k.id} needs the text of each file.`); });
    if (new Set(k.checks.map(c => c.name)).size !== k.checks.length) fail(`Two checks in task ${k.id} have the same name.`);
  }
  if (t.model && !/^[A-Za-z0-9._[\]-]+$/.test(t.model)) fail('That model name has characters it can’t have.');
  const runs = t.runs || 3;
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) fail('"runs" is the number of runs per task on each version, from 1 to 10.');
  return runs;
}

function estimate(sessions, last) {
  if (!last) return { sessions, note: 'There are no logs to estimate the cost from.' };
  const all = last.steps.map(x => stepCost(x, 0)).filter(Boolean), perSession = all.slice(0, 15).reduce((n, c) => n + c.total, 0);
  return { sessions, dollars: all.length ? +(perSession * sessions).toFixed(2) : null, how: 'a guess: the list price of the first 15 steps of the newest session here, times the number of sessions' };
}

function prepare(dir, rec, root, tasks, last) {
  const runs = checkTasks(tasks), real = fs.realpathSync(root) + path.sep;
  if (rec.cleared) fail('The saved original of that trim was deleted, so there is nothing to compare with.');
  if (rec.undone) fail('That trim was already undone, so there is nothing to compare.');
  for (const f of rec.files) {
    if (!f.path.startsWith(real) && !f.path.startsWith(root + path.sep)) fail(`${f.path} is outside the project, so both copies would load the same one. This trial can only compare changes to files inside the project.`);
    const now = readFile(f.path);
    if (now === null || sha(now) !== f.after) fail(`${path.basename(f.path)} was edited after the trim, so the two versions would differ in more than the trim.`);
  }
  const cells = tasks.tasks.flatMap(t => ['old', 'new'].flatMap(v => Array.from({ length: runs }, () => ({ task: t.id, version: v }))));
  for (let i = cells.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  const code = sha(JSON.stringify([rec.id, tasks])).slice(0, 10);
  return { code, runs: cells.map((c, i) => ({ run: 'run-' + String(i + 1).padStart(2, '0'), ...c })), cost: estimate(cells.length, last), dir: path.join(dir, rec.id + '-' + code) };
}

// The project as it was at one commit. A list of files of its own keeps the
// person's repository exactly as it is.
function checkout(root, rev, dest) {
  const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-index-')), 'index'), env = { ...safeEnv(), GIT_INDEX_FILE: index }, go = (...a) => spawnSync(program('git'), [...PLAIN, ...a], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  fs.mkdirSync(dest, { recursive: true });
  try { for (const a of [['read-tree', rev], ['checkout-index', '-a', '-f', '--prefix=' + dest.replace(/\\/g, '/') + '/']]) { const r = go(...a); if (r.status) fail(`Git couldn’t make a copy of commit ${rev}: ${(r.stderr || '').trim()}`); } }
  finally { wipe(path.dirname(index), { recursive: true, force: true }); }
}
// What Claude Code loads is always today's, as that's what is being compared.
const LOADS = /(^|[\\/])(CLAUDE(\.local)?|AGENTS)\.md$|^\.claude[\\/]|^\.mcp\.json$/;
// The checks can use files from the finished work, such as its tests.
function bring(copy, root, task) {
  for (const f of task.bring || []) { const r = spawnSync(program('git'), [...PLAIN, 'show', `${task.commit}:${f.replace(/\\/g, '/')}`], { cwd: root, env: safeEnv(), maxBuffer: 1 << 28 }); if (r.status) fail(`${f} isn’t in commit ${task.commit}.`); fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true }); fs.writeFileSync(path.join(copy, f), r.stdout); }
}
const passes = (c, cwd) => spawnSync(c.run, { cwd, env: safeEnv(), shell: true, timeout: 3e5, windowsHide: true, stdio: 'ignore' }).status === 0;

// A check can name the trimmed text it's there for. That has to be text the trim
// really took out, or the trial would test something else.
const flat = s => s.replace(/\s+/g, ' ').trim();
function watching(tasks, removed, now) {
  const out = [];
  for (const t of tasks.tasks) for (const c of t.checks) if (c.watches) {
    if (!flat(removed).includes(flat(c.watches)) || flat(now).includes(flat(c.watches))) fail(`“${c.watches}”, which “${c.name}” in task ${t.id} watches, isn’t in the text the trim took out. “history <id>” shows that text.`);
    out.push({ task: t.id, check: c.name, text: c.watches });
  }
  return out;
}

// Every command a trial would run, so that all of them are seen before the yes.
const commands = tasks => [...new Set(tasks.tasks.flatMap(t => t.checks.map(c => c.run).filter(Boolean)))];

// Uses no tokens, but runs the check commands, so it waits for the yes. Every check runs on the starting code, and on the finished
// code where there is one.
function prove(rec, root, tasks, historyDir) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-proof-')), files = filesOf(root), out = {}, bad = [];
  try {
    for (const t of tasks.tasks) {
      const list = t.checks.filter(c => c.run), has = !!(t.commit || t.done), say = out[t.id] = {}; for (const c of t.checks) if (!c.run) say[c.name] = 'judged by reading';
      if (!list.length) continue;
      const at = n => path.join(top, t.id, n); copyTo(at('start'), root, files, rec, 'new', historyDir, t); bring(at('start'), root, t);
      if (has) { copyTo(at('end'), root, files, rec, 'new', historyDir, t, true); bring(at('end'), root, t); }
      if (t.slip) { copyTo(at('slip'), root, files, rec, 'new', historyDir, t, 'slip'); bring(at('slip'), root, t); }
      for (const c of list) {
        const before = passes(c, at('start')), after = has ? passes(c, at('end')) : null;
        if (c.stays) { if (!before) bad.push(`“${c.name}” in task ${t.id} should pass before the work too, and it fails.`); }
        else if (before) bad.push(`“${c.name}” in task ${t.id} already passes on the starting code, so it can’t show that the work was done.`);
        if (after === false) bad.push(`“${c.name}” in task ${t.id} fails on the finished code, so no run could pass it.`);
        say[c.name] = (c.stays ? 'passes before and after' : 'fails before the work, passes after it') + (has ? '' : ' (the second half is not shown, because the task has no finished version)');
        if (!c.watches) continue;
        if (!t.slip) say[c.name] += '; whether it notices ignored text is not shown, because the task has no "slip"';
        else if (passes(c, at('slip'))) bad.push(`“${c.name}” in task ${t.id} passes on work that ignores the old text, so it can’t show whether that text matters.`);
        else say[c.name] += '; fails when the old text is ignored';
      }
    }
  } finally { wipe(top, { recursive: true, force: true, maxRetries: 3 }); }
  if (bad.length) fail('No session has run, because a check isn’t fair:\n' + bad.join('\n'));
  return out;
}

function copyTo(dest, root, files, rec, version, historyDir, task = {}, finished) {
  fs.mkdirSync(dest, { recursive: true });
  if (task.commit) {
    checkout(root, finished ? task.commit : task.commit + '^', dest);
    const mine = new Set(rec.files.map(f => path.relative(f.path.startsWith(root + path.sep) ? root : fs.realpathSync(root), f.path))); files = files.filter(f => LOADS.test(f) || mine.has(path.normalize(f)));
  }
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true }); fs.copyFileSync(path.join(root, f), path.join(dest, f)); }
  if (version === 'old') for (const f of rec.files) {
    const rel = path.relative(f.path.startsWith(root + path.sep) ? root : fs.realpathSync(root), f.path), to = path.join(dest, rel);
    if (isNew(f)) wipe(to, { force: true });
    else if (f.keys) fs.writeFileSync(to, settingsBefore(readFile(path.join(root, rel)), f));
    else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(historyDir, rec.id, f.copy), to); }
  }
  if (finished) for (const [f, text] of Object.entries((finished === 'slip' ? task.slip : task.done) || {})) { fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true }); fs.writeFileSync(path.join(dest, f), text); }
  // Its own git folder, so the run's changes can be read back as a diff.
  for (const a of [['init', '-q'], ['config', 'core.autocrlf', 'false'], ['add', '-A', '-f'], ['-c', 'user.name=trial', '-c', 'user.email=trial@localhost', 'commit', '-qm', 'start', '--no-verify']]) { const r = git(dest, ...a); if (r.error || r.status) fail('git is needed for a trial, and it failed: ' + ((r.stderr || (r.error && r.error.message)) || '').trim()); }
}

const runClaude = (cwd, prompt, settings, model) => ask({ cwd, prompt, model, args: ['--permission-mode', 'acceptEdits', '--settings', settings], minutes: 20 });

// Runs what is still missing, three at a time, so a stopped trial can go on.
async function run(plan, rec, root, tasks, historyDir, log = () => {}) {
  const began = new Date(), proved = path.join(plan.dir, 'proof.json'); if (!fs.existsSync(proved)) save(proved, prove(rec, root, tasks, historyDir));
  const key = path.join(plan.dir, 'key.json'), files = filesOf(root), copies = path.join(plan.dir, 'copies');
  if (!fs.existsSync(key)) { save(key, plan.runs); fs.utimesSync(key, began, began); // when it was started, as proving the checks can take a while
    save(path.join(plan.dir, 'tasks.json'), tasks); }
  const settings = path.join(plan.dir, 'run-settings.json'); save(settings, { permissions: { allow: tasks.allow || [] } });
  const todo = json(key).filter(r => !fs.existsSync(path.join(plan.dir, 'results', r.run, 'result.json')));
  for (const n of openIn(plan.dir)) { if (!fs.existsSync(path.join(plan.dir, 'results', n, 'result.json'))) lose(plan.dir); wipe(path.join(plan.dir, 'open', n), { force: true }); }
  let stop = null;
  const worker = async () => {
    for (let r; !stop && (r = todo.shift());) {
      const task = tasks.tasks.find(t => t.id === r.task), copy = path.join(copies, r.run), res = path.join(plan.dir, 'results', r.run);
      wipe(copy, { recursive: true, force: true });
      copyTo(copy, root, files, rec, r.version, historyDir, task);
      const mark = path.join(plan.dir, 'open', r.run); save(mark, '');
      const a = await runClaude(copy, task.prompt, settings, tasks.model);
      // A session that stopped halfway used tokens too, though the trial can't use its work.
      if (!a.ok) { wipe(mark, { force: true }); lose(plan.dir, a.tokens); stop = stop || a.error; return; }
      git(copy, 'add', '-A');
      const skip = rec.files.map(f => ':(exclude)' + path.relative(f.path.startsWith(root + path.sep) ? root : fs.realpathSync(root), f.path).replace(/\\/g, '/'));
      save(path.join(res, 'reply.md'), a.reply); save(path.join(res, 'changes.diff'), git(copy, 'diff', '--cached', '--', '.', ...skip).stdout || '');
      bring(copy, root, task);
      const checks = task.checks.map(c => c.run ? { name: c.name, pass: passes(c, copy) } : { name: c.name, pass: null, look: c.look || null });
      save(path.join(res, 'result.json'), { run: r.run, task: r.task, cost: a.cost, tokens: a.tokens, refused: a.refused, checks }); wipe(mark, { force: true }); log(`${r.run} finished`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { stopped: stop, proof: json(proved), ...status(plan.dir) };
}

const results = dir => { try { return fs.readdirSync(path.join(dir, 'results')).sort().map(r => { try { return json(path.join(dir, 'results', r, 'result.json')); } catch { return null; } }).filter(Boolean); } catch { return []; } };
// Sessions that stopped halfway, and ones that began and never came back, such as when the computer was shut down.
const lostIn = dir => { let v = null; try { v = json(path.join(dir, 'lost.json')); } catch { /* none */ } const n = k => v && Number.isFinite(v[k]) ? v[k] : 0; return { tokens: n('tokens'), missing: n('missing') }; };
const openIn = dir => { try { return fs.readdirSync(path.join(dir, 'open')); } catch { return []; } };
function lose(dir, tokens) { const was = lostIn(dir), said = Number.isFinite(tokens); save(path.join(dir, 'lost.json'), { tokens: was.tokens + (said ? tokens : 0), missing: was.missing + (said ? 0 : 1) }); }
// The tokens a trial's sessions used so far. missing is true when some of them didn't say.
function used(dir) {
  const done = results(dir), said = done.filter(r => Number.isFinite(r.tokens)), lost = lostIn(dir), open = openIn(dir).length;
  return { tokens: said.length || lost.tokens ? said.reduce((n, r) => n + r.tokens, 0) + lost.tokens : null, missing: said.length < done.length || lost.missing > 0 || open > 0 };
}
function status(dir) {
  const all = json(path.join(dir, 'key.json')).length, done = results(dir), open = done.flatMap(r => r.checks.filter(c => c.pass === null).map(c => ({ run: r.run, task: r.task, check: c.name, look: c.look })));
  return { dir, runs: all, finished: done.length, toScore: open, next: done.length < all ? 'Start the trial again to do the runs that are left.' : open.length ? 'Score the open checks from each run’s reply.md and changes.diff. Don’t open key.json or the copies.' : 'Reveal the result.' };
}

// Counts what the trial's own limits refused in each version's runs. Null when
// any run didn't record it.
const times = n => n === 1 ? '1 time' : `${n} times`;
function refusals(done, key) {
  if (!done.length || done.some(r => !Array.isArray(r.refused))) return null;
  const of = v => { const l = done.filter(r => key.find(k => k.run === r.run).version === v); return { times: l.reduce((n, r) => n + r.refused.length, 0), runs: l.filter(r => r.refused.length).length }; }, by = {};
  for (const w of done.flatMap(r => r.refused)) by[w] = (by[w] || 0) + 1;
  return { old: of('old'), new: of('new'), what: Object.entries(by).map(([command, n]) => ({ command, times: n })).sort((a, b) => b.times - a.times).slice(0, 5) };
}

// scores: { "run-01": { "check name": true } }, for the checks a script can't do.
function reveal(dir, scores = {}) {
  const key = json(path.join(dir, 'key.json')), done = results(dir), t = {}, open = [];
  if (done.length < key.length) fail(`Only ${done.length} of ${key.length} runs are finished.`);
  for (const r of done) for (const c of r.checks) {
    const given = scores[r.run] && scores[r.run][c.name], pass = c.pass === null ? given : c.pass;
    if (typeof pass !== 'boolean') { open.push(`${r.run}: ${c.name}`); continue; }
    c.pass = pass;
  }
  if (open.length) fail('Score every check before the versions are shown. Still open: ' + open.join('; '));
  for (const r of done) {
    const v = key.find(k => k.run === r.run).version, row = t[r.task] = t[r.task] || { task: r.task, old: { runs: 0, clean: 0, passed: 0, checks: 0, failed: {} }, new: { runs: 0, clean: 0, passed: 0, checks: 0, failed: {} } }, x = row[v];
    x.runs++; if (r.checks.every(c => c.pass)) x.clean++;
    for (const c of r.checks) { x.checks++; if (c.pass) x.passed++; else x.failed[c.name] = (x.failed[c.name] || 0) + 1; }
  }
  const rows = Object.values(t), sum = (v, k) => rows.reduce((n, r) => n + r[v][k], 0), runs = sum('old', 'runs'), gap = sum('old', 'clean') - sum('new', 'clean');
  const perfect = sum('old', 'clean') === runs && sum('new', 'clean') === runs;
  const none = !sum('old', 'clean') && !sum('new', 'clean');
  const verdict = none ? 'can’t tell: no run passed every check on either version, so the tasks or checks need another look' : perfect ? 'no difference found, but every run passed everything, so the tasks may have been too easy' : gap === 0 ? 'no difference found'
    : Math.abs(gap) < 3 ? 'can’t tell: a gap this small can be chance' : gap > 0 ? 'the trimmed version did worse' : 'the trimmed version did better';
  const no = refusals(done, key), differ = no && no.old.times !== no.new.times;
  const out = { verdict, runsPerVersion: runs, fullPasses: { old: sum('old', 'clean'), new: sum('new', 'clean') }, tasks: rows, tokens: used(dir).tokens, tokensMissing: used(dir).missing || undefined, cost: +done.reduce((n, r) => n + (r.cost || 0), 0).toFixed(2),
    costPerVersion: Object.fromEntries(['old', 'new'].map(v => [v, +done.filter(r => key.find(k => k.run === r.run).version === v).reduce((n, r) => n + (r.cost || 0), 0).toFixed(2)])), refused: no,
    costNote: (differ ? `Claude was refused ${times(no.old.times)} with the old text and ${times(no.new.times)} with the new. It then has to do that work another way, which costs extra, so these costs can’t be compared. ` : '') + 'What each version’s runs cost. Runs vary a lot, so a gap here is not proof of a saving or of a loss.' };
  save(path.join(dir, 'scores.json'), scores); save(path.join(dir, 'outcome.json'), out);
  wipe(path.join(dir, 'copies'), { recursive: true, force: true, maxRetries: 3 });
  return out;
}

// Small commits that changed code and a test together make fair tasks.
const TEST = /(^|[\\/])(tests?|__tests__|spec)[\\/]|[._-](test|spec)\.[a-z]+$|(^|[\\/])test_[^\\/]+$/i;
function commits(root) {
  const r = git(root, 'log', '--no-merges', '-n', '300', '--numstat', '--format=%x00%h%x09%as%x09%s'); if (r.status) fail('This project has no Git history to take tasks from.');
  return r.stdout.split('\0').filter(Boolean).map(b => {
    const [head, ...rows] = b.trim().split('\n'), [commit, date, subject] = head.split('\t'), list = rows.filter(Boolean).map(x => x.split('\t')), files = list.map(x => x[2]), tests = files.filter(f => TEST.test(f));
    return { commit, date, subject, files: files.filter(f => !tests.includes(f)), tests, lines: list.reduce((n, x) => n + (+x[0] || 0) + (+x[1] || 0), 0) };
  }).filter(c => c.tests.length && c.files.length && c.files.length <= 5 && c.lines <= 300 && !c.files.concat(c.tests).some(f => f.includes('=>')) && git(root, 'rev-parse', '--verify', '-q', c.commit + '^').status === 0).slice(0, 15);
}

module.exports = { commits, commands, watching, prove, prepare, run, status, reveal, used, filesOf };
