'use strict';
// Saved days can't be worked out again, so a locked file or a wrong clock must
// never delete them.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const { Daily, FIELDS, dayBefore, day } = require('../src/core/daily'), { Tools } = require('../src/core/tools'), { Core } = require('../src/core/index'), { History } = require('../src/core/history'), { main } = require('../src/core/cli'), { numbers } = require('../src/core/share'), Live = require('../src/core/live');
const DAY = 864e5, NOW = new Date(2026, 11, 31, 12).getTime(), back = n => dayBefore(day(NOW), n);
const row = n => FIELDS.map((_, i) => i < 7 ? n : 0);

// One project with 28 saved days, the newest from yesterday.
function setup(settings) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-keep-')), daily = new Daily(home);
  const days = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [back(i + 1), row(5)]));
  fs.writeFileSync(daily.file, JSON.stringify({ version: 1, saved: NOW - DAY, fields: FIELDS, projects: { box: { name: 'box', days } } }));
  if (settings) fs.writeFileSync(daily.config, typeof settings === 'string' ? settings : JSON.stringify(settings));
  const on = (...at) => [{ key: 'box', name: 'box', root: home, sessions: at.map(t => session(t)) }];
  return { home, daily, on, count: () => Object.keys(JSON.parse(fs.readFileSync(daily.file, 'utf8')).projects.box.days).length };
}
const session = at => ({ steps: [{ at, model: 'claude-opus-5-6', input: 10, read: 0, write5m: 0, write1h: 0, output: 5 }], startup: 10, fresh: true, helper: false, unknown: [], checkedTo: 0 });

// Refuses to open one file, the first few times or every time.
async function locked(file, code, times, run) {
  const real = fs.readFileSync; let left = times;
  fs.readFileSync = function (f, ...a) { if (f === file && left-- > 0) throw Object.assign(new Error(code), { code }); return real.call(this, f, ...a); };
  try { return await run(); } finally { fs.readFileSync = real; }
}

for (const code of ['EBUSY', 'EPERM', 'EACCES']) test(`a history file that can’t be opened (${code}) is left as it is`, async () => {
  const x = setup(), was = fs.readFileSync(x.daily.file, 'utf8');
  assert.equal(await locked(x.daily.file, code, Infinity, () => x.daily.save(x.on(NOW), NOW)), false);
  assert.equal(fs.readFileSync(x.daily.file, 'utf8'), was); assert.deepEqual(fs.readdirSync(x.home), ['daily-usage.json']);
  assert.equal(x.daily.save(x.on(NOW), NOW), true); assert.equal(x.count(), 29);
});

test('a history file that is locked for a moment is read on a later try', async () => {
  const x = setup();
  assert.equal(await locked(x.daily.file, 'EBUSY', 2, () => x.daily.save(x.on(NOW), NOW)), true); assert.equal(x.count(), 29);
});

test('changing the days to keep waits for a locked history file', async () => {
  const x = setup({ historyDays: 90 }), core = new Core({ dir: path.join(x.home, 'claude'), historyDir: path.join(x.home, 'history') }), tools = new Tools({ core, daily: x.daily });
  await locked(x.daily.file, 'EBUSY', Infinity, () => assert.throws(() => tools.keep(5), /can’t be opened/));
  assert.equal(x.daily.settings().historyDays, 90); assert.equal(x.count(), 28);
});

test('a locked settings file doesn’t shorten the days to keep, or wipe the settings', async () => {
  const x = setup({ historyDays: 730, copyDays: null, share: { repo: 'r' } }), data = JSON.parse(fs.readFileSync(x.daily.file, 'utf8'));
  data.projects.box.days[back(500)] = row(5); fs.writeFileSync(x.daily.file, JSON.stringify(data));
  await locked(x.daily.config, 'EBUSY', Infinity, () => {
    assert.equal(x.daily.save(x.on(NOW), NOW), false); assert.equal(x.daily.copyDays(), null);
    assert.throws(() => x.daily.set({ comeBack: false }), /can’t be opened/);
  });
  assert.equal(x.count(), 29); assert.deepEqual(x.daily.settings(), { historyDays: 730, copyDays: null, share: { repo: 'r' } });
});

