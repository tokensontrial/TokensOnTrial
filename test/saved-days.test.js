'use strict';
// A day is saved, the logs change, and the day is worked out again. Every token
// counts once, also when its day changes or its log is gone.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const { world, say, rep, counted, sum } = require('./kit'), { FIELDS, day, dayBefore } = require('../src/core/daily');
const HOUR = 36e5, DAY = 24 * HOUR, midnight = new Date(new Date().setHours(0, 0, 0, 0)).getTime() - 3 * DAY;
const inZone = async (zone, run) => { const was = process.env.TZ; process.env.TZ = zone; try { return await run(); } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; } };
const file = w => JSON.parse(fs.readFileSync(w.daily.file, 'utf8'));
// The file as 0.9.48 and older wrote it: one row of numbers for each day.
const older = (w, change = j => j) => { const j = file(w); for (const p of Object.values(j.projects)) { delete p.logs; delete p.rest; delete p.old; } j.version = 1; fs.writeFileSync(w.daily.file, JSON.stringify(change(j) || j)); };

test('a reply that goes on over midnight counts once, on the day it ended', async () => {
  const w = world(), r = w.proj('a'), a = [say(r, midnight - 5000), rep(r, midnight - 1000, 'A', 1000, 10, { stop: null })];
  w.log('s', a); await w.save(midnight - 500); w.log('s', [...a, rep(r, midnight + 1000, 'A', 1000, 100)]); assert.equal(await w.all(), 1100);
  await w.save(midnight + 2000); assert.equal(await w.all(), 1100); assert.equal(w.daily.days(w.core.projects[0])[day(midnight)].output, 100);
});

test('use that Claude Code counted first and logged the next day counts once', async () => {
  const w = world(), r = w.proj('a'), a = [say(r, midnight - 9000), rep(r, midnight - 8000, 'A', 1000, 100), counted('s', midnight - 7000, 3200)];
  w.log('s', a); await w.save(midnight - 6000); assert.equal(await w.all(), 3200);
  w.log('s', [...a, rep(r, midnight + HOUR, 'B', 2000, 100), counted('s', midnight + HOUR + 10, 3200)]); assert.equal(await w.all(), 3200);
});

test('a computer that moves to another time zone counts nothing twice', async () => {
  const w = world(), r = w.proj('a'), rows = [], from = Date.UTC(2026, 11, 2);
  for (let d = 0; d < 10; d++) for (let h = 3; h < 7; h++) { const t = from + d * DAY + h * HOUR; rows.push(say(r, t, 'm' + t), rep(r, t + 1000, 'x' + t, d % 2 ? 1000 : 25000, 0)); }
  await inZone('America/Los_Angeles', async () => { w.log('s', rows); await w.save(from + 12 * DAY); assert.equal(await w.all(), 520000); });
  for (const z of ['America/New_York', 'Europe/London', 'Asia/Tokyo']) await inZone(z, async () => { assert.equal(await w.all(), 520000, z); await w.save(from + 12 * DAY); assert.equal(await w.all(), 520000, z); });
});

test('a log that was deleted keeps its use, next to a new session on the same day', async () => {
  const w = world(), r = w.proj('a'), f = w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 900, 100)]); await w.save(midnight + HOUR);
  fs.unlinkSync(f); w.log('t', [say(r, midnight + 2 * HOUR), rep(r, midnight + 2 * HOUR + 1, 'B', 100, 100)]); assert.equal(await w.all(), 1200);
  await w.save(midnight + 3 * HOUR); assert.equal(await w.all(), 1200); const d = w.daily.days(w.core.projects[0])[day(midnight)]; assert.deepEqual([d.sessions, d.opens, d.openSteps], [2, 2, 2]);
});

test('a log that was cut short keeps the use that was saved', async () => {
  const w = world(), r = w.proj('a'), rows = [say(r, midnight), rep(r, midnight + 1, 'A', 900, 100), say(r, midnight + 2, 'two'), rep(r, midnight + 3, 'B', 900, 100)];
  w.log('s', rows); await w.save(midnight + HOUR); w.log('s', rows.slice(0, 2)); assert.equal(await w.all(), 2000);
});

