'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { main } = require('../src/core/cli'), { build } = require('./fixture'), skip = process.platform === 'win32';

// A project with a real history: a bug in add.js, then a commit that fixes it and adds a test.
async function setup(body) {
  const f = build(), at = { dir: f.claude, historyDir: path.join(f.base, 'tot', 'history') }, file = n => path.join(f.root, n);
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: f.root, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q'); fs.writeFileSync(file('add.js'), 'module.exports = (a, b) => a - b;\n'); git('add', '-A'); git('commit', '-qm', 'start');
  fs.writeFileSync(file('add.js'), 'module.exports = (a, b) => a + b;\n'); fs.writeFileSync(file('add.test.js'), "if (require('./add')(2, 2) !== 4) process.exit(1);\n"); git('add', '-A'); git('commit', '-qm', 'Fix adding'); const fix = git('rev-parse', 'HEAD');
  fs.writeFileSync(file('add.js'), 'module.exports = (a, b) => a + b; // later\n'); git('commit', '-qam', 'Later');
  const run = async (...a) => { const said = []; await main([...a, '--project', f.root], { ...at, print: s => said.push(s) }); return JSON.parse(said[said.length - 1]); };
  const put = (n, v) => { const p = path.join(f.base, n); fs.writeFileSync(p, JSON.stringify(v)); return p; };
  const plan = put('p.json', { edits: [{ file: 'CLAUDE.md', old: 'Version 1 shipped in March with search, tags and a shopping list for each week.', new: 'Old news.' }] });
  await run('apply', '--plan', plan, '--code', (await run('apply', '--plan', plan)).code);
  const claude = path.join(f.base, 'claude'); fs.writeFileSync(claude, `#!${process.execPath}\nconst fs=require('fs');process.stdin.resume().on('end',()=>{${body || ''};console.log(JSON.stringify({type:'result',is_error:false,result:'done',total_cost_usd:fs.readFileSync('CLAUDE.md','utf8').includes('March')?0.03:0.01}))})`, { mode: 0o755 }); process.env.TOT_CLAUDE = claude;
  return { ...f, git, run, put, fix, start: (t, ...more) => run('trial', 'start', '--tasks', put('t.json', { runs: 2, tasks: [t] }), ...more) };
}
const job = (x, more) => ({ id: 'fix', prompt: 'Adding gives wrong numbers. Fix it.', commit: x.fix, bring: ['add.test.js'], checks: [{ name: 'adds up', run: 'node add.test.js' }], ...more });
// Shows the plan, then says yes to it.
const yes = async (x, t) => x.start(t, '--code', (await x.start(t)).code);

test('trial: a task from Git history starts before the commit, and its check is proved before anything is paid for', { skip }, async () => {
  const x = await setup("if(fs.existsSync('add.test.js'))process.exit(1);if(require('child_process').spawnSync('git',['log','--oneline'],{encoding:'utf8'}).stdout.includes('Fix adding'))process.exit(1);fs.writeFileSync('add.js',fs.readFileSync('add.js','utf8').replace('a - b','a + b'))"), before = x.git('status', '--porcelain');
  const s = await x.start(job(x)); assert.equal(s.started, false); assert.deepEqual(s.commandsThisRuns, ['node add.test.js']); assert.equal(x.git('status', '--porcelain'), before);
  const r = await x.start(job(x), '--code', s.code); assert.deepEqual(r.proof.fix, { 'adds up': 'fails before the work, passes after it' }); assert.equal(r.stopped, null); assert.equal(r.finished, 4);
  const o = await x.run('trial', 'reveal', r.dir); assert.deepEqual(o.fullPasses, { old: 2, new: 2 }); assert.deepEqual(o.costPerVersion, { old: 0.06, new: 0.02 }); assert.match(o.costNote, /not proof/i);
  assert.equal(x.git('status', '--porcelain'), before); assert.equal(x.git('log', '--oneline').split('\n').length, 3);
});
test('trial: an unfair check stops the trial before it starts', { skip }, async () => {
  const x = await setup();
  await assert.rejects(yes(x, job(x, { checks: [{ name: 'easy', run: 'exit 0' }] })), /easy.*already passes/s);
  await assert.rejects(yes(x, job(x, { checks: [{ name: 'hard', run: 'exit 1' }] })), /hard.*finished/s);
  const keeps = await yes(x, job(x, { checks: [{ name: 'adds up', run: 'node add.test.js' }, { name: 'still loads', run: 'node add.js', stays: true }] })); assert.match(keeps.proof.fix['still loads'], /before and after/);
  await assert.rejects(yes(x, job(x, { checks: [{ name: 'breaks', run: 'node add.test.js', stays: true }] })), /breaks.*before/s);
});
test('trial: without a finished version, only half is proved, and it says so', { skip }, async () => {
  const x = await setup(), t = { id: 'a', prompt: 'x', checks: [{ name: 'made', run: 'test -f made.txt' }] };
  assert.match((await yes(x, t)).proof.a.made, /not shown/);
  assert.match((await yes(x, { ...t, done: { 'made.txt': 'hi' } })).proof.a.made, /passes after/);
  await assert.rejects(x.start({ ...t, done: { '../out.txt': 'hi' } }), /inside/); await assert.rejects(x.start({ ...t, commit: '--output=x' }), /commit/);
});
test('trial: lists commits that would make a good task', { skip }, async () => {
  const x = await setup(), r = await x.run('trial', 'commits'); assert.equal(r.commits.length, 1); assert.equal(r.commits[0].subject, 'Fix adding'); assert.deepEqual(r.commits[0].tests, ['add.test.js']); assert.ok(x.fix.startsWith(r.commits[0].commit));
});

