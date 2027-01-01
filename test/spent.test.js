'use strict';
// What a trim used to make and test, next to what it saved.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { overview } = require('../src/core/overview'), { spent, keep } = require('../src/core/spent'), trial = require('../src/core/trial'), { ask } = require('../src/core/claude');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof t === 'string' ? t : JSON.stringify(t)); };
const T0 = Date.now() - 5 * 36e5, MIN = 6e4, TRIM = '<command-name>/tokens-on-trial:trim-suggester</command-name>', PAGE = '<command-name>/tokens-on-trial:stats-page</command-name>', TRIAL = '<command-name>/tokens-on-trial:trial-runner</command-name>';

// chats: { name: [[minute, message, tokens of each step, runs the plugin]] }. Each step ends 10 seconds after the last.
async function setup(chats, changes = []) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-spent-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot');
  put(path.join(root, '.git', 'HEAD'), 'x'); put(path.join(root, 'CLAUDE.md'), '# Shop\n');
  for (const [name, says] of Object.entries(chats)) {
    const rows = [], add = (t, o) => rows.push({ cwd: root, timestamp: new Date(t).toISOString(), ...o });
    says.forEach(([min, text, sizes, tot, cmd = 'apply'], i) => {
      add(T0 + min * MIN, { type: 'user', promptId: `${name}-${i}`, message: { role: 'user', content: text } });
      sizes.forEach((n, k) => add(T0 + min * MIN + (k + 1) * 1e4, { type: 'assistant', message: { id: `${name}-${i}-${k}`, model: 'claude-opus-5-6', stop_reason: k < sizes.length - 1 ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: n - 10, cache_creation_input_tokens: 0, output_tokens: 10 },
        content: tot && !k ? [{ type: 'tool_use', id: `${name}-${i}-u`, name: 'Bash', input: { command: 'node "/x/tokens-on-trial/scripts/tot.js" ' + cmd + ' --code x', description: 'Apply' } }] : [{ type: 'text', text: 'ok' }] } }));
    });
    put(path.join(dir, 'projects', 'shop', name + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load(); const p = core.projects[0];
  for (const c of changes) put(path.join(home, 'history', c.id, 'record.json'), { at: new Date(T0 + c.min * MIN).toISOString(), project: p.key, tokens: 100, titles: ['Cut a'], undone: null, files: [], ...c });
  const reveal = (id, min, v, from = min, code = 'abcdef0123') => { const d = path.join(home, 'trials', `${id}-${code}`), f = path.join(d, 'outcome.json'); put(path.join(d, 'key.json'), []); put(f, v); const t = new Date(T0 + min * MIN); fs.utimesSync(f, t, t); const k = new Date(T0 + from * MIN); fs.utimesSync(path.join(d, 'key.json'), k, k); };
  for (const k of ['CLAUDE_CODE_SESSION_ID']) delete process.env[k];
  return { base, dir, home, core, daily, p, reveal, get: () => spent(core, p) };
}
const at = (min, s = 15) => min + s / 60; // while the message sent at that minute was being worked on

test('making a trim counts from its command to the change, and leaves out other talk in between', async () => {
  const x = await setup({ a: [[0, 'before', [5000]], [1, TRIM, [1000, 1100], true], [2, 'what about lunch?', [9000]], [3, 'yes, do it', [1200, 1300], true], [4, 'thanks', [7000]]] }, [{ id: 't1', min: at(3) }]);
  assert.deepEqual(x.get().t1, { make: 4600, test: 0, trials: 0, running: false, makeWhole: true, testWhole: true, complete: true, shared: false, page: false, how: 'measured', edges: {}, less: {} });
});

test('two trims from one command never pay for the same message twice', async () => {
  const x = await setup({ a: [[1, TRIM, [1000], true], [2, 'yes to the first', [2000, 2000], true], [3, 'the second too', [3000, 3000], true]] }, [{ id: 't1', min: at(2, 12) }, { id: 't2', min: at(2, 14) }, { id: 't3', min: at(3) }]), s = x.get();
  assert.deepEqual([s.t1.make, s.t2.make, s.t3.make], [5000, 0, 6000]); assert.deepEqual([s.t1.shared, s.t2.shared, s.t3.shared], [false, true, false]);
});

test('a trim made on the page isn’t charged for a chat that ran at the same time, but for the check that found it', async () => {
  const chats = { a: [[1, TRIM, [1000, 1000], true]] };
  const x = await setup(chats, [{ id: 'p1', min: at(1), via: 'page' }, { id: 'p2', min: at(1, 16), via: 'page', check: { at: 5, tokens: 800 } }, { id: 'p3', min: at(1, 17), via: 'page', check: { at: 5, tokens: 800 } }]), s = x.get();
  assert.deepEqual([s.p1.make, s.p2.make, s.p3.make], [0, 800, 0]); assert.ok(s.p1.page && s.p1.complete && s.p3.shared && !s.p2.page);
});

test('a change that no chat explains is not known, which isn’t the same as nothing', async () => {
  const x = await setup({ a: [[1, 'fix the bug', [1000, 1000]]], b: [[1, PAGE, [500, 500], true]] }, [{ id: 'old', min: at(9) }, { id: 'busy', min: 1 + 30 / 60 }]), s = x.get();
  assert.equal(s.old.make, null); assert.equal(s.old.complete, false); assert.equal(s.busy.make, null, 'the messages were finished by then');
});

test('testing counts the trial’s own sessions and the chat that ran it', async () => {
  const x = await setup({ a: [[1, TRIM, [1000], true], [2, 'yes', [2000, 2000], true], [5, TRIAL, [400], true, 'newfile'], [6, 'yes', [500], true, 'trial start'], [20, 'A background task reported back', [600, 600], true, 'trial reveal']] }, [{ id: 't1', min: at(2) }, { id: 't1-2', min: at(2, 16) }]);
  x.reveal('t1', at(20), { tokens: 90000 }, at(6, 8)); const s = x.get(); assert.equal(s.t1.make, 5000); assert.equal(s.t1.test, 92100); assert.ok(s.t1.complete); assert.equal(s['t1-2'].trials, 0);
  x.reveal('t1', at(20), { verdict: 'made before 0.9.44', cost: 1 }, at(6, 8)); const o = x.get().t1; assert.equal(o.test, 2100); assert.equal(o.complete, false, 'its sessions didn’t say');
});

test('what was found outlives the logs, and a file that can’t be read is left alone', async () => {
  const x = await setup({ a: [[1, TRIM, [1000], true], [2, 'yes', [2000, 2000], true]], b: [[60, 'work', [3000]]] }, [{ id: 't1', min: at(2) }]), file = path.join(x.home, 'trim-costs.json');
  keep(x.core, x.core.projects); const was = fs.readFileSync(file, 'utf8'); assert.ok(!was.includes(x.base), 'no folders');
  fs.rmSync(path.join(x.dir, 'projects', 'shop', 'a.jsonl')); await x.core.load(); x.p = x.core.projects[0]; assert.equal(spent(x.core, x.p).t1.make, 5000); keep(x.core, x.core.projects); assert.equal(fs.readFileSync(file, 'utf8'), was);
  fs.rmSync(file); fs.mkdirSync(file); keep(x.core, x.core.projects); assert.ok(fs.statSync(file).isDirectory());
});

test('the saving next to it counts every step since, as the use does', async () => {
  const x = await setup({ a: [[1, TRIM, [1000], true], [2, 'yes', [2000, 2000], true]], b: [[60, 'work', [3000, 3000, 3000]]], c: [[90, 'more', [3000]]] }, [{ id: 't1', min: at(2) }]), t = overview(x, x.p).trims[0];
  assert.equal(t.startsSince, 2); assert.equal(t.savedSoFar, 200); assert.equal(t.stepsSince, 4); assert.equal(t.savedAtEveryStep, 400); assert.equal(t.used.make, 5000);
  const lim = await setup({ a: [[1, 'x', [1000]]] }, [{ id: 'l', min: 2, kind: 'limit' }]); assert.deepEqual(lim.get(), {});
});

test('a trial keeps the tokens of every session, also of one that stopped halfway', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-used-')), run = (n, v) => put(path.join(d, 'results', n, 'result.json'), v);
  assert.deepEqual(trial.used(d), { tokens: null, missing: false });
  run('run-01', { tokens: 700 }); run('run-02', { tokens: 300 }); put(path.join(d, 'lost.json'), { tokens: 50, missing: 0 }); assert.deepEqual(trial.used(d), { tokens: 1050, missing: false });
  run('run-03', { cost: 1 }); assert.deepEqual(trial.used(d), { tokens: 1050, missing: true });
});

