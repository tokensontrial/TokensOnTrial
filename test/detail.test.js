'use strict';
// The finer split of startup, sent again, new and written.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core'), { detailOf, GROUPS } = require('../src/core/detail'), { split, runsOf, sessionsOf } = require('../src/core/runs'), { loadedOf } = require('../src/core/prices'), { recent } = require('../src/core/recent'), { overview } = require('../src/core/overview'), { Daily } = require('../src/core/daily');
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

async function build(rowsOf) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-detail-')), dir = path.join(base, '.claude'), f = path.join(dir, 'projects', 'shop', 'one.jsonl'), cwd = path.join(base, 'shop'), rows = []; let had = 0, k = 0, at = Date.now() - 3e5;
  const row = m => rows.push(JSON.stringify({ cwd, timestamp: new Date(at += 1000).toISOString(), ...m }));
  rowsOf({ row, step: (fresh, out, content, more = {}) => { k++; const usage = { input_tokens: 0, cache_read_input_tokens: had, cache_creation_input_tokens: fresh, output_tokens: out, ...more }; had += fresh; for (const c of content) row({ type: 'assistant', message: { id: 'm' + k, model: 'claude-opus-5-6', stop_reason: 'end_turn', usage, content: [c] } }); },
    result: (id, content) => row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } }), shorten: size => { had = size; row({ type: 'system', subtype: 'compact_boundary' }); } });
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.mkdirSync(cwd); fs.writeFileSync(f, rows.join('\n') + '\n');
  const core = new Core({ dir, historyDir: path.join(base, 'h') }); await core.load(); return { core, s: sessionsOf(core.projects)[0].session };
}
const use = (id, name, input) => ({ type: 'tool_use', id, name, input }), text = t => ({ type: 'text', text: t });
const adds = s => detailOf(s).forEach((d, i) => { const k = split(s.steps[i], loadedOf(s)); for (const g of GROUPS) { assert.equal(sum(d[g]), k[g], `step ${i + 1}, ${g}`); assert.ok(Object.values(d[g]).every(n => Number.isInteger(n) && n > 0)); } });