test('trial: a check that watches the trimmed text has to quote it, and has to fail on work that ignores it', { skip }, async () => {
  const x = await setup(), old = 'Version 1 shipped in March', job = (more, check) => ({ id: 'name', prompt: 'Add a card.', done: { 'user-card.js': '1' }, checks: [{ name: 'dashes', run: 'node -e "process.exit(require(\'fs\').existsSync(\'user-card.js\')?0:1)"', watches: old, ...check }], ...more });
  const s = await x.start(job({ slip: { 'userCard.js': '1' } })); assert.deepEqual(s.watched, [{ task: 'name', check: 'dashes', text: old }]); assert.match((await yes(x, job({ slip: { 'userCard.js': '1' } }))).proof.name.dashes, /fails when the old text is ignored/);
  await assert.rejects(yes(x, job({ slip: { 'user-card.js': '1' } })), /passes on work that ignores/);
  await assert.rejects(x.start(job({}, { watches: 'Old news.' })), /isn’t in the text the trim took out/);
  const none = await x.start(job({}, { watches: undefined })); assert.deepEqual(none.watched, []); assert.match(none.warning, /No check watches/);
});

test('trial: refused commands are counted for each version, and a gap is said beside the cost', { skip }, async () => {
  const deny = old => `const no=fs.readFileSync('CLAUDE.md','utf8').includes('March')?${old}:2;fs.writeFileSync('add.js','module.exports = (a, b) => a + b;');console.log(JSON.stringify({type:'result',is_error:false,result:'done',total_cost_usd:0.01,permission_denials:Array(no).fill({tool_name:'Bash',tool_use_id:'x',tool_input:{command:'cat > add.js <<E\\nlong text'}})}));process.exit(0)`;
  const go = async old => { const x = await setup(deny(old)), r = await x.start(job(x), '--code', (await x.start(job(x))).code); assert.equal(r.stopped, null); return x.run('trial', 'reveal', r.dir); };
  const a = await go(0); assert.deepEqual(a.refused, { old: { times: 0, runs: 0 }, new: { times: 4, runs: 2 }, what: [{ command: 'Bash: cat > add.js <<E', times: 4 }] });
  assert.match(a.costNote, /refused 0 times with the old text and 4 times with the new.*can’t be compared/s); assert.match(a.costNote, /not proof/);
  const b = await go(2); assert.doesNotMatch(b.costNote, /can’t be compared/); assert.equal(b.refused.old.times, 4);
});
test('trial: when Claude Code doesn’t say what it refused, the result doesn’t claim there was nothing', { skip }, async () => {
  const x = await setup("fs.writeFileSync('add.js','module.exports = (a, b) => a + b;')"), r = await x.start(job(x), '--code', (await x.start(job(x))).code); assert.equal((await x.run('trial', 'reveal', r.dir)).refused, null);
});
test('trial: its start is the moment of the yes, also when proving the checks takes a while', { skip }, async () => {
  const x = await setup(), t = job(x, { checks: [{ name: 'adds up', run: 'sleep 1; node add.test.js' }] }), { code } = await x.start(t), said = Date.now(), r = await x.start(t, '--code', code), late = fs.statSync(path.join(r.dir, 'key.json')).mtimeMs - said;
  assert.ok(Date.now() - said > 2000 && late < 1000, `${late} ms late`);
});