for (const bad of ['{"historyDays": 73', '', 'null', '[]', '5', '{"historyDays":"730"}']) test(`settings that can’t be understood (${bad || 'empty'}) delete no days`, () => {
  const x = setup(bad || ' '), later = NOW + DAY, data = JSON.parse(fs.readFileSync(x.daily.file, 'utf8'));
  data.projects.box.days[back(500)] = row(5); fs.writeFileSync(x.daily.file, JSON.stringify(data));
  assert.equal(x.daily.save(x.on(later), later), true); assert.equal(x.count(), 30);
  if (!bad.includes('"730"')) assert.equal(x.daily.copyDays(), null);
});

test('damaged settings are set aside before new ones are written, and still delete no days', () => {
  const x = setup('{"historyDays": 73'), data = JSON.parse(fs.readFileSync(x.daily.file, 'utf8'));
  data.projects.box.days[back(500)] = row(5); fs.writeFileSync(x.daily.file, JSON.stringify(data));
  x.daily.set({ comeBack: false }); const aside = fs.readdirSync(x.home).filter(f => /^settings-damaged-\d+\.json$/.test(f));
  assert.equal(aside.length, 1); assert.equal(fs.readFileSync(path.join(x.home, aside[0]), 'utf8'), '{"historyDays": 73');
  x.daily.save(x.on(NOW), NOW); assert.equal(x.count(), 30); assert.equal(x.daily.settings().comeBack, false); assert.equal(x.daily.copyDays(), null);
});

test('settings saved with a byte order mark are read as they are', () => { assert.equal(setup('\uFEFF{"historyDays":730}').daily.settings().historyDays, 730); });

test('a locked settings file: nothing goes online, and nothing is done halfway', async () => {
  const x = setup({ breakdown: { on: true, off: ['a', 'b'] } }), core = new Core({ dir: path.join(x.home, 'claude'), historyDir: path.join(x.home, 'history') }), calls = [];
  const tools = new Tools({ core, daily: x.daily, exec: (...c) => { calls.push(c); return { status: 0 }; }, machine: { user: x.home } }); core.projects = [];
  await locked(x.daily.config, 'EBUSY', Infinity, async () => {
    assert.throws(() => numbers(core, x.daily), /nothing was sent/); assert.throws(() => tools.at('10:00', true), /can’t be opened/); assert.throws(() => tools.keepCopies(5), /can’t be opened/);
    for (const a of [['summary', '--at', 'off'], ['copies', 'delete']]) await assert.rejects(main(a, { dir: core.dir, historyDir: path.join(x.home, 'history'), print() {} }), /can’t be opened/);
  });
  assert.equal(calls.length, 0); assert.deepEqual(x.daily.settings().breakdown.off, ['a', 'b']);
});

const every = (n, to) => Array.from({ length: Math.floor(to / n) }, (_, i) => (i + 1) * n);
test('a locked settings file keeps the live settings, and the script that a daily job runs', async () => {
  const live = { on: true, wait: 45, hours: { from: '09:00', to: '17:00' } }, x = setup({ collectAt: '09:00', live }), script = path.join(x.home, 'collector', 'tot.js');
  fs.mkdirSync(path.dirname(script)); fs.writeFileSync(script, ''); const calls = [], exec = (...c) => { calls.push(c); return { status: 0 }; };
  await locked(x.daily.config, 'EBUSY', Infinity, async () => {
    await main(['record'], { dir: path.join(x.home, 'claude'), historyDir: path.join(x.home, 'history'), print() {} }); assert.ok(fs.existsSync(script));
    for (const h of [null, { from: '10:00', to: '11:00' }]) assert.throws(() => Live.setHours({ home: x.home, daily: x.daily, core: {}, exec, machine: { user: x.home } }, h, true), /can’t be opened/);
  });
  assert.equal(calls.length, 0);
  // Locked for one read: the other live settings stay.
  await locked(x.daily.config, 'EBUSY', 1, () => Live.set(x.daily, { on: false })); assert.deepEqual(x.daily.settings().live, { ...live, on: false });
});