test('a forked session doesn’t count the replies it copied again once the first log is gone', async () => {
  const w = world(), r = w.proj('a'), one = [say(r, midnight), rep(r, midnight + 1000, 'A', 900, 100)], f = w.log('s', one); await new Promise(go => setTimeout(go, 30));
  w.log('t', one); await w.save(midnight + 1500); w.log('t', [...one, say(r, midnight + 2000, 'on'), rep(r, midnight + 3000, 'B', 1000, 100)]); assert.equal(await w.all(), 2100);
  await w.save(midnight + HOUR); fs.unlinkSync(f); assert.equal(await w.all(), 2100); await w.save(midnight + 2 * HOUR); assert.equal(await w.all(), 2100);
});

test('the history of an older version keeps the days whose logs are gone', async () => {
  const w = world(), r = w.proj('a'), f = w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 900, 100)]); w.log('t', [say(r, midnight + HOUR), rep(r, midnight + HOUR + 1, 'B', 100, 100)]);
  await w.save(midnight + 2 * HOUR); older(w); fs.unlinkSync(f); assert.equal(await w.all(), 1200); await w.save(midnight + 3 * HOUR); assert.equal(await w.all(), 1200);
  // What was carried over and the log that is left still add up when that log goes on.
  w.log('t', [say(r, midnight + HOUR), rep(r, midnight + HOUR + 1, 'B', 100, 100), say(r, midnight + 2 * HOUR, 'x'), rep(r, midnight + 2 * HOUR + 1, 'C', 300, 0)]); assert.equal(await w.all(), 1500);
});

test('a day that an older version counted too high is worked out again while all its logs are there', async () => {
  const w = world(), r = w.proj('a'), a = [say(r, midnight - 5000), rep(r, midnight - 1000, 'A', 1000, 10, { stop: null })]; w.log('s', a); await w.save(midnight - 500); older(w);
  w.log('s', [...a, rep(r, midnight + 1000, 'A', 1000, 100)]); assert.equal(await w.all(), 1100); await w.save(midnight + 2000); assert.equal(await w.all(), 1100);
});

test('a day from an older version stays when it is too long ago to know that every log is there', async () => {
  const w = world(), r = w.proj('a'), at = midnight - 60 * DAY; w.log('s', [say(r, at), rep(r, at + 1, 'A', 900, 100)]); await w.save(midnight);
  older(w, j => { const p = Object.values(j.projects)[0], d = Object.keys(p.days)[0]; p.days[d][FIELDS.indexOf('output')] += 500; }); assert.equal(await w.all(), 1500); await w.save(midnight + 1); assert.equal(await w.all(), 1500);
});

test('an older version can still read the file', async () => {
  const w = world(), r = w.proj('a'); w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 900, 100)]); await w.save(midnight + HOUR); const j = file(w), [p] = Object.values(j.projects);
  assert.equal(j.version, 1); assert.equal(p.days[day(midnight)][FIELDS.indexOf('output')], 100); assert.ok(!JSON.stringify(p.logs).includes('"s"'), 'no session names');
});

test('logs that are long gone become one row, and count once if they come back', async () => {
  const w = world(), r = w.proj('a'), rows = [say(r, midnight), rep(r, midnight + 1, 'A', 900, 100)], f = w.log('s', rows); w.log('t', [say(r, midnight), rep(r, midnight + 2, 'B', 50, 0)]);
  await w.save(midnight + HOUR); fs.unlinkSync(f); await w.save(midnight + 120 * DAY); assert.equal(Object.keys(Object.values(file(w).projects)[0].logs).length, 2); assert.equal(await w.all(), 1050);
  await w.save(midnight + 121 * DAY); w.log('s', rows); assert.equal(await w.all(), 1050);
});

