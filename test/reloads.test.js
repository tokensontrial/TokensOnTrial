'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { overview } = require('../src/core/overview'), cli = require('../src/core/cli'), page = require('../src/core/page');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 + Math.abs(b) / 1000, `${a} is not ${b}`), HOUR = 36e5, MIN = 6e4, M = 4 / 1e6;

// Each log is a list of steps: [minutes since the one before, read, written, output, more].
async function build(logs, ago = HOUR) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-back-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'), files = {}; fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [name, make] of Object.entries(logs)) {
    let t = Date.now() - ago, n = 0; const rows = [], add = o => rows.push({ cwd: root, timestamp: new Date(t).toISOString(), ...o });
    make({ say: (text, after = 0) => { t += after * MIN; add({ type: 'user', promptId: name + ++n, message: { role: 'user', content: text } }); },
      step: (read, write, out, { model = 'claude-opus-5-6', hour = true, fast, tool, id, after = 0 } = {}) => { t += 1000 + after * MIN;
        add({ type: 'assistant', message: { id: id || `${name}-${++n}`, model, stop_reason: tool ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_5m_input_tokens: hour ? 0 : write, ephemeral_1h_input_tokens: hour ? write : 0 }, output_tokens: out, ...(fast && { speed: 'fast' }) }, content: tool ? [{ type: 'tool_use', id: tool[0], name: tool[1], input: tool[2] }] : [{ type: 'text', text: 'ok' }] } }); },
      result: (id, tokens) => add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x'.repeat(tokens * 2.3) }] } }),
      picture: (id, n) => add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: Array.from({ length: n }, () => ({ type: 'image', source: {} })) }] } }),
      shorten: () => { add({ type: 'system', subtype: 'compact_boundary' }); add({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'sum' } }); } });
    files[name] = path.join(dir, 'projects', 'shop', name + '.jsonl'); fs.mkdirSync(path.dirname(files[name]), { recursive: true }); fs.writeFileSync(files[name], rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  return { base, root, dir, home, core, daily, files, time: r => overview({ core, daily }, core.projects[0], r) };
}
const why = d => d.stops.resent.list.map(r => r.why);

test('reloads: a break is one longer than the saved copy lasts, which is an hour or five minutes', async () => {
  const day = s => { s.say('a'); s.step(0, 30000, 0); };
  const d = (await build({ one: s => { day(s); s.say('b', 130); s.step(0, 31000, 0); } }, 3 * HOUR)).time({ from: '2020-01-01' });
  assert.deepEqual(why(d), ['break']); assert.equal(Math.round(d.stops.resent.list[0].gap / MIN), 130); assert.equal(d.stops.resent.list[0].tokens, 30000); assert.equal(d.stops.resent.list[0].name, 'a');
  assert.deepEqual(why((await build({ one: s => { day(s); s.say('b', 20); s.step(0, 31000, 0); } })).time({ from: '2020-01-01' })), ['other'], '20 minutes is within the hour');
  assert.deepEqual(why((await build({ one: s => { s.say('a'); s.step(0, 30000, 0, { hour: false }); s.say('b', 20); s.step(0, 31000, 0, { hour: false }); } })).time({ from: '2020-01-01' })), ['break'], 'a five minute copy is gone');
});

test('reloads: a slow answer isn’t a break, and a long wait for a command is', async () => {
  const f = more => build({ one: s => { s.say('a'); s.step(0, 30000, 0, { hour: false, tool: ['t', 'Bash', { command: 'x' }] }); more(s); } });
  assert.deepEqual(why((await f(s => { s.say('b', 1); s.step(0, 31000, 0, { hour: false, after: 8 }); })).time({ from: '2020-01-01' })), ['other']);
  assert.deepEqual(why((await f(s => s.step(0, 31000, 0, { hour: false, after: 8 }))).time({ from: '2020-01-01' })), ['break']);
});