test('settings that are locked for only part of a start-up delete no script folders', async () => {
  for (let skip = 0; skip < 12; skip++) for (const times of [1, 2, 3, 5]) {
    const x = setup({ collectAt: '09:00', live: { hours: { from: '09:00', to: '17:00' } }, shortcut: { file: path.join('/nowhere', 'x'), node: process.execPath } }), dirs = ['collector', 'shortcut'].map(n => path.join(x.home, n)), real = fs.readFileSync; for (const d of dirs) fs.mkdirSync(d);
    let n = 0; fs.readFileSync = function (f, ...a) { if (f === x.daily.config && ++n > skip && n <= skip + times) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real.call(this, f, ...a); };
    try { await main(['record'], { dir: path.join(x.home, 'claude'), historyDir: path.join(x.home, 'history'), print() {}, exec: () => ({ status: 0 }), machine: { user: x.home } }); } finally { fs.readFileSync = real; }
    for (const d of dirs) assert.ok(fs.existsSync(d), `${path.basename(d)} after ${skip} reads, ${times} locked`);
  }
});

// Saves at each of these days after NOW, with use on it unless told otherwise.
const run = (x, days, use = true) => { for (const n of days) x.daily.save(use ? x.on(NOW + n * DAY) : [], NOW + n * DAY); };
const has = (x, d) => { const p = JSON.parse(fs.readFileSync(x.daily.file, 'utf8')).projects.box; return !!p && d in p.days; };

test('a clock that is far ahead deletes nothing, even with use, and saving goes on after it', () => {
  const x = setup({ historyDays: 30 }); run(x, [0]); run(x, [400, 400.1, 401, 402, 403, 410]); assert.ok(has(x, back(28)));
  assert.equal(x.daily.due(NOW + 36e5), true, 'saving goes on once the clock is right'); run(x, [0.1]); assert.equal(x.daily.due(NOW + 0.1 * DAY + 1000), false);
  // Each wrong day is judged by itself, so they don't add up.
  const y = setup({ historyDays: 60 }); run(y, [0, 300, 1, 2, 300, 3, 4, 300, 5]); assert.ok(has(y, back(28)));
});

test('a clock that goes back and then far ahead deletes nothing', () => {
  const x = setup({ historyDays: 30 }); run(x, [0, -60, 400, 400.2]); assert.ok(has(x, back(28)));
});

test('two different wrong times in a row delete nothing', () => {
  for (const wrong of [[400, 800], [400, 415], [400, 400.1, 800]]) { const x = setup({ historyDays: 30 }); run(x, [0, ...wrong]); assert.ok(has(x, back(28)), String(wrong)); }
});

test('wrong days right after a real break, or a new install, delete nothing', () => {
  const x = setup({ historyDays: 30 }); run(x, [0, 10, 410, 411]); assert.ok(has(x, back(18)));
  const y = setup({ historyDays: 30 }); fs.rmSync(y.daily.file); run(y, [0, 400, 401]); assert.ok(has(y, day(NOW)));
  for (const gap of [14, 30]) { const z = setup({ historyDays: 200 }); run(z, [0, ...every(gap, 150)]); run(z, [600, 601]); assert.ok(has(z, day(NOW + gap * DAY)), String(gap)); }
});

test('a wrong clock that was believed doesn’t turn the check off once it is right', () => {
  const x = setup({ historyDays: 30 }); run(x, every(1, 20).map(n => n + 400)); run(x, [21, 22, 23]); run(x, [220]); assert.ok(has(x, day(NOW + 21 * DAY)));
});

test('a wrong clock is not believed because clock.json can’t be written', () => {
  const x = setup({ historyDays: 30 }); fs.mkdirSync(x.daily.clock + '.tot-' + process.pid + '.tmp'); run(x, [400, 400.1, 401]); assert.ok(has(x, back(28)));
});

test('damaged settings stay where they are when there is no room to write new ones', () => {
  const x = setup('{"historyDays": 73'), real = fs.writeFileSync;
  fs.writeFileSync = function (f, ...a) { if (String(f).includes('settings')) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return real.call(this, f, ...a); };
  try { assert.throws(() => x.daily.set({ comeBack: true }), /full/); } finally { fs.writeFileSync = real; }
  assert.equal(fs.readFileSync(x.daily.config, 'utf8'), '{"historyDays": 73');
});

test('without a settings file, days go after a year', () => {
  const x = setup(), data = JSON.parse(fs.readFileSync(x.daily.file, 'utf8')); data.projects.box.days[back(500)] = row(5); fs.writeFileSync(x.daily.file, JSON.stringify(data));
  run(x, [0]); assert.ok(!has(x, back(500)) && has(x, back(28)));
});