test('the list price of many small days adds up without rounding each day', async () => {
  const w = world(), r = w.proj('a'), rows = []; for (let i = 299; i >= 0; i--) rows.push(say(r, midnight - i * DAY, 'd' + i), rep(r, midnight - i * DAY + 1, 'x' + i, 1016, 0, { model: 'claude-sonnet-4-5' }));
  w.log('s', rows); await w.save(midnight + HOUR); await w.load(); const cost = Object.values(w.daily.days(w.core.projects[0])).reduce((n, d) => n + d.cost, 0); assert.ok(Math.abs(cost - 300 * 1016 * 3 / 1e6) < 1e-6, String(cost));
});

// From here on: what the testers of 0.9.49 found before it was published.
const path = require('path'), nap = () => new Promise(go => setTimeout(go, 30)), side = r => ({ ...r, isSidechain: true });
// The same file made again, as a copy from a backup is, so it looks newer than the other one.
const again = async f => { const text = fs.readFileSync(f); fs.unlinkSync(f); await nap(); fs.writeFileSync(f, text); };
test('logs that come back from a backup in another order count what two forked sessions share once', async () => {
  for (const tail of [0, 50]) {
    const w = world(), r = w.proj('a'), one = [say(r, midnight), rep(r, midnight + 1, 'A', 1000, 0), rep(r, midnight + 2, 'B', 1000, 0)], f = w.log('s', tail ? [...one, rep(r, midnight + 30, 'T', tail, 0)] : one), right = 2300 + tail; await nap();
    const g = w.log('t', [...one, rep(r, midnight + 20, 'C', 300, 0)]); await w.save(midnight + HOUR); assert.equal(await w.all(), right);
    await again(f); assert.equal(await w.all(), right); await w.save(midnight + 2 * HOUR); assert.equal(await w.all(), right);
    await again(g); assert.equal(await w.all(), right); await w.save(midnight + 3 * HOUR); fs.unlinkSync(f); assert.equal(await w.all(), right); await w.save(midnight + 4 * HOUR); assert.equal(await w.all(), right);
  }
});
test('a fork made just before its first log went counts only its own part', async () => {
  const w = world(), r = w.proj('a'), one = [say(r, midnight), rep(r, midnight + 1, 'A', 9000, 0)], f = w.log('s', one); await w.save(midnight + HOUR); await nap();
  w.log('t', [...one, rep(r, midnight + 2 * HOUR, 'B', 300, 0)]); fs.unlinkSync(f); assert.equal(await w.all(), 9300); await w.save(midnight + 3 * HOUR); assert.equal(await w.all(), 9300); await w.save(midnight + 4 * HOUR); assert.equal(await w.all(), 9300);
});
test('a log folder with another name, or a project folder too, counts once', async () => {
  const w = world(), r = w.proj('a'), rows = [say(r, midnight), rep(r, midnight + 1, 'A', 1000, 0)], f = w.log('s', rows, 'old'); w.log('agent-1', [side(say(r, midnight + 2)), side(rep(r, midnight + 3, 'H', 50, 0))], 'old/s/subagents'); await w.save(midnight + HOUR);
  fs.renameSync(path.dirname(f), path.join(w.claude, 'projects', 'new')); assert.equal(await w.all(), 1050); await w.save(midnight + 2 * HOUR); assert.equal(await w.all(), 1050);
  const q = w.proj('b'); fs.renameSync(path.join(w.claude, 'projects', 'new'), path.join(w.claude, 'projects', 'newer')); w.log('s', [say(q, midnight), rep(q, midnight + 1, 'A', 1000, 0), rep(q, midnight + 9, 'B', 100, 0)], 'newer');
  const whole = async () => { await w.load(); return [...w.core.projects.map(p => w.daily.days(p)), ...w.daily.gone(w.core.projects).map(p => p.days)].reduce((n, d) => n + sum(d), 0); };
  assert.equal(await whole(), 1150); await w.save(midnight + 3 * HOUR); assert.equal(await whole(), 1150);
});
test('a log that starts to count in another project leaves the first at once', async () => {
  const w = world(), r = w.proj('a'), t = w.proj('t'), f = w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 100, 0)]); w.log('z', [say(r, midnight), rep(r, midnight + 1, 'Z', 10, 0)]); w.log('agent-1', [side(say(t, midnight + 2)), side(rep(t, midnight + 3, 'H', 5000, 0))], 'p/s/subagents');
  const whole = async () => { await w.load(); return w.core.projects.reduce((n, p) => n + sum(w.daily.days(p)), 0); };
  await w.save(midnight + HOUR); assert.equal(await whole(), 5110); fs.unlinkSync(f); assert.equal(await whole(), 5110); await w.save(midnight + 2 * HOUR); assert.equal(await whole(), 5110);
});
test('a change to this version keeps the days of a deleted log that began long before', async () => {
  const now = Date.now(), w = world(), r = w.proj('a'), f = w.log('s', [say(r, now - 35 * DAY), rep(r, now - 35 * DAY + 1, 'A', 1000, 0), rep(r, now - 20 * DAY, 'B', 9000, 0)]); w.log('t', [say(r, now - DAY), rep(r, now - DAY + 1, 'C', 500, 0)]);
  await w.save(now - HOUR); older(w); fs.unlinkSync(f); assert.equal(await w.all(), 10500); await w.save(now); assert.equal(await w.all(), 10500);
});
test('a file that an older version saved after this one doesn’t count a worktree’s helper twice', async () => {
  const w = world(), r = w.proj('a'), t = w.proj('t'); w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 100, 0)]); w.log('agent-1', [side(say(t, midnight + 2)), side(rep(t, midnight + 3, 'H', 5000, 0))], 'p/s/subagents');
  await w.save(midnight + HOUR); older(w); assert.equal(await w.all(), 5100); await w.save(midnight + 2 * HOUR); assert.equal(await w.all(), 5100);
});
test('a fork of a fork keeps every part when one log is gone and the others change order', async () => {
  for (const gone of [0, 1]) {
    const w = world(), r = w.proj('a'), a = [say(r, midnight), rep(r, midnight + 1, 'A', 2000, 0)], b = [...a, rep(r, midnight + 10, 'B', 400000, 0)], f = [['s', a], ['t', b], ['u', [...b, rep(r, midnight + 20, 'C', 30000, 0)]]], files = []; for (const [n, l] of f) { files.push(w.log(n, l)); await nap(); }
    await w.save(midnight + HOUR); fs.unlinkSync(files[gone]); await again(files[1 - gone]); assert.equal(await w.all(), 432000, String(gone)); for (const h of [2, 3]) { await w.save(midnight + h * HOUR); assert.equal(await w.all(), 432000, `${gone} ${h}`); }
    await again(files[2]); assert.equal(await w.all(), 432000); await w.save(midnight + 4 * HOUR); assert.equal(await w.all(), 432000);
  }
});
test('another session with the name of one that is gone doesn’t take its place', async () => {
  const w = world(), r = w.proj('a'), f = w.log('s', [say(r, midnight), rep(r, midnight + 1, 'A', 50000, 0)], 'one'); await w.save(midnight + HOUR); fs.unlinkSync(f);
  w.log('s', [say(r, midnight + 2 * HOUR), rep(r, midnight + 2 * HOUR + 1, 'B', 300, 0)], 'two'); assert.equal(await w.all(), 50300); await w.save(midnight + 3 * HOUR); assert.equal(await w.all(), 50300);
});
test('a fork of the fork that is left doesn’t bring back the use of a log that is gone', async () => {
  const w = world(), r = w.proj('a'), a = [say(r, midnight), rep(r, midnight + 1, 'A', 100000, 0)], b = [...a, rep(r, midnight + 10, 'B', 1, 0)], f = w.log('s', a); await nap();
  const g = w.log('t', b); await w.save(midnight + HOUR); fs.unlinkSync(f); await nap(); w.log('u', [...b, rep(r, midnight + 20, 'C', 10, 0)]); await w.save(midnight + 2 * HOUR); assert.equal(await w.all(), 100011);
  await again(g); assert.equal(await w.all(), 100011); await w.save(midnight + 3 * HOUR); assert.equal(await w.all(), 100011); fs.unlinkSync(g); assert.equal(await w.all(), 100011); await w.save(midnight + 4 * HOUR); assert.equal(await w.all(), 100011);
});