test('reloads: names a switch of model or speed, and adds up each reason', async () => {
  const d = (await build({ one: s => { s.say('a'); s.step(0, 30000, 0); s.step(0, 31000, 0, { model: 'claude-sonnet-5-6' }); s.step(0, 32000, 0); s.step(0, 33000, 0, { fast: true }); s.step(0, 34000, 0, { fast: true }); } })).time({ from: '2020-01-01' }), r = d.stops.resent;
  assert.deepEqual(why(d), ['other', 'speed', 'model', 'model'], 'newest first'); assert.equal(r.list[3].from, 'claude-opus-5-6'); assert.equal(r.list[3].to, 'claude-sonnet-5-6');
  assert.deepEqual(r.reasons.map(x => [x.why, x.times]).sort(), [['model', 2], ['other', 1], ['speed', 1]]); assert.equal(r.reasons.reduce((n, x) => n + x.times, 0), r.times); assert.ok(Math.abs(r.reasons.reduce((n, x) => n + x.cost, 0) - r.cost) < 0.02);
});

test('reloads: a conversation reopened in a new file counts, though its first step there is a reload', async () => {
  const one = s => { s.say('a'); s.step(0, 30000, 0, { id: 'same' }); };
  const d = (await build({ one, two: s => { one(s); s.say('b', 90); s.step(0, 31000, 0); } }, 3 * HOUR)).time({ from: '2020-01-01' }); assert.deepEqual(why(d), ['break']);
});

test('big results: one save, then a re-read at each later step until the conversation is shortened', async () => {
  const x = await build({ one: s => {
    s.say('a'); s.step(0, 20000, 0, { tool: ['r', 'Bash', { command: 'npm test', description: 'Run the tests' }] }); s.result('r', 10000);
    s.step(20000, 10500, 0); s.step(30500, 100, 0); s.step(30600, 100, 0); s.shorten(); s.step(20000, 1000, 0); s.step(21000, 100, 0); } }), d = x.time(), [r] = d.results.list;
  assert.equal(d.results.list.length, 1); assert.equal(r.name, 'Bash: Run the tests'); assert.equal(r.tokens, 10000); assert.equal(r.again, 2);
  near(r.first, 10000 * M * 2); near(r.later, 2 * 10000 * M * 0.05); near(r.cost, r.first + r.later); near(d.results.cost, r.cost);
});

test('big results: a reload pays for the result as new, and an estimate never tops what was really added', async () => {
  const x = await build({ one: s => { s.say('a'); s.step(0, 20000, 0, { tool: ['r', 'Read', { file_path: '/else/big.log' }] }); s.result('r', 10000); s.step(20000, 5000, 0); s.step(0, 25000, 0); } }), [r] = x.time().results.list;
  assert.equal(r.tokens, 5000); assert.equal(r.name, 'Read: /else/big.log'); near(r.first, 5000 * M * 2); near(r.later, 5000 * M * 2);
});

test('big results: small ones are left out, and only the chosen days are counted', async () => {
  const x = await build({ one: s => { s.say('a'); s.step(0, 20000, 0, { tool: ['r', 'Bash', { command: 'ls' }] }); s.result('r', 300); s.step(20000, 400, 0); } });
  assert.deepEqual(x.time().results, { cost: 0, count: 0, list: [] }); assert.deepEqual(x.time({ from: '2020-01-01', to: '2020-01-02' }).results.list, []);
});

test('coming back: prices each conversation now, cheap while its saved copy lasts', async () => {
  const chat = s => { s.say('Plan the menu'); s.step(0, 40000, 0); s.step(40000, 139000, 1000); };
  const [c] = (await build({ one: chat }, 5 * HOUR)).time().back; assert.equal(c.name, 'Plan the menu'); assert.equal(c.tokens, 180000); assert.equal(c.startup, 40000); near(c.cost, 1.44); near(c.fresh, 0.32); assert.equal(c.saved, null);
  const [w] = (await build({ one: chat }, 10 * MIN)).time().back; near(w.cost, 180000 * M * 0.05); near(w.full, 1.44); assert.ok(w.saved > Date.now() + 40 * MIN && w.saved < Date.now() + 60 * MIN);
  assert.deepEqual((await build({ one: s => { chat(s); s.shorten(); } })).time().back, [], 'its new size isn’t in the log yet');
});