test('numbers of days that make no sense delete nothing, also after another setting is changed', () => {
  for (const n of ['730', 730.5, null, 400000, 1e9]) {
    const x = setup({ historyDays: n, copyDays: '400' }), data = JSON.parse(fs.readFileSync(x.daily.file, 'utf8')); data.projects.box.days[back(500)] = row(5); fs.writeFileSync(x.daily.file, JSON.stringify(data));
    run(x, [0]); x.daily.set({ comeBack: true }); run(x, [0.1]); assert.ok(has(x, back(500)), String(n)); assert.equal(x.daily.copyDays(), null);
  }
});

test('days of use since the last save don’t vouch for a clock that jumped', () => {
  const x = setup({ historyDays: 30 }); run(x, [0]); x.daily.save(x.on(...[1, 2, 3, 400].map(n => NOW + n * DAY)), NOW + 400 * DAY); assert.ok(has(x, back(28)));
});

test('a set time also goes on once the clock is put right', () => {
  const x = setup({ historyDays: 30, collectAt: '09:00' }); run(x, [365]); assert.equal(x.daily.due(NOW + 1000), true);
});

test('old days still go after a real break, with or without use, two weeks later', () => {
  for (const use of [true, false]) {
    const x = setup({ historyDays: 30 }); run(x, [0]); run(x, every(1, 13).map(n => n + 20), use); assert.ok(has(x, back(9)));
    run(x, [34, 35], use); assert.ok(!has(x, back(1)) && !has(x, day(NOW))); assert.equal(x.daily.ageFrom(NOW + 35 * DAY), NOW + 35 * DAY);
  }
});

test('for someone who uses it now and then, old days and originals go a little later', () => {
  for (const gap of [8, 10, 14, 30]) {
    const x = setup({ historyDays: 90 }); run(x, [0, ...every(gap, 400)]); const last = Math.floor(400 / gap) * gap;
    assert.ok(!has(x, day(NOW))); const from = x.daily.ageFrom(NOW + last * DAY); assert.ok(from >= NOW + (last - 91) * DAY, `${gap}: ${(NOW + last * DAY - from) / DAY}`);
  }
});

test('use in weeks with breaks of just over a week between them doesn’t keep old days for good', () => {
  for (const [on, off] of [[5, 9], [7, 7], [6, 8], [10, 10], [4, 9]]) {
    const x = setup({ historyDays: 30 }), days = [0, ...every(1, 120)].filter(n => n % (on + off) < on); run(x, days); const last = days[days.length - 1];
    assert.ok(x.daily.ageFrom(NOW + last * DAY) >= NOW + (last - 35) * DAY, `${on}/${off}`); assert.ok(!has(x, day(NOW + DAY)));
  }
});

test('saved originals wait for the same clock check, also with saving off or a damaged history', async () => {
  for (const [settings, spoil] of [[{}, 0], [{ historyDays: 0 }, 0], [{}, 1]]) {
    const x = setup(settings), dir = path.join(x.home, 'history'), hist = new History(dir), file = path.join(x.home, 'CLAUDE.md'), real = Date.now, base = real();
    fs.writeFileSync(file, 'before'); const id = hist.apply([{ path: file, before: 'before', after: 'after' }], { titles: ['t'] }).id;
    const at = async n => { Date.now = () => base + n * DAY; try { await main(['record'], { dir: path.join(x.home, 'claude'), historyDir: dir, print() {} }); } finally { Date.now = real; } };
    if (spoil) fs.writeFileSync(x.daily.file, '{oops'); else await at(0);
    for (const n of [365, 366, 370]) await at(n);
    assert.equal(hist.old().count, 1); await at(1); assert.equal(hist.old().count, 1);
    if (!settings.historyDays && !spoil) { for (const n of [20, 40, 60, 80, 100, 120, 140, 160]) await at(n); assert.equal(hist.old().count, 0); } else { hist.undo(id); assert.equal(fs.readFileSync(file, 'utf8'), 'before'); }
  }
});

test('in everyday use, a day goes as soon as it is too old', () => {
  const x = setup({ historyDays: 10 }); x.daily.save(x.on(NOW), NOW); assert.equal(x.count(), 10);
});