test('a session’s total has its helper agents in it, and a failed one still says what it used', { skip: process.platform === 'win32' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-ask-')), fake = path.join(base, 'claude'), was = process.env.TOT_CLAUDE;
  const say = async v => { fs.writeFileSync(fake, `#!${process.execPath}\nprocess.stdin.resume().on('end',()=>console.log(${JSON.stringify(JSON.stringify(v))}))`, { mode: 0o755 }); process.env.TOT_CLAUDE = fake; try { return await ask({ cwd: base, prompt: 'x', minutes: 1 }); } finally { if (was === undefined) delete process.env.TOT_CLAUDE; else process.env.TOT_CLAUDE = was; } };
  const usage = { input_tokens: 5, output_tokens: 5 }, modelUsage = { a: { inputTokens: 5, outputTokens: 5 }, b: { cacheReadInputTokens: 90 } };
  assert.equal((await say({ type: 'result', result: 'ok', usage })).tokens, 10); assert.equal((await say({ type: 'result', result: 'ok', usage, modelUsage })).tokens, 100);
  const bad = await say({ type: 'result', is_error: true, result: 'limit', modelUsage }); assert.equal(bad.ok, false); assert.equal(bad.tokens, 100); assert.equal((await say({ type: 'result', result: 'ok' })).tokens, null);
});