const hook = async (x, more, exec) => { const out = []; await cli.main(['back'], { dir: x.dir, historyDir: path.join(x.home, 'history'), print: v => out.push(v), input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', transcript_path: x.files.one, model: 'claude-opus-5-6', seconds_since_last_response: 7200, context_tokens: 180000, prompt_cache_likely_expired: true, estimated_cache_write_usd: 1.44, ...more }) }); return out; };
test('coming back: warns the person before the reload, and only when it matters', async () => {
  const x = await build({ one: s => { s.say('a'); s.step(0, 40000, 0); s.step(40000, 139000, 1000); } }, 5 * HOUR), out = await hook(x); assert.equal(out.length, 1);
  const v = JSON.parse(out[0]); assert.deepEqual(Object.keys(v), ['systemMessage'], 'nothing is added to Claude’s own context');
  assert.match(v.systemMessage, /180,000 tokens/); assert.match(v.systemMessage, /\$1\.44/); assert.match(v.systemMessage, /\/clear/); assert.match(v.systemMessage, /40,000 tokens/); assert.match(v.systemMessage, /\$0\.32/);
  assert.deepEqual(await hook(x, { prompt_cache_likely_expired: false }), []); assert.deepEqual(await hook(x, { context_tokens: 50000 }), [], 'little more than a new chat');
  assert.deepEqual(await hook(x, { context_tokens: undefined }), [], 'an older Claude Code'); assert.equal((await hook(x, { transcript_path: '/no/such' })).length, 1, 'still warns without the log');
  x.daily.set({ comeBack: false }); assert.deepEqual(await hook(x), []);
});
test('coming back: bad input never breaks the start of a session', async () => { const x = await build({ one: s => { s.say('a'); s.step(0, 1000, 0); } }), out = []; for (const input of ['', 'nope', 'null', '[]']) await cli.main(['back'], { dir: x.dir, historyDir: path.join(x.home, 'history'), print: v => out.push(v), input }); assert.deepEqual(out, []); });

test('coming back: the page can turn the warning off and on', async () => {
  const x = await build({ one: s => { s.say('a'); s.step(0, 1000, 0); } }), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0), ask = (p, b) => fetch(`http://127.0.0.1:${port}${p}`, { method: b ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: b && JSON.stringify(b) });
  try { assert.equal((await (await ask('/data')).json()).comeBack, true); assert.equal((await ask('/comeback', { on: 'no' })).status, 400); assert.equal((await ask('/comeback', { on: false })).status, 200); assert.equal((await (await ask('/data')).json()).comeBack, false); } finally { server.close(); server.closeAllConnections(); }
});

test('every graph on the page has a description at its bottom', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '../src/core', f), 'utf8'), { ABOUT } = require('../src/core/page/about'), used = ['page/index.html', 'page/page.js', 'page/more.js', 'page/view.js', 'share/index.html', 'share/share.js'].map(read).join('\n');
  for (const k of ['last', 'earlier', 'share1', 'running', 'types', 'context', 'stops1', 'back', 'results', 'files', 'daily', 'savings', 'loads', 'looks', 'small', 'replay']) { assert.ok(ABOUT[k] && ABOUT[k].length > 40, k); assert.ok(ABOUT[k].length < 420, k + ' is too long'); assert.ok(new RegExp(`data-about="${k}"|about\\('${k}'\\)`).test(used), k + ' isn’t shown'); }
});

test('the stats page and its copy on a person’s own site show no dollar amounts', () => {
  const dir = path.join(__dirname, '../src/core');
  for (const f of ['page', 'share'].flatMap(d => fs.readdirSync(path.join(dir, d)).map(n => `${d}/${n}`))) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /\$\$\{|\$\d+\.\d|dollar|\bmoney\b|USD|under a cent/i, f);
});

