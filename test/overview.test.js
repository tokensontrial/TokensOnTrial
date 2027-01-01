'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily, day, dayBefore } = require('../src/core/daily'), { overview } = require('../src/core/overview'), { Tools } = require('../src/core/tools'), page = require('../src/core/page'), { stepCost } = require('../src/core/prices');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, read = f => fs.readFileSync(f, 'utf8');
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.02, `${m || ''} ${a} is not ${b}`), all = r => r.flatMap(x => x.by).reduce((a, b) => a + b, 0);

async function setup(more = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-time-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  const t0 = Date.now() - 36e5, log = (name, make, start = t0) => {
    let t = start, n = 0; const rows = [], add = o => rows.push({ cwd: root, timestamp: new Date(t).toISOString(), ...o });
    make({ wait: ms => { t += ms; }, add, say: x => add({ type: 'user', promptId: `${name}-${++n}`, message: { role: 'user', content: x } }),
      step: (read, write, out, content = [{ type: 'text', text: 'ok' }], stop = 'end_turn') => { t += 1000; add({ type: 'assistant', message: { id: `${name}-s${++n}`, model: 'claude-opus-5-6', stop_reason: stop, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: out }, content } }); },
      result: (id, content, extra) => add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] } }) });
    put(path.join(dir, 'projects', 'shop', name + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  };
  for (const [f, t] of Object.entries(more.files || {})) put(path.join(root, f), t);
  if (more.logs) more.logs(log, root, t0);
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  return { base, root, dir, home, core, daily, p: core.projects[0], tools: new Tools({ core, daily, ...more.tools }), time: r => overview({ core, daily }, core.projects[0], r) };
}
const use = (id, name, input = {}) => [{ type: 'tool_use', id, name, input }];
const busy = (log, root) => log('one', s => {
  s.say('look'); s.step(0, 20000, 100, use('a', 'Read', { file_path: path.join(root, 'big.md') }), 'tool_use'); s.result('a', 'x'.repeat(40000));
  s.step(20000, 10100, 100, use('b', 'mcp__chrome__shot'), 'tool_use'); s.result('b', [{ type: 'image', source: { data: 'z'.repeat(400000) } }]);
  s.step(30100, 1600, 50); s.say('more'); s.wait(2 * 36e5 / 100); s.step(0, 31800, 100);
  s.add({ type: 'system', subtype: 'compact_boundary' }); s.add({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'y'.repeat(4000) } }); s.say('go on'); s.step(20000, 1000, 10, []); s.say('hello?'); s.step(21000, 100, 10);
});

test('over time: the parts add up to the cost, and the split follows what was in the conversation', async () => {
  const x = await setup({ files: { 'CLAUDE.md': 'r'.repeat(4000) }, logs: busy }), d = x.time(), steps = x.p.sessions[0].steps, cost = steps.reduce((n, s) => n + stepCost(s, 20000).total, 0);
  near(d.logged, cost); near(d.now.cost, cost); near(all(d.before) + all(d.during), cost, 'types'); near(all(d.before), d.now.startupCost, 'startup'); assert.equal(d.line[d.line.length - 1][1], d.now.tokens, 'the chart adds up tokens'); near(d.sessions[0].cost, cost);
  const by = Object.fromEntries(d.during.map(r => [r.name, r.by[0]])); assert.ok(by['Code, files and commands'] > by['Browser and screenshots'], 'a picture counts as a picture, not as its raw size'); assert.ok(by['Browser and screenshots'] > 0); assert.ok(by['Summaries of shortened conversations'] > 0);
  assert.ok(all(d.before.filter(r => r.name.startsWith('CLAUDE.md'))) > 0);
  assert.deepEqual(d.files, [{ path: 'big.md', times: 1, tokens: 17391, most: 17391 }]);
});

test('over time: a total under half a cent still has a size to take shares of, and the chart ends at the total', async () => {
  const d = (await setup({ logs: log => log('tiny', s => { s.say('a'); s.step(0, 500, 10); }) })).time(); assert.equal(d.now.cost, 0);
  assert.ok(d.spent > 0 && d.spent < 0.005); assert.ok(d.logged > 0 && d.logged <= d.spent); assert.ok(d.startupSpent <= d.spent); assert.equal(d.line[d.line.length - 1][1], d.now.tokens);
});