test('the pieces say where tokens came from and always add up to their part', async () => {
  const { core, s } = await build(({ row, step, result }) => {
    row({ type: 'attachment', attachment: { type: 'skill_listing', names: ['a'], content: 'x'.repeat(3000) } });
    row({ type: 'user', message: { role: 'user', content: 'Fix it. '.repeat(100) } });
    step(20000, 500, [text('w'.repeat(350)), use('a', 'Read', { file_path: 'x' })]); result('a', 'c'.repeat(3500));
    step(2200, 400, [use('b', 'mcp__mail__find', { q: 'z'.repeat(700) })]); result('b', 'd'.repeat(700));
    step(800, 90, [text('Done.')]);
  });
  adds(s); const [a, b, c] = detailOf(s);
  assert.equal(a.startup.skills, 1000); assert.ok(a.startup.own > 15000); assert.deepEqual(Object.keys(a.newInput), ['messages']);
  assert.equal(a.output.words, 100); assert.ok(a.output.thinking > 300, 'the rest is thinking');
  assert.ok(Math.abs(b.newInput.code - 3500 / 2.3) < 2); assert.ok(b.reread.messages > 200); assert.equal(b.reread.writing, 500, 'the reply before is sent again');
  assert.ok(Math.abs(c.newInput.apps - 700 / 2.3) < 2); assert.equal(c.reread.code, b.newInput.code, 'what came in stays in the conversation'); assert.ok(b.output.tools >= 200);
  const run = runsOf(s, [], Date.now(), detailOf(s))[0]; for (const g of GROUPS) assert.equal(sum(run.more[g]), run[g]); assert.equal(runsOf(s)[0].more, undefined, 'nothing is added unless asked for');
  const w = recent(core.projects, sessionsOf(core.projects)).windows[7]; for (const g of GROUPS) assert.equal(sum(w.more[g]), w[g]);
  const days = overview({ core, daily: new Daily(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-days-'))) }, core.projects[0], { from: '2020-01-01' }).split;
  for (const k of ['steps', 'total', 'helpers', 'more', ...GROUPS]) assert.deepEqual(days[k], w[k], `the days say the same as the hours: ${k}`);
});

test('thinking is taken from the log when it says how much there was', async () => {
  const { s } = await build(({ row, step }) => { row({ type: 'user', message: { role: 'user', content: 'Hi' } }); step(9000, 500, [text('w'.repeat(35)), use('a', 'Bash', { command: 'y'.repeat(300) })], { output_tokens_details: { thinking_tokens: 321 } }); });
  adds(s); const o = detailOf(s)[0].output; assert.equal(o.thinking, 321); assert.equal(o.words + o.tools, 179); assert.ok(o.tools > o.words);
});

test('after a conversation is shortened, only its summary is left', async () => {
  const { s } = await build(({ row, step, result, shorten }) => {
    row({ type: 'user', message: { role: 'user', content: 'Go' } }); step(9000, 50, [use('a', 'Read', { file_path: 'x' })]); result('a', 'c'.repeat(35000)); step(10100, 50, [text('ok')]);
    shorten(9000); row({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 's'.repeat(3500) } }); step(1000, 40, [text('on')]); row({ type: 'user', message: { role: 'user', content: 'more' } }); step(60, 40, [text('ok')]);
  });
  adds(s); const d = detailOf(s); assert.deepEqual(Object.keys(d[2].reread), []); assert.ok(d[2].newInput.summary > 900); assert.equal(d[3].reread.code, undefined); assert.ok(d[3].reread.summary > 900);
});

test('what Claude Code adds in between has rows of its own', async () => {
  const { s } = await build(({ row, step, result }) => {
    row({ type: 'user', message: { role: 'user', content: 'Go' } }); step(9000, 50, [use('a', 'Bash', { command: 'x' })]); result('a', 'c'.repeat(2300));
    row({ type: 'attachment', attachment: { type: 'skill_listing', names: ['a'], content: 'x'.repeat(3000) } }); row({ type: 'attachment', attachment: { type: 'file', filename: '/a/b.md', content: { type: 'text', file: { filePath: '/a/b.md', content: 'f'.repeat(1150) } } } });
    row({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'q'.repeat(350) } }); row({ type: 'attachment', attachment: { type: 'prompt_snapshot', content: 'n'.repeat(90000) } });
    step(2750, 50, [use('b', 'Bash', { command: 'x' })]); result('b', 'c'.repeat(2300)); row({ type: 'attachment', attachment: { type: 'skill_listing', names: ['a'], content: 'x'.repeat(30000) } }); step(1150, 40, [text('ok')]);
  });
  adds(s); const d = detailOf(s); assert.deepEqual(d[1].newInput, { code: 1000, messages: 100, attached: 500, loaded: 1000, other: 100 });
  assert.deepEqual(d[2].newInput, { code: 1000, loaded: 100 }, 'a list that can’t have been sent whole takes only the room that is left'); assert.equal(d[2].reread.attached, 500);
});

test('every small row has a color of its own inside its part', () => {
  const view = fs.readFileSync(path.join(__dirname, '../src/core/page/view.js'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '../src/core/look/look.css'), 'utf8');
  const PIECES = new Function(`${view.slice(view.indexOf('const HELD'), view.indexOf('const PIECES_NOTE'))} return PIECES;`)(), colorOf = {};
  for (const [, names, color] of css.matchAll(/((?:\.in-\w+(?:, )?)+) \{ background: (var\(--in-\w+\)); \}/g)) for (const n of names.split(', ')) colorOf[n.slice(4)] = color;
  assert.deepEqual(Object.keys(PIECES).sort(), [...GROUPS].sort());
  for (const g of GROUPS) { const l = Object.keys(PIECES[g]).map(k => { assert.ok(colorOf[k], `${g}: ${k} has no color`); return colorOf[k]; }); assert.equal(new Set(l).size, l.length, `two rows of ${g} have the same color`); }
});

test('a bar in a run shows the same small rows as the list of its step', () => {
  const view = fs.readFileSync(path.join(__dirname, '../src/core/page/view.js'), 'utf8'), cut = n => { const i = view.indexOf(`function ${n}(`); return view.slice(i, view.indexOf('\n}', i) + 2); };
  const { piecesOf, inOrder } = new Function(`${cut('piecesOf')} ${cut('inOrder')} return { piecesOf, inOrder };`)();
  const one = { more: { startup: { own: 90, skills: 10 }, reread: {}, newInput: { messages: 5 }, output: {} } };
  assert.deepEqual(inOrder([one])(one, 'reread'), [], 'the first step of a session reads nothing again'); assert.deepEqual(inOrder([{}])({}, 'startup'), []);
  const a = { more: { reread: { code: 100, apps: 50, web: 40, agents: 30, hooks: 20, loaded: 10 } } }, b = { more: { reread: { loaded: 60, web: 50, messages: 40, other: 9 } } }, f = inOrder([a, b]), by = l => Object.fromEntries(l);
  for (const s of [a, b]) assert.deepEqual(by(f(s, 'reread')), by(piecesOf(s, 'reread')));
  assert.deepEqual(f(a, 'reread').map(x => x[0]), ['other', 'hooks', 'agents', 'apps', 'web', 'code']); assert.deepEqual(f(b, 'reread').map(x => x[0]), ['other', 'messages', 'loaded', 'web']);
});