const { replay } = require('../src/core/replay');
const back30 = x => replay(x.core.projects[0], { idle: 200000, long: null, helpers: 64 }), opt = (r, id, v) => r.limits.find(l => l.id === id).options.find(o => o.value === v);
test('replay: a lower conversation limit is worked out step by step, against a hand calculation', async () => {
  // Startup 20,000. The step that would reach 110,000 is preceded by a summary.
  const x = await build({ one: s => { s.say('a'); s.step(0, 20000, 0); s.step(20000, 70000, 0); s.step(90000, 20000, 0); s.step(110000, 1000, 0); } }), r = back30(x), o = opt(r, 'long', 100000);
  assert.equal(r.keeps, 20000); assert.equal(o.times, 1);
  const base = 20000 * M * 2 + (20000 * 0.05 + 70000 * 2) * M + (90000 * 0.05 + 20000 * 2) * M + (110000 * 0.05 + 1000 * 2) * M; near(r.cost, base);
  const then = 20000 * M * 2 + (20000 * 0.05 + 70000 * 2) * M + (90000 * 0.05 * M + 4000 * 20 / 1e6) + (20000 * 0.05 + 40000 * 2) * M + (60000 * 0.05 + 1000 * 2) * M; near(o.saves, base - then);
  assert.equal(opt(r, 'long', 300000).times, 0); near(opt(r, 'long', 300000).saves, 0);
});
test('replay: shortening before a break avoids the reload, and costs something when nobody comes back', async () => {
  const long = s => { s.say('a'); s.step(0, 20000, 0); s.step(20000, 100000, 0); };
  const came = opt(back30(await build({ one: s => { long(s); s.say('b', 120); s.step(0, 121000, 0); } }, 3 * HOUR)), 'idle', 100000);
  assert.equal(came.times, 1); near(came.saves, 121000 * M * 2 - (120000 * 0.05 * M + 4000 * 20 / 1e6) - 41000 * M * 2);
  const left = opt(back30(await build({ one: long }, 3 * HOUR)), 'idle', 100000); assert.equal(left.times, 1); assert.ok(left.saves < 0);
  assert.equal(opt(back30(await build({ one: s => { s.say('a'); s.step(0, 20000, 0, { hour: false }); s.step(20000, 100000, 0, { hour: false }); s.say('b', 120); s.step(0, 121000, 0, { hour: false }); } }, 3 * HOUR)), 'idle', 100000).times, 0, 'Claude Code does this only with the one-hour copy');
});
test('replay: uses the size of this project’s own summaries once there are some', async () => {
  const r = back30(await build({ one: s => { s.say('a'); s.step(0, 20000, 0); s.step(20000, 70000, 0); s.shorten(); s.step(20000, 9000, 0); } })); assert.equal(r.keeps, 9000); assert.equal(r.measured, true);
});

test('small jobs: only a big model that just looked things up or made a small edit', async () => {
  const look = ['g', 'Grep', { pattern: 'x' }], d = (await build({
    one: s => { s.say('find x'); s.step(0, 20000, 50, { tool: look }); s.step(20000, 100, 50); },
    two: s => { s.say('build it'); s.step(0, 20000, 50, { tool: ['b', 'Bash', { command: 'npm run build' }] }); s.step(20000, 100, 50); s.say('where is y'); s.step(20100, 100, 50, { tool: ['c', 'Bash', { command: 'grep -rn y src | head' }] }); s.step(20200, 100, 50); },
    three: s => { s.say('find z'); s.step(0, 20000, 50, { tool: ['z', 'Grep', {}], model: 'claude-haiku-5-5' }); },
    four: s => { s.say('risky'); s.step(0, 20000, 50, { tool: ['d', 'Bash', { command: 'find . -name x -delete' }] }); },
    five: s => { s.say('long think'); s.step(0, 20000, 9000, { tool: ['e', 'Read', { file_path: '/a' }] }); } })).time().small;
  assert.deepEqual(d.list.map(j => [j.kind, j.name]).sort(), [['chat', 'find x'], ['run', 'where is y']]); assert.equal(d.count, 2);
  const j = d.list.find(j => j.kind === 'chat'); near(j.cheap, j.cost / 2); near(d.apart.cost, j.cost); assert.equal(d.apart.count, 1);
});
test('screenshots: counts the pictures and what they cost, re-reading included', async () => {
  const x = await build({ one: s => { s.say('a'); s.step(0, 20000, 0, { tool: ['p', 'mcp__chrome__shot', {}] }); s.picture('p', 2); s.step(20000, 3000, 0); s.step(23000, 1000, 0); } }), d = x.time().looks;
  assert.equal(d.pictures, 2); assert.equal(d.tokens, 3000); assert.ok(d.cost > 0); assert.deepEqual(d.tools, [{ name: 'chrome: shot', pictures: 2 }]);
});