test('over time: finds what was sent again in full, shortened, or answered with nothing', async () => {
  const d = (await setup({ logs: busy })).time();
  assert.equal(d.stops.resent.times, 1); assert.equal(d.stops.resent.tokens, 31750); near(d.stops.resent.cost, 31750 * (1.25 - 0.05) * 4 / 1e6); assert.equal(d.stops.shortened, 1); assert.equal(d.stops.blank, 1);
  assert.deepEqual(d.line.map(p => p[3]).filter(Boolean), [1, 2, 3]); assert.deepEqual(d.line.map(p => p[4]), [1, 2, 3, 4, 5, 6]);
});

test('over time: a range counts only its own days, and many sessions share the last color', async () => {
  const x = await setup({ logs: (log, root, t0) => { for (let i = 0; i < 12; i++) log('s' + i, s => { s.say('t' + i); s.step(0, 20000 + i * 1000, 10); }, t0 - i * 864e5); } }), today = day(Date.now());
  const wide = x.time({ from: dayBefore(today, 20), to: today }); assert.equal(wide.now.sessions, 12); assert.equal(wide.sessions.length, 8); assert.equal(wide.sessions[7].others, 5); near(wide.sessions.reduce((n, s) => n + s.cost, 0), wide.now.cost); assert.equal(wide.line.length, 12);
  const at = day(x.p.last - 3 * 864e5), one = x.time({ from: at, to: at }); assert.equal(one.days, 1); assert.equal(one.now.sessions, 1); assert.equal(one.sessions.length, 1);
  assert.equal(x.time({ from: '2020-01-01', to: '2020-01-02' }).now.tokens, 0); assert.equal(x.time({ from: '2999-01-01', to: '2999-01-02' }).to, today);
});

const TICKETS = '# Tickets\n\nShared rule.\n\n## APP-1 Search\n\nStatus: in progress\n\n## APP-2 Print\n\nStatus: done\n\n## APP-3 Share\n\nStatus: waiting for Sam\n\n## APP-4 Menu\n\nStatus: backlog\n';
const one = log => log('one', s => { s.say('hi'); s.step(0, 20000, 10); });
test('tools: a ticket file is sorted only with the code that was shown, and undo puts it back', async () => {
  const x = await setup({ files: { 'docs/tickets.md': TICKETS, 'CLAUDE.md': '# Shop\n' }, logs: one }), t = x.tools.list(x.p).tickets; assert.equal(t.sorted, null); assert.equal(t.files.length, 1); assert.equal(t.files[0].tickets, 4);
  const id = t.files[0].id, l = x.tools.ticketList(x.p, id); assert.deepEqual(l.list.map(v => v.state), ['current', 'finished', 'backlog', 'backlog']); assert.equal(l.list[2].unclear, true);
  const states = { 'APP-3': 'current' }, p = x.tools.previewSort(x.p, id, states); assert.deepEqual(p.counts, { current: 2, backlog: 1, finished: 1 }); assert.equal(fs.existsSync(path.join(x.root, 'tickets')), false);
  assert.throws(() => x.tools.applySort(x.p, id, {}, p.code), /Review the changes again/); const h = x.tools.applySort(x.p, id, states, p.code);
  assert.match(read(path.join(x.root, 'tickets/current.md')), /Shared rule[\s\S]*APP-1[\s\S]*APP-3/); assert.match(read(path.join(x.root, 'CLAUDE.md')), /tickets\/current\.md/); assert.ok(read(path.join(x.root, 'docs/tickets.md')).length < 300);
  const s = x.tools.list(x.p).tickets.sorted; assert.deepEqual(s.problems, []); assert.equal(s.files.current.tickets, 2);
  const m = x.tools.move(x.p, 'APP-1', 'finished'); assert.equal(x.tools.sorted(x.p).files.finished.tickets, 2); assert.throws(() => x.tools.move(x.p, 'APP-1', '../x'));
  x.core.history.undo(m); x.core.history.undo(h); assert.equal(read(path.join(x.root, 'docs/tickets.md')), TICKETS); assert.equal(read(path.join(x.root, 'CLAUDE.md')), '# Shop\n'); assert.equal(fs.existsSync(path.join(x.root, 'tickets/current.md')), false);
});
test('tools: the old ticket file stays when a script reads it', async () => {
  const x = await setup({ files: { 'tickets.md': TICKETS, 'scripts/count.js': "read('tickets.md')" }, logs: one }), p = x.tools.previewSort(x.p, x.tools.list(x.p).tickets.files[0].id, {});
  assert.deepEqual(p.readers.map(f => f.replace(/\\/g, '/')), ['scripts/count.js']); assert.ok(!p.files.some(f => f.file === 'tickets.md'));
});
test('tools: finished trials show their result', async () => {
  const x = await setup({ files: { 'CLAUDE.md': 'a\n' }, logs: one }), id = x.core.history.apply([{ path: path.join(x.root, 'CLAUDE.md'), before: 'a\n', after: 'b\n' }], { tool: 'claude-code', project: x.p.key, tokens: 5, titles: ['Cut a'] }).id;
  put(path.join(x.home, 'trials', id + '-abc', 'outcome.json'), JSON.stringify({ verdict: 'no difference found', runsPerVersion: 3, fullPasses: { old: 3, new: 3 }, cost: 0.5, tasks: [{ task: 'a', old: { clean: 3, runs: 3 }, new: { clean: 3, runs: 3 } }] }));
  const t = x.tools.list(x.p).trials; assert.equal(t.runs[0].verdict, 'no difference found'); assert.equal(t.runs[0].tasks[0].new, 3); assert.equal(t.canTest.id, id);
});

