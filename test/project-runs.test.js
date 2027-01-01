'use strict';
// Work that a project in the Claude app does on this computer is counted and
// marked, but it isn't the person's own last run.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), page = require('../src/core/page'), { log } = require('../src/core/log');

const WAKE = '<wake reason="mention"><project id="p"><message trigger="true" from="human">Tidy up</message></project></wake>';
function build(sessions) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-proj-')), dir = path.join(base, '.claude'), home = path.join(base, 'tot'), t0 = Date.now() - 36e5, cwd = path.join(base, 'shop');
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true }); fs.mkdirSync(path.join(dir, 'projects', 'shop'), { recursive: true });
  for (const [name, at, text, more = {}, stop = 'end_turn'] of sessions) {
    const row = (s, r) => JSON.stringify({ cwd, timestamp: new Date(t0 + s * 1000).toISOString(), ...more, ...r });
    fs.writeFileSync(path.join(dir, 'projects', 'shop', name + '.jsonl'), [row(at, { type: 'user', message: { role: 'user', content: text } }), row(at + 1, { type: 'assistant', message: { id: name, model: 'claude-opus-5-6', stop_reason: stop, usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000, output_tokens: 10 }, content: [{ type: 'text', text: 'ok' }] } })].join('\n') + '\n');
  }
  return { core: new Core({ dir, historyDir: path.join(home, 'history') }), daily: new Daily(home) };
}
const marked = { projectsSession: true };

test('the last run is the person’s own, and a project’s newer work is mentioned and counted', async () => {
  const s = build([['mine', 0, 'Fix the cart'], ['theirs', 100, WAKE, marked]]); await s.core.load(); const d = page.report(s, ''), l = page.sessionList(s.core, '');
  assert.equal(d.session.id, 'mine'); assert.equal(d.session.byProject, false); assert.equal(d.session.sum.all, 2020); assert.equal(d.session.sum.byProject, true);
  assert.equal(d.newer.working, false); assert.equal(d.newer.last, l[0].last);
  assert.deepEqual(l.map(x => [x.id, x.byProject]), [['theirs', true], ['mine', false]]);
  assert.deepEqual(log(s, 9).list.map(r => [r.name, r.byProject]), [['Tidy up', true], ['Fix the cart', false]]);
  const picked = page.report(s, 'theirs'); assert.equal(picked.session.byProject, true); assert.equal(picked.newer, undefined);
});

test('either sign is enough, and words about a wake aren’t one', async () => {
  const s = build([['mark', 0, 'Plain words', marked], ['words', 10, WAKE], ['typed', 20, 'What does <wake> mean?'], ['no', 30, 'Hello', { projectsSession: false }]]); await s.core.load();
  assert.deepEqual(page.sessionList(s.core, '').map(x => [x.id, x.byProject]), [['no', false], ['typed', false], ['words', true], ['mark', true]]);
});

test('project work is shown when there is nothing else, and older project work isn’t mentioned', async () => {
  const only = build([['theirs', 0, WAKE, marked]]); await only.core.load(); assert.equal(page.report(only, '').session.id, 'theirs');
  const s = build([['theirs', 0, WAKE, marked], ['mine', 100, 'Hi']]); await s.core.load(); assert.equal(page.report(s, '').newer, undefined);
  const busy = build([['mine', 0, 'Hi'], ['theirs', 3500, WAKE, marked, 'tool_use']]); await busy.core.load(); assert.equal(page.report(busy, '').newer.working, true);
});

test('a session of the person’s own from over a day before doesn’t hide newer project work', async () => {
  const s = build([['mine', -90000, 'Long ago'], ['theirs', 100, WAKE, marked]]); await s.core.load(); const d = page.report(s, '');
  assert.equal(d.session.id, 'theirs'); assert.equal(d.newer, undefined); assert.equal(d.ownLast, page.sessionList(s.core, '')[1].last);
  const opened = build([['mine', -90000, 'Long ago'], ['opened', 50, '<command-name>/tokens-on-trial:stats-page</command-name>'], ['theirs', 100, WAKE, marked]]); await opened.core.load(); const o = page.report(opened, '');
  assert.equal(o.ownLast, page.sessionList(opened.core, '').find(x => x.id === 'mine').last, 'only opening the stats page isn’t work of their own');
  const near = build([['mine', -80000, 'Yesterday'], ['theirs', 100, WAKE, marked]]); await near.core.load(); assert.equal(page.report(near, '').session.id, 'mine');
});
