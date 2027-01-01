'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), { Tools } = require('../src/core/tools'), { main } = require('../src/core/cli'), page = require('../src/core/page');
const OPUS = 'claude-opus-5-6', SONNET = 'claude-sonnet-5-6', HOUR = 36e5;
let n = 0;

// Each chat is a list of messages, and each message a list of steps.
async function setup(chats, files = { 'CLAUDE.md': '# Rules\n\n- Keep replies short.\n' }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-habit-')), claude = path.join(base, '.claude'), root = path.join(base, 'shop'), home = path.join(base, 'tot'), start = Date.now() - 72 * HOUR;
  const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  fs.mkdirSync(path.join(root, '.git'), { recursive: true }); for (const f in files) put(path.join(root, f), files[f]);
  const log = (file, runs, t0) => {
    const rows = []; let t = t0, size = 0;
    for (const r of runs) {
      t += r.after || 1000; rows.push({ type: 'user', cwd: root, timestamp: new Date(t).toISOString(), message: { role: 'user', content: r.ask || 'Where is the price set?' } });
      for (const x of r.steps) {
        t += 1000; const id = 'm' + ++n, fresh = !size || r.cold, add = size ? 1000 : 30000; r.cold = false;
        rows.push({ type: 'assistant', timestamp: new Date(t).toISOString(), message: { id, model: r.model || OPUS, stop_reason: x.tool ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: fresh ? 0 : size, cache_creation_input_tokens: fresh ? size + add : add, output_tokens: 100 }, content: x.tool ? [{ type: 'tool_use', id: 't' + n, name: x.tool, input: x.input || { file_path: '/x' } }] : [{ type: 'text', text: 'Done.' }] } }); size += add;
        if (x.tool) rows.push({ type: 'user', timestamp: new Date(t + 1).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't' + n, content: x.result || 'ok' }] } });
        if (x.tokens) size += x.tokens;
      }
    }
    put(file, rows.map(r => JSON.stringify(r)).join('\n'));
  };
  chats.forEach((c, i) => { const f = path.join(claude, 'projects', 'shop', `s${i}`), t0 = start + i * 2 * HOUR; log(f + '.jsonl', c.runs, t0); (c.helpers || []).forEach((h, k) => log(path.join(f, 'subagents', `agent-${k}.jsonl`), [h], t0 + 1500)); });
  const core = new Core({ dir: claude, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  const s = new Suggest({ core, daily }), p = core.projects.find(x => x.root === root);
  const run = async (...a) => { const said = []; await main([...a, '--project', root], { dir: claude, historyDir: path.join(home, 'history'), print: t => said.push(t) }); return JSON.parse(said[said.length - 1]); };
  return { base, claude, root, core, daily, s, p, run, md: f => fs.readFileSync(path.join(root, f), 'utf8'), ids: () => s.habits(p).list.map(h => h.id), of: id => s.habits(p).list.find(h => h.id === id) };
}
const look = (model = OPUS) => ({ model, steps: [{ tool: 'Read' }, {}] }), work = (model = OPUS) => ({ model, steps: [...Array(3)].flatMap(() => [{ tool: 'Bash', input: { command: 'npm test' } }]).concat({}) });
const three = f => [f(), f(), f()], small = () => three(() => ({ runs: [look()] }));

test('habits: small chats on a big model get a rule that says Sonnet costs less', async () => {
  const x = await setup(small()), h = x.of('small-chats');
  assert.equal(h.times, 3); assert.ok(h.saves > 0 && h.saves < h.cost); assert.match(h.rule, /\/model sonnet/); assert.ok(h.adds > 10 && h.adds < 100); assert.equal(h.already, null);
});
test('habits: nothing is said about real work, a smaller model, or something done twice', async () => {
  assert.deepEqual((await setup(three(() => ({ runs: [work()] })))).ids(), []);
  assert.deepEqual((await setup(three(() => ({ runs: [look(SONNET)] })))).ids(), []);
  assert.deepEqual((await setup(small().slice(1))).ids(), []);
});
test('habits: a small job inside a longer chat isn’t counted, because a switch there pays for the chat again', async () => {
  assert.deepEqual((await setup(three(() => ({ runs: [work(), look()] })))).ids(), []);
});
test('habits: helper agents that only look things up get their own rule', async () => {
  const x = await setup([{ runs: [work()], helpers: three(() => look()) }]), h = x.of('small-helpers');
  assert.equal(h.times, 3); assert.ok(h.saves > 0); assert.match(h.rule, /helper agent/); assert.match(h.rule, /sonnet/i); assert.equal(x.of('small-chats'), undefined);
});
test('habits: long command output', async () => {
  const big = () => ({ tool: 'Bash', input: { command: 'npm test' }, result: 'x'.repeat(24000), tokens: 6000 });
  const x = await setup([{ runs: [{ steps: [big(), big(), big(), { tool: 'Bash', input: { command: 'npm run build' } }, {}] }] }]), h = x.of('long-output');
  assert.equal(h.times, 3); assert.ok(h.saves > 0 && h.saves < h.cost); assert.match(h.rule, /output/);
});
test('habits: coming back after breaks gets a rule, changing model gets only a tip', async () => {
  const back = await setup([{ runs: [work(), ...three(() => ({ ...work(), after: 2 * HOUR, cold: true }))] }]), h = back.of('breaks');
  assert.equal(h.times, 3); assert.match(h.rule, /\/clear/); assert.equal(h.saves, null);
  const swap = await setup([{ runs: [work(), { ...work(SONNET), cold: true }, { ...work(), cold: true }, { ...work(SONNET), cold: true }] }]), m = swap.of('switching');
  assert.equal(m.times, 3); assert.equal(m.rule, null); assert.ok(m.tip); await assert.rejects(swap.run('habits', '--add', 'switching'), /no rule/);
});

test('habits: a rule is shown first, added with its code, then undone', async () => {
  const x = await setup(small()), before = x.md('CLAUDE.md'), shown = await x.run('habits', '--add', 'small-chats');
  assert.equal(shown.applied, false); assert.equal(x.md('CLAUDE.md'), before); assert.ok(shown.addsPerSession > 10);
  const done = await x.run('habits', '--add', 'small-chats', '--code', shown.code), rule = x.of('small-chats').rule;
  assert.equal(x.md('CLAUDE.md'), `${before}\n## Saving tokens\n\n- ${rule}\n`); assert.equal(x.of('small-chats').already, 'CLAUDE.md');
  await assert.rejects(x.run('habits', '--add', 'small-chats'), /already/i);
  assert.equal(new Tools({ core: x.core, daily: x.daily }).list(x.p).trials.canTest, null);
  await x.run('undo', done.id); assert.equal(x.md('CLAUDE.md'), before);
});
test('habits: a second rule joins the first, and Windows line ends stay', async () => {
  const x = await setup([...small(), { runs: [work()], helpers: three(() => look()) }], { 'CLAUDE.md': '# Rules\r\n\r\n## Saving tokens\r\n\r\n- Mine.\r\n\r\n## Last\r\n\r\nEnd' });
  const c = x.s.previewHabits(x.p, ['small-chats', 'small-helpers']); x.s.applyHabits(x.p, ['small-chats', 'small-helpers'], c.code);
  assert.equal(x.md('CLAUDE.md'), `# Rules\r\n\r\n## Saving tokens\r\n\r\n- Mine.\r\n- ${x.of('small-chats').rule}\r\n- ${x.of('small-helpers').rule}\r\n\r\n## Last\r\n\r\nEnd`);
});
test('habits: the rule goes where Claude Code reads it', async () => {
  const where = async files => { const x = await setup(small(), files), c = x.s.previewHabits(x.p, ['small-chats']); return [c.files[0].file, c.files[0].isNew]; };
  assert.deepEqual(await where({}), ['CLAUDE.md', true]);
  assert.deepEqual(await where({ 'AGENTS.md': '# A\n' }), ['AGENTS.md', false]);
  assert.deepEqual(await where({ 'AGENTS.md': '# A\n', 'CLAUDE.md': '@AGENTS.md\n' }), ['AGENTS.md', false]);
  assert.deepEqual(await where({ 'AGENTS.md': '# A\n', 'CLAUDE.md': '# C\n' }), ['CLAUDE.md', false]);
  assert.deepEqual(await where({ '.claude/CLAUDE.md': '# C\n' }), [path.join('.claude', 'CLAUDE.md'), false]);
});
test('habits: a new file is taken away again by undo', async () => {
  const x = await setup(small(), {}), c = x.s.previewHabits(x.p, ['small-chats']), id = x.s.applyHabits(x.p, ['small-chats'], c.code);
  assert.match(x.md('CLAUDE.md'), /^## Saving tokens\n\n- /); x.s.undo(id); assert.equal(fs.existsSync(path.join(x.root, 'CLAUDE.md')), false);
});
test('habits: a file that ends with an empty line gets no second one', async () => {
  const x = await setup(small(), { 'CLAUDE.md': '# A\n\n' }), c = x.s.previewHabits(x.p, ['small-chats']); x.s.applyHabits(x.p, ['small-chats'], c.code); assert.match(x.md('CLAUDE.md'), /^# A\n\n## Saving/);
});
test('habits: nothing is saved when the file changed after it was shown', async () => {
  const x = await setup(small()), c = x.s.previewHabits(x.p, ['small-chats']); fs.appendFileSync(path.join(x.root, 'CLAUDE.md'), '- New.\n');
  assert.throws(() => x.s.applyHabits(x.p, ['small-chats'], c.code), /changed/); assert.doesNotMatch(x.md('CLAUDE.md'), /Saving tokens/);
});
test('habits on the page: only with the key and a known habit', async () => {
  const x = await setup(small()), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0);
  const ask = async (w, body, key = 'k') => { const r = await fetch(`http://127.0.0.1:${port}${w}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key }, body: body && JSON.stringify({ session: page.sessionList(x.core, '')[0].id, ...body }) }); return [r.status, await r.json()]; };
  try {
    assert.equal((await ask('/habits', null, 'no'))[0], 403); const [ok, r] = await ask('/habits'); assert.equal(ok, 200); assert.equal(r.list[0].id, 'small-chats');
    assert.equal((await ask('/habits/preview', { ids: ['../x'] }))[0], 400); const [, p] = await ask('/habits/preview', { ids: ['small-chats'] });
    assert.notEqual((await ask('/habits/apply', { ids: ['small-chats'], code: 'x' }))[0], 200); assert.equal((await ask('/habits/apply', { ids: ['small-chats'], code: p.code }))[0], 200); assert.match(x.md('CLAUDE.md'), /Saving tokens/);
  } finally { server.close(); server.closeAllConnections(); }
});
