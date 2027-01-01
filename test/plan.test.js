'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const plan = require('../src/core/plan'), line = require('../src/core/plan-line');
const T = 1.8e12, S = T / 1000, lim = (five, week, at = S + 3600) => ({ ...(five !== null && { five_hour: { used_percentage: five, resets_at: at } }), ...(week !== null && { seven_day: { used_percentage: week, resets_at: S + 9e4 } }) });
function setup(settings) { const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot plan-')), at = { home: path.join(base, 'tot'), core: { dir: path.join(base, '.claude') } }, file = path.join(at.core.dir, 'settings.json'); fs.mkdirSync(at.core.dir); if (settings) fs.writeFileSync(file, settings); return { ...at, at, file }; }
const turn = (x, on) => plan.apply(x.at, on, plan.preview(x.at, on).code);

test('plan: keeps the newest number, and an older session can’t turn it back', () => {
  const a = line.merge({}, lim(10, 40), T); assert.deepEqual(a.five_hour, { used: 10, resets: S + 3600, at: T });
  assert.equal(line.merge(a, lim(6, 41), T).five_hour.used, 10); assert.equal(line.merge(a, lim(6, 41), T).seven_day.used, 41);
  assert.equal(line.merge(a, lim(2, 40, S + 7200), T).five_hour.used, 2, 'a new window starts over'); assert.equal(line.merge(a, lim(90, 40, S - 9000), T).five_hour.used, 10, 'an old window is over'); assert.equal(line.merge(a, lim(4, 40, S + 900), T).five_hour.used, 4, 'another account');
  assert.equal(line.merge(a, lim(null, 50), T).five_hour.used, 10); assert.deepEqual(line.merge({}, { five_hour: { used_percentage: 'x' } }, T), {});
});
test('plan: turned on after a look, runs for real, and turned off again without touching the rest', () => {
  const was = '{\n    "model": "opus",\n    "env": { "KEY": "secret" }\n}\n', x = setup(was), p = plan.preview(x.at, true);
  assert.equal(fs.readFileSync(x.file, 'utf8'), was); assert.ok(!JSON.stringify(p.files).includes('secret')); assert.throws(() => plan.apply(x.at, true, 'nope'), /changed/);
  assert.equal(turn(x, true).on, true); const s = JSON.parse(fs.readFileSync(x.file, 'utf8')); assert.equal(s.env.KEY, 'secret'); assert.equal(s.model, 'opus');
  const soon = Math.round(Date.now() / 1000) + 3600, run = input => spawnSync(...(process.platform === 'win32' ? ['powershell', ['-NoProfile', '-Command', s.statusLine.command]] : ['sh', ['-c', s.statusLine.command]]), { input, encoding: 'utf8' });
  assert.equal(run('{}').stdout.trim(), ''); assert.equal(run('not json').status, 0);
  assert.equal(run(JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.4, resets_at: soon }, seven_day: { used_percentage: 41, resets_at: soon } } })).stdout.trim(), 'Plan used: 5 hours 23%, week 41%');
  const st = plan.status(x.at); assert.equal(st.five.used, 23.4); assert.equal(st.week.over, false); assert.equal(plan.status(x.at, Date.now() + 9e6).five.over, true);
  assert.equal(turn(x, false).on, false); assert.deepEqual(JSON.parse(fs.readFileSync(x.file, 'utf8')), JSON.parse(was)); assert.ok(!fs.existsSync(path.join(x.home, 'plan')));
});
test('plan: a status line of the person’s own is left alone, and so is a broken file', () => {
  const x = setup('{"statusLine":{"type":"command","command":"mine.sh"}}'); assert.equal(plan.status(x.at).other, true); assert.throws(() => plan.preview(x.at, true), /already have/); assert.deepEqual(plan.preview(x.at, false).files, []);
  assert.throws(() => plan.preview(setup('{ broken').at, true), /valid JSON/);
  const y = setup(); turn(y, true); fs.writeFileSync(y.file, '{ broken'); plan.refresh(y.at); assert.ok(fs.existsSync(path.join(y.home, 'plan', 'line.js')), 'a file that is broken for a moment deletes nothing');
  const z = setup(); turn(z, true); fs.writeFileSync(z.file, fs.readFileSync(z.file, 'utf8').replace('"node ', '"mine.sh; node ')); assert.throws(() => plan.preview(z.at, false), /You changed/);
});
test('plan: a settings file that wasn’t there is gone again, and a link stays a link', () => {
  const x = setup(); turn(x, true); turn(x, false); assert.ok(!fs.existsSync(x.file)); if (process.platform === 'win32') return;
  const real = path.join(x.home, '..', 'mine.json'); fs.writeFileSync(real, '{"model":"opus"}'); fs.symlinkSync(real, x.file); turn(x, true); assert.ok(fs.lstatSync(x.file).isSymbolicLink()); assert.match(fs.readFileSync(real, 'utf8'), /statusLine/); turn(x, false); assert.deepEqual(JSON.parse(fs.readFileSync(real, 'utf8')), { model: 'opus' });
});
test('trims: hiding a personal skill keeps a settings file that is a link, and undo puts it back', { skip: process.platform === 'win32' }, async () => {
  const { build } = require('./fixture'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), f = build(), home = path.join(f.base, 'tot'), was = '{\n  "model": "opus"\n}\n';
  const real = path.join(f.base, 'mine.json'), link = path.join(f.claude, 'settings.json'), skill = path.join(f.claude, 'skills', 'my-own', 'SKILL.md'); fs.writeFileSync(real, was); fs.rmSync(link, { force: true }); fs.symlinkSync(real, link);
  fs.mkdirSync(path.dirname(skill), { recursive: true }); fs.writeFileSync(skill, '---\nname: my-own\ndescription: Use when nothing else will do.\n---\nBody\n');
  const core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), s = new Suggest({ core, daily: new Daily(home) }); await core.load(); const p = core.projects.find(x => x.root === f.root), t = s.list(p).items.find(i => i.name === 'my-own');
  const id = s.apply(p, [t.id], s.preview(p, [t.id]).code); assert.ok(fs.lstatSync(link).isSymbolicLink()); assert.match(fs.readFileSync(real, 'utf8'), /my-own/); s.undo(id); assert.equal(fs.readFileSync(real, 'utf8'), was); assert.ok(fs.lstatSync(link).isSymbolicLink());
});
