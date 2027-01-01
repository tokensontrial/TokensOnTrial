'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const live = require('../src/core/live'), schedule = require('../src/core/schedule'), page = require('../src/core/page'), online = require('../src/core/online'), { Daily } = require('../src/core/daily'), { Core } = require('../src/core/index'), { main } = require('../src/core/cli');
const MIN = 6e4, at = (d, h, m = 0) => new Date(2026, 5, d, h, m).getTime();
function build() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-live-')), home = path.join(base, 'tot'), dir = path.join(base, '.claude'), calls = []; fs.mkdirSync(dir, { recursive: true });
  const daily = new Daily(home), core = new Core({ dir, historyDir: path.join(home, 'history') });
  return { base, home, dir, daily, core, calls, machine: { user: base }, exec: (...c) => { calls.push(c.flat().join(' ')); return { status: 0 }; } };
}
const DAY = { from: '08:00', to: '20:00' }, NIGHT = { from: '20:00', to: '02:00' };

test('live: on unless it was turned off, and a setting edited by hand to nonsense is ignored', () => {
  const { daily } = build(); assert.deepEqual(live.status(daily), { on: true, wait: 30, hours: null });
  live.set(daily, { on: false, wait: 240 }); assert.deepEqual(live.status(daily), { on: false, wait: 240, hours: null }); assert.equal(daily.settings().historyDays, 365);
  for (const l of ['x', [], { wait: -1, hours: { from: '9pm', to: 'x' } }, { hours: { from: '08:00', to: '08:00' } }]) { daily.set({ live: l }); assert.deepEqual(live.status(daily), { on: true, wait: 30, hours: null }); }
});
test('live: stays on for days until Stop. Not live: ends after the chosen wait', () => {
  const { daily } = build(), t = at(1, 9), over = live.watch(daily);
  assert.equal(over(t, t + 9 * 24 * 60 * MIN), false);
  for (const wait of [30, 60, 240, 480, 7]) { live.set(daily, { on: false, wait }); assert.equal(over(t, t + wait * MIN), false, wait); assert.equal(over(t, t + wait * MIN + 1), true, wait); }
  live.set(daily, { on: true }); assert.equal(over(t, t + 9e9), false, 'a change counts at once');
});
test('hours: known on both sides of midnight', () => {
  for (const [h, m, want] of [[7, 59, false], [8, 0, true], [19, 59, true], [20, 0, false]]) assert.equal(live.inHours(DAY, at(1, h, m)), want, `${h}:${m}`);
  for (const [h, want] of [[19, false], [20, true], [23, true], [1, true], [2, false]]) assert.equal(live.inHours(NIGHT, at(1, h)), want, h);
  assert.equal(live.endOf(NIGHT, at(1, 21)), at(2, 2)); assert.equal(live.endOf(DAY, at(1, 20)), at(2, 20));
});
test('hours: the program ends on time, also when someone is using it, and only then', () => {
  const { daily } = build(); live.set(daily, { hours: DAY }); let over = live.watch(daily);
  assert.equal(over(0, at(1, 9)), false); assert.equal(over(at(1, 19, 59), at(1, 19, 59)), false); assert.equal(over(at(1, 20), at(1, 20)), true);
  over = live.watch(daily); assert.equal(over(0, at(1, 21)), false, 'opened in the evening'); assert.equal(over(0, at(2, 12)), false); assert.equal(over(0, at(2, 20)), true);
  over = live.watch(daily); over(0, at(1, 9)); assert.equal(over(0, at(2, 9)), false, 'slept past the end and woke up in the next hours'); assert.equal(over(0, at(2, 20)), true);
  over = live.watch(daily); over(0, at(1, 9)); live.set(daily, { hours: { from: '08:00', to: '10:00' } }); assert.equal(over(0, at(1, 9, 30)), false); assert.equal(over(0, at(1, 10)), true, 'a new end counts at once');
});
test('hours: shown first, then one job, and both jobs share the copy without losing it', () => {
  const x = build(), dir = path.join(x.home, 'collector'), shown = live.setHours(x, DAY); assert.ok(shown.creates); assert.equal(x.calls.length, 0); assert.equal(live.status(x.daily).hours, null);
  assert.throws(() => live.setHours(x, { from: '08:00', to: '08:00' }, true), /different/); assert.throws(() => live.setHours(x, { from: '8am', to: '20:00' }, true), /24-hour/);
  assert.deepEqual(live.setHours(x, DAY, true).hours, DAY); assert.ok(x.calls.length); fs.rmSync(path.join(dir, 'tot.js')); live.setHours(x, { from: '08:00', to: '21:00' }, true); assert.ok(fs.existsSync(path.join(dir, 'tot.js')), 'saving again repairs it');
  schedule.turnOn('21:00', { home: x.home, ...x.machine }, x.exec); schedule.turnOff({ home: x.home, ...x.machine, keep: true }, x.exec); assert.ok(fs.existsSync(path.join(dir, 'tot.js')));
  x.daily.set({ collectAt: '21:00' }); live.setHours(x, null); assert.ok(fs.existsSync(dir), 'the daily summary still needs it'); assert.equal(live.status(x.daily).hours, null);
  x.daily.set({ collectAt: undefined }); live.setHours(x, DAY, true); live.setHours(x, null); assert.ok(!fs.existsSync(dir));
});
test('hours: a home folder with a letter like é in its name gets its copy too', () => {
  const x = build(), home = path.join(x.base, 'Zoë’s tot'); live.setHours({ ...x, home, daily: new Daily(home) }, DAY, true); assert.ok(fs.existsSync(path.join(home, 'collector', 'core', 'cli.js'))); assert.ok(fs.existsSync(path.join(home, 'collector', 'core', 'look', 'manrope.woff2')));
});
test('hours: a refused job changes nothing', () => {
  const x = build(); assert.throws(() => live.setHours({ ...x, exec: () => ({ status: 1, stderr: 'Access is denied.' }) }, DAY, true), /Access is denied/); assert.equal(live.status(x.daily).hours, null);
});
test('hours: a refused change keeps the old hours, or says that they are gone', () => {
  const x = build(), dir = path.join(x.home, 'collector'); live.setHours(x, DAY, true); let left = 1; const once = (...c) => { x.calls.push(c.flat().join(' ')); return { status: left-- > 0 ? 1 : 0, stderr: 'No.' }; };
  // On a Mac the first command may fail, so there it's the second one that counts.
  if (process.platform === 'darwin') left = 2;
  assert.throws(() => live.setHours({ ...x, exec: once }, { from: '09:00', to: '20:00' }, true), /still set/); assert.deepEqual(live.status(x.daily).hours, DAY); assert.ok(fs.existsSync(path.join(dir, 'tot.js')));
  assert.throws(() => live.setHours({ ...x, exec: () => ({ status: 1, stderr: 'No.' }) }, { from: '09:00', to: '20:00' }, true), /off now too/); assert.equal(live.status(x.daily).hours, null); assert.equal(live.set(x.daily, {}).on, true);
});
test('start: two at once give one program', async () => {
  const x = build(), o = { home: x.home, dir: x.dir, open: false }, [a, b] = await Promise.all([page.start(o), page.start(o)]); assert.equal(a.link, b.link); assert.equal(fs.existsSync(path.join(x.home, 'page.lock')), false);
  const u = new URL(a.link); await page.stop(x.home); await new Promise(r => setTimeout(r, 300)); await assert.rejects(fetch(u.origin + '/'));
});
test('start: a lock left by a crash doesn’t hold up the next start, and a program that was replaced ends', async () => {
  const x = build(), dead = require('child_process').spawnSync(process.execPath, ['-e', '']).pid; fs.mkdirSync(x.home, { recursive: true }); fs.writeFileSync(path.join(x.home, 'page.lock'), String(dead)); const t = Date.now();
  try { await page.start({ home: x.home, dir: x.dir, open: false }); assert.ok(Date.now() - t < 7000); } finally { await page.stop(x.home); }
  const server = await page.serve({ core: x.core, daily: x.daily, idle: 200 }), gone = new Promise(ok => server.on('close', ok)), f = path.join(x.home, 'page.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), pid: 1 }));
  await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error('still there')), 3000).unref())]);
});
test('hours: the job of each system starts the page’s program and leaves it running', () => {
  const job = platform => schedule.job('08:00', { kind: 'page', home: '/h', platform, node: '/n', user: '/u', uid: 1, account: 'PC\\me' }), text = j => j.files.map(f => f.text).join('\n');
  const win = job('win32'), mac = job('darwin'), linux = job('linux');
  assert.match(text(win), /tot\.js&#34; page scheduled/); assert.match(text(win), /T08:00:00/); assert.match(win.files[0].file, /page-task\.xml$/);
  assert.match(text(mac), /<string>page<\/string><string>scheduled<\/string>/); assert.match(text(mac), /RunAtLoad/); assert.match(text(linux), /KillMode=process/); assert.match(text(linux), /page scheduled\n/);
  const daily = schedule.job('08:00', { home: '/h', platform: 'linux', node: '/n', user: '/u' }); assert.ok(!/KillMode/.test(text(daily))); assert.notEqual(daily.files[0].file, linux.files[0].file);
});
test('hours: the job starts it only inside the hours, only while live, and only once', async () => {
  const x = build(), started = [], fake = up => ({ awake: async () => up, keep: async () => {}, start: async o => { started.push(o); } }), go = (now, up = false) => live.byClock(x, fake(up), now); live.set(x.daily, { hours: DAY });
  assert.equal(await go(at(1, 21)), false); assert.equal(await go(at(1, 9), true), false); live.set(x.daily, { on: false }); assert.equal(await go(at(1, 9)), false); assert.equal(started.length, 0);
  live.set(x.daily, { on: true }); assert.equal(await go(at(1, 9)), true); assert.equal(started[0].open, false);
});
test('hours: the real command starts a real program from its own copy, and Stop ends it', async () => {
  const x = build(), h = new Date().getHours(), two = n => String((n + 24) % 24).padStart(2, '0') + ':00'; live.setHours(x, { from: two(h - 1), to: two(h + 2) }, true);
  const r = require('child_process').spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(x.home, 'collector', 'core', 'cli.js'))}).main(['page','scheduled'],${JSON.stringify({ dir: x.dir, historyDir: path.join(x.home, 'history') })})`], { encoding: 'utf8', timeout: 20e3 });
  try { assert.equal(r.stdout + r.stderr, ''); assert.equal(await page.running(x.home), true); } finally { await page.stop(x.home); }
  await new Promise(r => setTimeout(r, 300)); assert.equal(await page.running(x.home), false);
});
test('the page: settings are checked, kept, and an open page outlives its folder', async () => {
  const x = build(), key = 'k'.repeat(24), server = page.create({ core: x.core, daily: x.daily, key, exec: x.exec, machine: x.machine }), port = await page.listen(server, 0);
  const ask = async (p, body) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
  try {
    assert.deepEqual((await ask('/data'))[1].live, { on: true, wait: 30, hours: null });
    for (const v of [{ on: 'no' }, { wait: 0 }, { wait: 1.5 }, { wait: 10081 }, { wait: null }]) assert.equal((await ask('/live', v))[0], 400, JSON.stringify(v));
    for (const v of [{}, { hours: {} }, { hours: { from: 8, to: 9 } }]) assert.equal((await ask('/hours', v))[0], 400, JSON.stringify(v));
    await ask('/live', { on: false }); assert.deepEqual((await ask('/live', { wait: 60 }))[1], { on: false, wait: 60, hours: null });
    assert.ok((await ask('/hours', { hours: DAY }))[1].creates); assert.equal(x.calls.length, 0); assert.deepEqual((await ask('/hours', { hours: DAY, sure: true }))[1].hours, DAY); assert.equal((await ask('/hours', { hours: null }))[1].hours, null);
    assert.equal((await ask('/data?now=1'))[0], 200);
  } finally { server.close(); server.closeAllConnections(); }
});
test('online: a chat that says it began shows as coming, until its numbers are in or two hours pass', () => {
  const { home } = build(), now = Date.now(), items = [{ id: 'chat-1', kind: 'chat', name: 'Chat', tokens: 5 }];
  assert.deepEqual(online.add(home, { project: 'Shop', working: 'call' }, now).working, { kind: 'call', at: now }); assert.equal(online.show(home, now)[0].at, 0); assert.equal(online.show(home, now + 3 * 36e5).length, 0);
  assert.equal(online.add(home, { project: 'Shop', lookedUp: new Date(now).toISOString(), items }, now).working, undefined);
  const p = online.add(home, { project: 'Shop', working: 'chat' }, now + 12e4); assert.equal(p.total, 5); assert.equal(p.working.kind, 'chat'); assert.equal(online.show(home, now + 3 * 36e5)[0].total, 5);
  assert.equal(online.add(home, { project: 'Shop', lookedUp: new Date(now + 1).toISOString(), items }, now + 13e4).working.kind, 'chat', 'looked up before it began');
  assert.throws(() => online.add(home, { project: 'Shop', working: 'nap' }), /chat, call or task/); assert.throws(() => online.add(home, { working: 'chat' }), /name/);
});
const pageOf = async (x, o = {}) => {
  const key = 'k'.repeat(24), server = page.create({ core: x.core, daily: x.daily, key, exec: x.exec, machine: x.machine, ...o }), port = await page.listen(server, 0);
  return { server, ask: async (p, body) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; }, close: () => { server.close(); server.closeAllConnections(); } };
};
test('Stop on the page: reads and changes nothing until Start, and Start can come from the page', async () => {
  const x = build(), started = []; let loads = 0; const load = x.core.load.bind(x.core); x.core.load = () => { loads++; return load(); };
  const p = await pageOf(x, { onStart: was => was && started.push(1) });
  try {
    assert.equal((await p.ask('/data?now=1'))[0], 200); const [code, r] = await p.ask('/pause', {}); assert.equal(code, 200); assert.ok(r.stopped.at); const n = loads;
    assert.deepEqual((await p.ask('/pause', {}))[1].stopped, r.stopped, 'a second press changes nothing');
    for (const [w, b] of [['/data'], ['/data?now=1'], ['/live', { on: false }], ['/keep', { days: 5 }], ['/check', { claude: true }]]) { const [c, j] = await p.ask(w, b); assert.equal(c, 423, w); assert.equal(j.paused.at, r.stopped.at); }
    assert.equal(loads, n); assert.equal(live.status(x.daily).on, true); assert.equal((await p.ask('/ping'))[1].paused.at, r.stopped.at);
    assert.equal((await p.ask('/start', {}))[0], 200); assert.equal((await p.ask('/start', {}))[0], 200); assert.equal(started.length, 1); assert.equal((await p.ask('/ping'))[1].paused, undefined);
    assert.equal((await p.ask('/data'))[0], 200); assert.ok(loads > n, 'the logs are read again at once');
  } finally { p.close(); }
});
test('Stop while one read is going on and another waits for it: the second never starts', async () => {
  const x = build(), load = x.core.load.bind(x.core), go = []; x.core.load = async () => { await new Promise(r => go.push(r)); return load(); }; const p = await pageOf(x);
  try { const d = p.ask('/data'); while (!go.length) await new Promise(r => setTimeout(r, 5)); const n = p.ask('/data?now=1'); await new Promise(r => setTimeout(r, 50)); await p.ask('/pause', {}); go[0](); assert.equal((await d)[0], 423); const second = await Promise.race([n, new Promise(r => setTimeout(r, 1000, 'still reading'))]); assert.equal(second[0], 423); assert.equal(go.length, 1); } finally { p.close(); }
});
test('Stop while the logs are being read: that read is not shown', async () => {
  const x = build(), load = x.core.load.bind(x.core); let go; x.core.load = async () => { await new Promise(r => { go = r; }); return load(); }; const p = await pageOf(x);
  try { const d = p.ask('/data'); while (!go) await new Promise(r => setTimeout(r, 5)); await p.ask('/pause', {}); go(); assert.equal((await d)[0], 423); await new Promise(r => setTimeout(r, 20)); assert.deepEqual(x.core.projects, []); } finally { p.close(); }
});
test('turning itself off: pauses while the page is open somewhere, ends when it isn’t, and Start gives it a fresh wait', async () => {
  const x = build(), server = await page.serve({ core: x.core, daily: x.daily, idle: 200 }); live.set(x.daily, { on: false }); let gone = false; server.on('close', () => { gone = true; });
  const s = JSON.parse(fs.readFileSync(path.join(x.home, 'page.json'), 'utf8')), ask = (w, method = 'GET') => fetch(`http://127.0.0.1:${s.port}${w}`, { method, headers: { 'X-Page-Key': s.key, 'X-Page-Open': '1' } }).then(r => r.json()), wait = n => new Promise(r => setTimeout(r, n));
  try {
    await ask('/ping'); await wait(700); assert.equal((await ask('/ping')).paused.why, 'time'); assert.equal(await page.running(x.home), true); assert.equal(await page.awake(x.home), false); assert.equal(gone, false);
    await ask('/start', 'POST'); assert.equal(await page.awake(x.home), true); await wait(700); assert.equal(await page.awake(x.home), false);
  } finally { await page.stop(x.home); }
  await wait(200); assert.equal(gone, true);
  const y = build(); live.set(y.daily, { on: false }); const alone = await page.serve({ core: y.core, daily: y.daily, idle: 200 }); const t = JSON.parse(fs.readFileSync(path.join(y.home, 'page.json'), 'utf8')); await fetch(`http://127.0.0.1:${t.port}/ping`, { headers: { 'X-Page-Key': t.key } }); await new Promise(ok => alone.on('close', ok)); // a command that asks isn’t an open page
});
test('a stopped program: the command, the shortcut and the set hours start it again, and a full stop ends it', async () => {
  const x = build(), o = { home: x.home, dir: x.dir, open: false }, a = await page.start(o), s = JSON.parse(fs.readFileSync(path.join(x.home, 'page.json'), 'utf8')), pause = () => fetch(`http://127.0.0.1:${s.port}/pause`, { method: 'POST', headers: { 'X-Page-Key': s.key } });
  try {
    await pause(); assert.equal(await page.awake(x.home), false); const b = await page.start(o); assert.equal(b.link, a.link); assert.equal(await page.awake(x.home), true);
    await pause(); const h = new Date().getHours(), two = n => String((n + 24) % 24).padStart(2, '0') + ':00'; live.set(x.daily, { hours: { from: two(h - 1), to: two(h + 2) } });
    assert.equal(await live.byClock(x), true); assert.equal(await page.awake(x.home), true); assert.equal(JSON.parse(fs.readFileSync(path.join(x.home, 'page.json'), 'utf8')).pid, s.pid, 'the same program');
  } finally { await page.stop(x.home); }
  await new Promise(r => setTimeout(r, 300)); assert.equal(await page.running(x.home), false);
});
test('closing the last page pauses a live program, but a reload, another tab, a sleeping tab or no page at all does not', async () => {
  const x = build(), server = await page.serve({ core: x.core, daily: x.daily, grace: 150 }), s = JSON.parse(fs.readFileSync(path.join(x.home, 'page.json'), 'utf8')), wait = n => new Promise(r => setTimeout(r, n));
  const tab = (id, w, method = 'GET') => fetch(`http://127.0.0.1:${s.port}${w}`, { method, headers: { 'X-Page-Key': s.key, ...(id && { 'X-Page-Open': id }) } }).then(r => r.json()), why = async () => ((await tab('', '/ping')).paused || {}).why;
  try {
    await tab('gone', '/closed', 'POST'); await wait(250); assert.equal(await why(), undefined, 'no page was open');
    await tab('a', '/ping'); await tab('a', '/closed', 'POST'); await wait(50); await tab('b', '/ping'); await wait(250); assert.equal(await why(), undefined, 'a reload');
    await tab('c', '/ping'); await tab('b', '/closed', 'POST'); await wait(250); assert.equal(await why(), undefined, 'another tab is open');
    await tab('c', '/asleep', 'POST'); await wait(250); assert.equal(await why(), undefined, 'asleep is not closed');
    await tab('c', '/closed', 'POST'); await tab('c', '/ping'); await wait(250); assert.equal(await why(), 'closed', 'also when its last request came in late');
    await tab('', '/start', 'POST'); await tab('e', '/ping'); await tab('e', '/closed', 'POST'); await tab('', '/start', 'POST'); await wait(250); assert.equal(await why(), undefined, 'started again right after it was closed');
    await tab('f', '/ping'); await tab('f', '/closed', 'POST'); await wait(250); assert.equal(await why(), 'closed');
    await tab('', '/start', 'POST'); await wait(250); assert.equal(await why(), undefined, 'started without a page, it waits for one');
    await tab('g', '/ping'); await tab('', '/start', 'POST'); await tab('g', '/closed', 'POST'); await wait(250); assert.equal(await why(), 'closed', 'a start while a page was open'); await tab('', '/start', 'POST');
    live.set(x.daily, { on: false }); await tab('d', '/ping'); await tab('d', '/closed', 'POST'); await wait(250); assert.equal(await why(), undefined, 'with Live off, the wait decides');
  } finally { await page.stop(x.home); assert.equal(server.listening, false); }
});