test('two chats at once: the one that made the change pays, and an unclear case is not known', async () => {
  const b = (first, cmd) => [[2, first, [500, 500, 500], true, cmd]], a = [[1, TRIM, [1000], true, 'names'], [2, 'yes', [2000, 2000, 2000], true]], c = [{ id: 't1', min: at(2) }];
  assert.equal((await setup({ a, b: b('<command-name>/tokens-on-trial:usage-report</command-name>', 'usage') }, c)).get().t1.make, 7000);
  assert.equal((await setup({ a, b: b('go on', 'apply') }, c)).get().t1.make, 7000, 'the one that began with the command');
  const two = { a, b: b(TRIM, 'apply') }; assert.equal((await setup(two, c)).get().t1.make, null); assert.equal((await setup(two, [{ ...c[0], session: 'b' }])).get().t1.make, 1500);
  const s = (await setup({ a: [[2, 'yes', [2000, 2000], true]] }, c)).get().t1; assert.equal(s.make, 4000); assert.equal(s.complete, false, 'the command that began it wasn’t found');
});

test('a trial that was started again counts every message, also in another chat', async () => {
  const x = await setup({ a: [[1, TRIAL, [4000], true, 'newfile'], [2, 'yes', [4000, 4000], true, 'trial start'], [3, 'and lunch?', [9999]], [4, TRIAL, [7000], true, 'trial start']], b: [[10, TRIAL, [100], true, 'history'], [11, 'yes', [3000, 3000], true, 'trial reveal']] }, [{ id: 't1', min: 0 }]);
  x.reveal('t1', at(11), { tokens: 50000 }, at(2, 12)); const s = x.get().t1; assert.equal(s.test, 50000 + 4000 + 8000 + 7000 + 100 + 6000); assert.ok(s.testWhole); assert.equal(s.make, null);
});

test('what was saved still adds up once the logs are gone, on the day of the trim too', async () => {
  const x = await setup({ a: [[1, TRIM, [1000], true], [2, 'yes', [2000, 2000], true]], b: [[5, 'work', [3000, 3000, 3000]]], c: [[8, 'more', [3000, 3000]]], z: [[-90, 'old', [10]]] }, [{ id: 't1', min: at(2) }]), t = () => overview(x, x.p).trims[0], was = t(); assert.equal(was.savedAtEveryStep, 500);
  x.daily.save(x.core.projects); keep(x.core, x.core.projects); for (const n of ['a', 'b', 'c']) fs.rmSync(path.join(x.dir, 'projects', 'shop', n + '.jsonl')); await x.core.load(); x.p = x.core.projects[0];
  const now = t(); for (const k of ['startsSince', 'stepsSince', 'savedAtEveryStep', 'stepsMissing']) assert.equal(now[k], was[k], k);
});