test('history settings: deleting days and adding a job are both asked first', async () => {
  const calls = [], x = await setup({ logs: (log, root, t0) => { for (let i = 0; i < 5; i++) log('s' + i, s => { s.say('t'); s.step(0, 9000, 1); }, Date.now() - 2000 - i * 864e5); }, tools: { exec: (c, a) => { calls.push([c, ...a]); return { status: 0, stdout: '', stderr: '' }; }, machine: { platform: 'linux', user: fs.mkdtempSync(path.join(os.tmpdir(), 'tot-user-')) } } });
  x.daily.save(x.core.projects); assert.equal(x.tools.keeping().daysSaved, 5);
  const r = x.tools.keep(2); assert.equal(r.wouldDelete, 3); assert.equal(x.tools.keeping().daysSaved, 5); assert.equal(x.tools.keep(2, 1).wouldDelete, 3, 'the yes has to be for the same days');
  assert.equal(x.tools.keep(2, 3).days, 2); assert.equal(x.tools.keeping().daysSaved, 2); for (const n of [-1, 1.5, 1e9]) assert.throws(() => x.tools.keep(n));
  const a = x.tools.at('21:00'); assert.ok(a.creates); assert.equal(calls.length, 0); assert.equal(x.tools.keeping().at, null); assert.throws(() => x.tools.at('25:00'));
  assert.equal(x.tools.at('21:00', true).at, '21:00'); assert.ok(calls.length); assert.equal(x.tools.keep(0).at, null, 'the job goes when saving is turned off'); assert.throws(() => x.tools.at('21:00'));
});

test('the page checks what the new tabs send', async () => {
  const x = await setup({ files: { 'tickets.md': TICKETS }, logs: busy }), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0);
  const ask = async (w, body, key = 'k') => (await fetch(`http://127.0.0.1:${port}${w}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key }, body: body && JSON.stringify({ session: page.sessionList(x.core, '')[0].id, ...body }) })).status;
  try {
    const id = x.tools.list(x.p).tickets.files[0].id;
    for (const w of ['/time', '/tools', '/keeping', '/tickets?file=' + id]) { assert.equal(await ask(w), 200, w); assert.equal(await ask(w, null, 'bad'), 403); }
    for (const w of ['/time?from=x&to=y', '/tickets?file=../x']) assert.equal(await ask(w), 400, w);
    for (const [w, b] of [['/tickets/preview', { file: id, states: { 'APP-1': '../x' } }], ['/tickets/preview', { file: '../x', states: {} }], ['/tickets/move', { ticket: 'APP-1', to: 'x' }], ['/keep', { days: '5' }], ['/collect', { at: 5 }], ['/collect', {}]]) assert.equal(await ask(w, b), 400, w);
    assert.equal(await ask('/tickets/apply', { file: id, states: {}, code: 'no' }), 409); assert.equal(await ask('/collect', { at: 'noon' }), 409);
  } finally { server.close(); server.closeAllConnections(); }
});
