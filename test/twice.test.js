'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { overview } = require('../src/core/overview'), { Suggest } = require('../src/core/suggest');

// Each log is a list of what happens: ['read', file, text, more] or ['shorten'] or ['later'].
async function build(logs) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-twice-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [name, list] of Object.entries(logs)) {
    let t = Date.now() - 36e5, n = 0, size = 20000; const rows = [], id = name.split(':').pop(), add = o => rows.push({ cwd: root, timestamp: new Date(t += 1000).toISOString(), ...o });
    const step = (more, content) => { add({ type: 'assistant', message: { id: `${id}-${++n}`, model: 'claude-opus-5-6', stop_reason: content ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: size, cache_creation_input_tokens: more, output_tokens: 10 }, content: content || [{ type: 'text', text: 'ok' }] } }); size += more; };
    let more = 100; add({ type: 'user', promptId: 'p', message: { role: 'user', content: 'Look at the shop' } });
    for (const [what, file, text, extra = {}] of list) {
      if (what === 'shorten') { step(more); add({ type: 'system', subtype: 'compact_boundary' }); add({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'sum' } }); size = 9000; more = 100; continue; }
      if (what === 'later') { step(more); more = 100; continue; }
      const u = `${id}-u${n}`; step(more, [{ type: 'tool_use', id: u, name: extra.tool || 'Read', input: { file_path: path.join(root, file), ...extra.input } }]);
      add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: u, content: text, is_error: extra.error }] } }); more = Math.ceil(text.length / 2) + 50;
    }
    step(more); const f = path.join(dir, 'projects', 'shop', name.replace(':', '/subagents/') + '.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  return { core, daily, p: core.projects[0], time: r => overview({ core, daily }, core.projects[0], r).repeats };
}
const A = 'const price = 1;\n'.repeat(300), B = A.replace('1', '2'), read = (text = A, more) => ['read', 'cart.js', text, more];
const times = async list => (await build({ one: list })).time().count;

test('twice: the same text of the same file, still in the conversation, is a repeat', async () => {
  const x = await build({ one: [read(), read(), ['later'], read()] }), r = x.time(); assert.equal(r.count, 2); assert.equal(r.files, 1); assert.equal(r.list[0].path, 'cart.js'); assert.equal(r.list[0].times, 2);
  assert.ok(r.tokens > 3000 && r.tokens < 6000, r.tokens); assert.ok(r.cost > 0); assert.equal(r.cost, r.list[0].cost); assert.equal(x.time({ from: '2020-01-01', to: '2020-01-02' }).count, 0);
});
test('twice: a changed file, another part, another file and a failed read aren’t', async () => {
  assert.equal(await times([read(), read(B)]), 0); assert.equal(await times([read(), read(B), read()]), 1, 'the first text is still there');
  assert.equal(await times([read(), read(A, { input: { offset: 5, limit: 20 } })]), 0); assert.equal(await times([read(), ['read', 'other.js', A]]), 0);
  assert.equal(await times([read(A, { error: true }), read()]), 0);
});
test('twice: a read after the conversation was shortened has a reason', async () => {
  assert.equal(await times([read(), ['shorten'], read()]), 0); assert.equal(await times([read(), ['shorten'], read(), read()]), 1);
});
test('twice: Claude Code’s own note that nothing changed isn’t a repeat, and its reminders don’t hide one', async () => {
  const note = 'File unchanged since last read. The content from the earlier Read tool_result in this conversation is still current.'; assert.equal(await times([read(), read(note), read(note)]), 0);
  assert.equal(await times([read(), read(A + '<system-reminder>be careful</system-reminder>')]), 1);
});
test('twice: a helper has a conversation of its own, and a resumed chat isn’t counted twice', async () => {
  assert.equal((await build({ one: [read()], 'one:agent-1': [read()] })).time().count, 0); assert.equal((await build({ one: [read()], 'one:agent-1': [read(), read()] })).time().count, 1);
  const x = await build({ one: [read(), read(), ['later']] }), f = path.join(x.core.adapter.defaultDir ? path.dirname(path.dirname(x.p.sessions[0].file)) : '', 'shop'); fs.copyFileSync(path.join(f, 'one.jsonl'), path.join(f, 'two.jsonl')); await x.core.load();
  assert.equal(x.time().count, 1);
});
test('twice: three of them become a habit with a rule', async () => {
  const x = await build({ one: [read(), read(), read(), read()] }), h = new Suggest(x).habits(x.p).list.find(h => h.id === 'repeat-reads'); assert.equal(h.times, 3); assert.match(h.rule, /read a file again/); assert.ok(h.saves <= h.cost);
});