test('later days keep their steps, and a day saved by an older version says it may be more', async () => {
  const x = await setup({ a: [[0, 'x', [10]]], b: [[1, 'work', [3000, 3000, 3000]]] }, [{ id: 't1', min: -5 * 1440 }]), t = () => overview(x, x.p).trims[0], file = x.daily.file;
  x.daily.save(x.core.projects); fs.rmSync(path.join(x.dir, 'projects', 'shop', 'b.jsonl')); await x.core.load(); x.p = x.core.projects[0]; assert.equal(t().stepsSince, 4); assert.equal(t().stepsMissing, undefined);
  const j = JSON.parse(fs.readFileSync(file)); for (const p of Object.values(j.projects)) { delete p.logs; for (const d in p.days) p.days[d] = p.days[d].slice(0, 15); } fs.writeFileSync(file, JSON.stringify(j)); assert.equal(t().stepsSince, 2); assert.equal(t().stepsMissing, true);
});

test('a damaged file never breaks the page, and a check without a count is not known', async () => {
  const x = await setup({ a: [[1, 'x', [1000]]] }, [{ id: 't1', min: at(1), via: 'page', check: { at: 5, tokens: null } }]), d = path.join(x.home, 'trials', 't1-abcdef0123'), file = path.join(x.home, 'trim-costs.json');
  put(path.join(d, 'key.json'), []); put(path.join(d, 'results', 'run-01', 'result.json'), { tokens: 5 });
  for (const lost of ['null', '{}', '[', '{"tokens":"x"}']) { put(path.join(d, 'lost.json'), lost); const s = x.get().t1; assert.equal(s.test, 5, lost); assert.equal(s.make, null); }
  for (const bad of ['null', '{"trims":{"t1":null}}', '{"trims":{"t1":{"make":5,"tests":{"q":null},"edges":[1]}}}', '{"trims":']) { put(file, bad); x.get(); keep(x.core, x.core.projects); assert.ok(JSON.parse(fs.readFileSync(file)).trims.t1, bad); }
  assert.equal(fs.readdirSync(x.home).filter(n => n.includes('damaged')).length, 2);
});

test('a trial that was killed while sessions ran says that some are missing', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-open-')); put(path.join(d, 'results', 'run-01', 'result.json'), { tokens: 700 }); put(path.join(d, 'open', 'run-02'), ''); assert.deepEqual(trial.used(d), { tokens: 700, missing: true });
});

test('the page says what is known, and never more', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/core/page/more.js'), 'utf8'), { costOf, verdictOf } = require('node:vm').runInNewContext(`const num = n => n.toLocaleString('en-US'); ${src.slice(src.indexOf('const tokensOf'), src.indexOf('function drawSaving'))}; ({ costOf, verdictOf })`);
  const u = v => ({ make: 5000, test: 0, trials: 0, makeWhole: true, testWhole: true, complete: true, shared: false, page: false, running: false, ...v }), say = (used, saved, v, t) => verdictOf({ savedPerStart: 5, startsSince: 1, savedAtEveryStep: saved, used: u(v), ...t }, used);
  assert.match(costOf(u()), /^Making it took 5,000 tokens \(measured\)\. It hasn’t been tested/); assert.match(costOf(u({ make: null, trials: 1, test: 9, testWhole: false })), /isn’t known\. Testing it took at least 9 tokens/); assert.match(costOf(u({ makeWhole: false })), /took at least 5,000/);
  assert.match(say(5000, 5000), /as much as it used\.$/); assert.match(say(5000, 5001), /more than it used/); assert.match(say(5000, 4999), /hasn’t saved as much/); assert.match(say(5000, 9000, { complete: false }), /can’t say/); assert.match(say(5000, 4000, {}, { stepsMissing: true }), /can’t say/); assert.match(say(null, 9000, { make: null }), /isn’t known/); assert.match(say(0, 9, { make: 0, page: true }), /used nothing/); assert.match(say(5000, 0, {}, { startsSince: 0 }), /too soon/);
});

