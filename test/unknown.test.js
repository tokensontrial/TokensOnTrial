'use strict';
// Use that Claude Code counted in its own saved total, but that its logs don't explain.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily, day, dayBefore, FIELDS } = require('../src/core/daily'), { overview } = require('../src/core/overview'), report = require('../src/core/report');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const HOUR = 36e5, NOON = new Date(new Date().setHours(12, 0, 0, 0)).getTime() - 24 * HOUR;
// One step is 21,100 tokens: 1,000 new, 20,000 read again and 100 written, for $0.01.
const STEP = 21100, COST = (1000 * 4 + 20000 * 0.2 + 100 * 20) / 1e6;
const step = (id, at, cwd, model = 'claude-opus-5-6') => ({ type: 'assistant', cwd, timestamp: new Date(at).toISOString(), message: { id, model, usage: { input_tokens: 1000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 0, output_tokens: 100 }, content: [{ type: 'text', text: 'ok' }] } });
const saved = (sessionId, tokens, cost, more) => ({ type: 'cost-state', sessionId, totalCostUSD: cost, modelUsage: { 'claude-opus-5-6': { inputTokens: tokens, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } }, hasUnknownModelCost: false, ...more });
async function setup(logs) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-unknown-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [name, rows] of Object.entries(logs(root))) put(path.join(dir, 'projects', 'shop', name + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load(); const p = core.projects[0];
  return { core, daily, p, home, now: () => report.usage(p, 7, [], daily.days(p)).now, page: () => overview({ core, daily }, p) };
}

test('unknown: a total that matches the logs leaves nothing unknown, helpers included', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r), step('a2', NOON + 2000, r), saved('a', 3 * STEP, 3 * COST)], 'a/subagents/agent-1': [step('h1', NOON + 1000, r)] })), n = x.now();
  assert.equal(n.tokens, 3 * STEP); assert.deepEqual([n.unknown.tokens, n.unknown.percent, n.unknown.cost], [0, 0, 0]); assert.deepEqual(n.unknown.notChecked, { sessions: 0, tokens: 0 }); assert.deepEqual(x.page().unknown, []);
});
test('unknown: what Claude Code counted on top is shown and is in the totals, on the report and the page', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r), saved('a', STEP * 4, COST * 4)] })), n = x.now(), d = x.page();
  assert.equal(n.tokens, STEP * 4); assert.equal(n.unknown.tokens, STEP * 3); assert.equal(n.unknown.percent, 75); assert.equal(n.unknown.costPercent, 75); assert.equal(n.cost, 0.04);
  assert.equal(d.now.unknown.tokens, STEP * 3); assert.equal(d.byDay[0].total, STEP * 4); assert.equal(d.logged, 0.04); assert.equal(d.sessions[0].tokens, STEP * 4); assert.ok(Math.abs(d.unknown[0].by[0] - COST * 3) < 1e-9);
});
test('unknown: a session without a saved total is not checked, which is not the same as zero', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r)] })), u = x.now().unknown;
  assert.equal(u.percent, null); assert.equal(u.costPercent, null); assert.deepEqual(u.notChecked, { sessions: 1, tokens: STEP });
});
test('unknown: the share is of the checked part only, and work after the last total is not checked', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r), saved('a', STEP * 2, COST * 2), step('a2', NOON + HOUR, r)], b: [step('b1', NOON, r)] })), u = x.now().unknown;
  assert.equal(u.tokens, STEP); assert.equal(u.percent, 50); assert.deepEqual(u.notChecked, { sessions: 2, tokens: STEP * 2 });
});
test('unknown: totals saved on two days each count on their own day, and never twice', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON - 24 * HOUR, r), saved('a', STEP + 500, COST), step('a2', NOON, r), saved('a', STEP * 2 + 800, COST * 2)] })), days = x.daily.days(x.p), at = day(NOON);
  assert.equal(days[dayBefore(at, 1)].unknown, 500); assert.equal(days[at].unknown, 300);
});
test('unknown: a gap that closes later was only a reply that was logged late', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r), saved('a', STEP * 2, COST * 2), step('a2', NOON + 1000, r), saved('a', STEP * 2, COST * 2)] }));
  assert.equal(x.now().unknown.tokens, 0); assert.equal(x.now().unknown.notChecked.tokens, 0);
});
test('unknown: a total that can’t be this session’s own is not used', async () => {
  for (const total of [saved('someone-else', STEP * 9, 1), saved('a', 10, 0.0001), { type: 'cost-state', sessionId: 'a' }]) { const u = (await setup(r => ({ a: [step('a1', NOON, r), total] }))).now().unknown; assert.equal(u.tokens, 0); assert.equal(u.percent, null); assert.equal(u.notChecked.sessions, 1); }
});
test('unknown: without a known price the tokens still count, and are marked as unpriced', async () => {
  const n = (await setup(r => ({ a: [step('a1', NOON, r), saved('a', STEP * 2, COST, { hasUnknownModelCost: true })] }))).now();
  assert.equal(n.unknown.tokens, STEP); assert.equal(n.unpricedTokens, STEP); assert.equal(n.unknown.cost, 0);
});
test('unknown: the daily history keeps it after the logs are gone, and old days count as not checked', async () => {
  const x = await setup(r => ({ a: [step('a1', NOON, r), saved('a', STEP * 4, COST * 4)] })), old = dayBefore(day(NOON), 2); x.daily.save(x.core.projects);
  const file = path.join(x.home, 'daily-usage.json'), j = JSON.parse(fs.readFileSync(file, 'utf8')), key = Object.keys(j.projects)[0]; delete j.projects[key].logs; j.projects[key].days[old] = [1, 0, 100, 200, 300, 400, 0.5, 0.1, 0, 100]; fs.writeFileSync(file, JSON.stringify(j));
  const u = report.usage({ ...x.p, sessions: [] }, 7, [], x.daily.days({ ...x.p, sessions: [] })).now;
  assert.equal(u.unknown.tokens, STEP * 3); assert.equal(u.unknown.percent, 75); assert.deepEqual(u.unknown.notChecked, { sessions: 1, tokens: 1000 }); assert.equal(j.fields.length, FIELDS.length);
});