test('a number that was saved never shrinks, or moves to another chat, when logs go away one by one', async () => {
  const gone = async (x, n) => { keep(x.core, x.core.projects); fs.rmSync(path.join(x.dir, 'projects', 'shop', n + '.jsonl')); await x.core.load(); x.p = x.core.projects[0]; keep(x.core, x.core.projects); return x.get().t1; };
  const two = { a: [[1, TRIM, [1000], true, 'names'], [2, 'yes', [6000, 6000], true]], b: [[2, TRIM, [500, 500, 500], true]] };
  const s = await gone(await setup(two, [{ id: 't1', min: at(2), session: 'a' }]), 'a'); assert.equal(s.make, 13000); assert.ok(s.makeWhole);
  assert.equal((await gone(await setup(two, [{ id: 't1', min: at(2) }]), 'a')).make, null, 'unclear stays unclear');
  const x = await setup({ a: [[1, TRIAL, [100], true, 'history'], [2, 'yes', [200, 200], true, 'trial start'], [9, 'go on', [300, 300], true, 'trial reveal']], b: [[5, TRIAL, [7000], true, 'trial start']] }, [{ id: 't1', min: 0 }]); x.reveal('t1', at(9), { tokens: 50 }, at(2, 12));
  assert.equal(x.get().t1.test, 8150); const t = await gone(x, 'b'); assert.equal(t.test, 8150); assert.ok(t.testWhole);
});

test('the chat that was found first stays, however large another one is', async () => {
  const gone = async (x, n) => { keep(x.core, x.core.projects); fs.rmSync(path.join(x.dir, 'projects', 'shop', n + '.jsonl')); await x.core.load(); x.p = x.core.projects[0]; keep(x.core, x.core.projects); return x.get().t1; };
  const x = await setup({ a: [[1, TRIM, [1000], true, 'names'], [2, 'yes', [6000, 6000], true]], b: [[2, 'go on', [18000, 18000, 18000], true]] }, [{ id: 't1', min: at(2) }]); assert.equal(x.get().t1.make, 13000); assert.equal((await gone(x, 'a')).make, 13000); assert.ok(x.get().t1.makeWhole);
  const y = await setup({ a: [[1, TRIAL, [100], true, 'history'], [2, 'yes', [200, 200, 200], true, 'trial start'], [9, 'go on', [300, 300], true, 'trial reveal']], b: [[2, 'how is it?', [15000, 15000, 15000], true, 'trial status']] }, [{ id: 't1', min: 0 }]); y.reveal('t1', at(9), { tokens: 50 }, at(2, 12)); const was = y.get().t1.test; assert.equal((await gone(y, 'a')).test, was);
});

test('a chat that only looked for a task doesn’t pay for a trial that ran at the same time', async () => {
  const x = await setup({ a: [[1, TRIAL, [100], true, 'history'], [2, 'yes', [200, 200], true, 'trial start'], [9, 'go on', [300, 300], true, 'trial reveal']], b: [[5, TRIAL, [7000], true, 'trial commits']] }, [{ id: 't1', min: 0 }]); x.reveal('t1', at(9), { tokens: 50 }, at(2, 12)); assert.equal(x.get().t1.test, 1150);
});

test('a trial left unfinished long ago doesn’t cast doubt on a later one', async () => {
  const x = await setup({ a: [[100, TRIAL, [100, 100], true, 'trial start'], [101, 'go on', [300, 300], true, 'trial reveal']] }, [{ id: 't0', min: 0 }, { id: 't1', min: 1 }]), d = path.join(x.home, 'trials', 't0-0123456789', 'key.json'), old = new Date(T0);
  put(d, []); fs.utimesSync(d, old, old); x.reveal('t1', at(101), { tokens: 50 }, at(100, 12)); assert.ok(x.get().t1.testWhole); assert.equal(x.get().t1.test, 850); assert.equal(x.get().t0.testWhole, false);
});

test('a change names its chat only when a log has that name', async () => {
  const id = 'chat-1234', x = await setup({ [id]: [[1, 'x', [10]]] }), { main } = require('../src/core/cli'), plan = path.join(x.base, 'p.json');
  const go = async (env, old, now) => { put(plan, { edits: [{ file: 'CLAUDE.md', old, new: now }] }); const said = [], run = (...a) => main(['apply', '--plan', plan, '--project', path.join(x.base, 'shop'), ...a], { dir: x.dir, historyDir: path.join(x.home, 'history'), print: s => said.push(s) });
    process.env.CLAUDE_CODE_SESSION_ID = env; try { await run(); await run('--code', JSON.parse(said[said.length - 1]).code); } finally { delete process.env.CLAUDE_CODE_SESSION_ID; } const done = JSON.parse(said[said.length - 1]).id; return x.core.history.list().find(r => r.id === done).session; };
  assert.equal(await go(id, 'Shop', 'Store'), id); assert.equal(await go('another-id', 'Store', 'Mart'), undefined);
});
