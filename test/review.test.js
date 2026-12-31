'use strict';
// What a first-time user stumbled over in the look and flow review.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Core } = require('../src/core/index'), { Daily, day, dayBefore } = require('../src/core/daily'), { overview } = require('../src/core/overview'), { Tools } = require('../src/core/tools'), { Suggest } = require('../src/core/suggest'), { numbers } = require('../src/core/share'), { audit } = require('../src/core/report'), { main } = require('../src/core/cli'), page = require('../src/core/page');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, read = f => fs.readFileSync(f, 'utf8');
const OWN = '<command-message>stats-page</command-message>\n<command-name>/tokens-on-trial:stats-page</command-name>\n<command-args></command-args>';

// sessions: [name, days ago, [[message, tokens written], ...], what loaded]
async function setup({ files = {}, personal = {}, sessions = [['one', 0, [['hi', 100]]]], before = 36e5 } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-review-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), home = path.join(base, 'tot'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [f, t] of Object.entries(files)) put(path.join(root, f), t); for (const [f, t] of Object.entries(personal)) put(path.join(dir, f), t);
  for (const [name, ago, says, opening = []] of sessions) {
    let t = Date.now() - ago * 864e5 - before, n = 0, ctx = 0; const rows = [], add = o => rows.push({ cwd: root, timestamp: new Date(t).toISOString(), ...o });
    opening.forEach(attachment => add({ type: 'attachment', attachment }));
    for (const [text, out, wait = 0] of says) {
      t += 60e3 + wait * 864e5; add({ type: 'user', promptId: `${name}${++n}`, message: { role: 'user', content: text } }); t += 1000; const w = n > 1 ? 500 : 20000;
      add({ type: 'assistant', message: { id: `${name}-${n}`, model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: ctx, cache_creation_input_tokens: w, output_tokens: out }, content: [{ type: 'text', text: 'ok' }] } }); ctx += w;
    }
    put(path.join(dir, 'projects', 'shop', name + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
  const core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home); await core.load();
  const x = { base, root, dir, home, core, daily, p: core.projects[0], tools: new Tools({ core, daily }), suggest: new Suggest({ core, daily }) };
  x.cli = async (...a) => { const o = []; await main(a.includes('--project') ? a : [...a, '--project', root], { dir, historyDir: path.join(home, 'history'), print: s => o.push(s) }); return JSON.parse(o[o.length - 1]); };
  return x;
}
const change = (x, info, file = path.join(x.root, 'CLAUDE.md')) => { const before = read(file); return x.core.history.apply([{ path: file, before, after: before + 'x\n' }], { tool: 'claude-code', project: x.p.key, tokens: 5, titles: ['Cut a'], ...info }).id; };

test('opening the page doesn’t replace the run you came to see', async () => {
  const x = await setup({ sessions: [['one', 0, [['Fix the search page', 777], [OWN, 11]]]] }), r = page.report(x, '').session.runs;
  assert.equal(r[0].text, 'Fix the search page'); assert.equal(r.length, 2, 'the command is still listed, because it used tokens'); assert.match(r[1].text, /^\/tokens-on-trial:stats-page/);
  assert.equal(overview(x, x.p).lastRun, r[0].total); const d = numbers(x.core, x.daily).runs; assert.equal(d[0].total, r[0].total); assert.equal(d.length, 2);
});
test('a new session that holds only the page’s command isn’t taken for the latest one', async () => {
  const x = await setup({ sessions: [['real', 0.5, [['Fix the search page', 777]]], ['opened', 0, [[OWN, 11]]]] }), s = page.report(x, '').session;
  assert.equal(s.id, 'real'); assert.equal(overview(x, x.p).lastRun, s.runs[0].total); assert.equal(numbers(x.core, x.daily).runs[0].total, s.runs[0].total);
  assert.equal(page.report(x, 'opened').session.id, 'opened', 'it can still be picked');
  const only = await setup({ sessions: [['opened', 0, [[OWN, 11]]]] }); assert.equal(page.report(only, '').session.runs.length, 1, 'with nothing else, it’s shown');
});

const TICKETS = '# Tickets\n\n## APP-1 Search\n\nStatus: in progress\n\n## APP-2 Print\n\nStatus: done\n\n## APP-3 Share\n\nStatus: backlog\n';
test('sorting tickets also changes the line that sends Claude to the old file', async () => {
  const md = '# Shop\n\n- Read docs/TICKETS.md before you start.\n- `node scripts/count.js docs/TICKETS.md` counts them.\n- See old/TICKETS.md for 2024.\n';
  const x = await setup({ files: { 'docs/TICKETS.md': TICKETS, 'scripts/count.js': 'read("TICKETS.md")', 'CLAUDE.md': md, '.claude/rules/work.md': 'Pick work from TICKETS.md.\n' } }), id = x.tools.list(x.p).tickets.files[0].id, p = x.tools.previewSort(x.p, id, {});
  assert.deepEqual(p.readers.map(f => f.replace(/\\/g, '/')), ['scripts/count.js']);
  const rows = p.files.find(f => f.file === 'CLAUDE.md').rows.filter(Boolean); assert.ok(rows.some(r => r[0] === '-' && r[1].includes('Read docs/TICKETS.md'))); assert.ok(rows.some(r => r[0] === '+' && r[1].includes('Read tickets/current.md before')));
  const h = x.tools.applySort(x.p, id, {}, p.code), now = read(path.join(x.root, 'CLAUDE.md'));
  assert.match(now, /- Read tickets\/current\.md before you start\./); assert.match(now, /node scripts\/count\.js docs\/TICKETS\.md/, 'a line about the script stays'); assert.match(now, /See old\/TICKETS\.md/, 'another file stays'); assert.match(now, /search `tickets\/index\.md`/);
  assert.equal(read(path.join(x.root, '.claude/rules/work.md')), 'Pick work from tickets/current.md.\n'); assert.equal(read(path.join(x.root, 'docs/TICKETS.md')), TICKETS);
  x.core.history.undo(h); assert.equal(read(path.join(x.root, 'CLAUDE.md')), md);
});

const tools = [{ type: 'deferred_tools_delta', addedNames: ['mcp__maps__find'], addedLines: ['x'.repeat(4000)] }];
test('a connector that was just switched off isn’t offered again', async () => {
  const x = await setup({ files: { '.mcp.json': '{"mcpServers":{"maps":{"command":"x"}}}' }, sessions: [0, 1, 2, 3, 4].map(i => ['s' + i, i, [['hi', 1]], tools]) }), maps = () => x.suggest.list(x.p).items.filter(t => t.kind === 'connector');
  const [t] = maps(); assert.ok(t); const p = x.suggest.preview(x.p, [t.id]); assert.equal(p.files.length, 1); x.suggest.apply(x.p, [t.id], p.code);
  assert.deepEqual(maps(), []); assert.throws(() => x.suggest.preview(x.p, [t.id]), /out of date/);
  assert.equal(x.tools.list(x.p).connectors[0].off, true); assert.equal((await x.cli('connectors')).connectors[0].alreadyOff, true);
});

test('a repeat says whether the Trim tab can cut it', async () => {
  const a = '- Never commit straight to the main branch, open a pull request instead.\n', b = '- Run every test before you say that something is finished.\n';
  const x = await setup({ files: { 'CLAUDE.md': a + '\n## More\n\n' + b, 'CLAUDE.local.md': b }, personal: { 'CLAUDE.md': a } }), r = x.tools.list(x.p).repeats.list;
  assert.deepEqual(r.map(v => [v.repeat.file, v.inTrim]).sort(), [['CLAUDE.local.md', true], [r.find(v => v.repeat.scope === 'personal').repeat.file, false]].sort());
});

test('a trial is only suggested for a trim it can test', async () => {
  const x = await setup({ files: { 'CLAUDE.md': 'a\n', 'docs/tickets.md': TICKETS } }), can = () => x.tools.list(x.p).trials.canTest;
  const f = x.tools.list(x.p).tickets.files[0].id; x.tools.applySort(x.p, f, {}, x.tools.previewSort(x.p, f, {}).code); x.tools.move(x.p, 'APP-1', 'finished'); change(x, { tokens: 0, titles: ['Ticket APP-9 moved to current'] }); assert.equal(can(), null);
  assert.ok((await x.cli('history')).slice(0, 2).every(h => h.tickets));
  put(path.join(x.dir, 'CLAUDE.md'), 'mine\n'); change(x, {}, path.join(x.dir, 'CLAUDE.md')); assert.equal(can(), null, 'both copies would load the same personal file');
  const id = change(x, {}); assert.equal(can().id, id);
  assert.deepEqual(overview(x, x.p).trims.map(t => t.what[0]), ['Cut a', 'Cut a'], 'sorted tickets aren’t a trim');
  assert.deepEqual(x.suggest.history().map(h => h.tickets), [false, false, true, true, true]);
});

test('the report and the page start with the same days', async () => { const x = await setup(); assert.equal((await x.cli('usage')).days, overview(x, x.p).days); });

test('a site page keeps 30 calendar days, not 30 busy ones', async () => {
  const x = await setup({ sessions: [0, 10, 29, 31, 60].map(i => ['s' + i, i, [['hi', 1]]]), before: 62e3 }), today = day(Date.now()), d = numbers(x.core, x.daily).days.map(v => v.day);
  assert.equal(d.length, 3); assert.ok(d.every(v => v > dayBefore(today, 30)));
});

test('a hidden skill keeps its own name in the startup list', async () => {
  const skill = n => `---\nname: ${n}\ndescription: Does ${n} things for the shop.\n---\n`, list = { type: 'skill_listing', names: ['draw', 'write', 'builtin'], content: '- draw: Does draw things\n- write: Does write things\n- builtin: Comes with it' };
  const x = await setup({ files: { '.claude/skills/draw/SKILL.md': skill('draw'), '.claude/skills/write/SKILL.md': skill('write') }, sessions: [['one', 0, [['hi', 1]], [list]]] });
  put(path.join(x.root, '.claude/settings.local.json'), '{"skillOverrides":{"draw":"user-invocable-only"}}');
  const i = audit(x.p, x.core.adapter.readSetup(x.dir, x.root)).items.filter(v => v.type === 'skills'), one = n => i.find(v => v.name === n);
  assert.match(one('Skill draw').scope, /hidden now/); assert.equal(one('Skill write').scope, undefined); assert.ok(one('Built-in and account skills (1)'));
});

test('helpers have one name', () => {
  for (const f of ['overview.js', 'report.js', 'page/view.js']) { const names = [...read(path.join(__dirname, '../src/core', f)).matchAll(/\['(?:agents|helpers)', '([^']+)'/g)].map(m => m[1]); assert.ok(names.length, f); names.forEach(n => assert.match(n, /helper agents/i, f)); }
});
test('the page has one name wherever it’s opened', () => { const t = f => /<title>(.*)<\/title>/.exec(read(path.join(__dirname, '../src/core', f)))[1]; assert.equal(t('share/index.html'), t('page/index.html')); });

test('the readme starts with how to install it and what to type first', () => {
  const t = read(path.join(__dirname, '../plugin/README.md')), at = s => { const i = t.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('## Install') < at('/tokens-on-trial:stats-page')); assert.ok(at('/tokens-on-trial:stats-page') < at('| Command |'));
});
test('the other commands point to the page', () => { for (const n of ['bloat-audit', 'trim-suggester', 'connector-check', 'duplicate-finder', 'usage-report', 'ticket-sorter', 'history-settings', 'undo']) assert.match(read(path.join(__dirname, `../plugin/skills/${n}/SKILL.md`)), /\/tokens-on-trial:stats-page/, n); });
test('the split shows edits to your own files before the new ones', async () => { const x = await setup({ files: { 'CLAUDE.md': '# Shop\n', 'TICKETS.md': TICKETS } }), f = x.tools.previewSort(x.p, x.tools.list(x.p).tickets.files[0].id, {}).files; assert.deepEqual(f.map(v => v.isNew), [false, false, true, true, true, true]); });

const skillText = n => `---\nname: ${n}\ndescription: Does ${n} things for the shop.\n---\nBody\n`;
test('a command can hide a skill and cut a section, with the edit shown first and undo', async () => {
  const md = '# Shop\n\n## Working rules\n\n- Never push to main.\n\n## Old history\n\n' + 'The shop opened in March with a small list of things to sell. '.repeat(5) + '\n';
  const x = await setup({ files: { 'CLAUDE.md': md, '.claude/skills/draw/SKILL.md': skillText('draw') }, sessions: [['one', 0, [['hi', 1]]]] }), file = path.join(x.root, 'CLAUDE.md');
  const l = await x.cli('cuts'), skill = l.skills.find(s => s.name === 'draw'), old = l.sections.find(s => s.title === 'Old history'), rules = l.sections.find(s => s.title === 'Working rules');
  assert.ok(skill && old && rules); assert.equal(old.file, 'CLAUDE.md'); assert.ok(old.tokens > 50); assert.equal(skill.enoughSessions, false, 'one session is too few to call it unused');
  const ids = skill.id + ',' + old.id, p = await x.cli('cuts', '--pick', ids); assert.equal(p.applied, false); assert.ok(p.code); assert.equal(read(file), md); assert.equal(p.rules.missing.length, 0);
  assert.equal((await x.cli('cuts', '--pick', rules.id)).rules.missing.length, 1, 'a rule that would go is named');
  await assert.rejects(x.cli('cuts', '--pick', ids, '--code', 'nope'), /different change/); assert.equal(read(file), md);
  const done = await x.cli('cuts', '--pick', ids, '--code', p.code); assert.equal(done.applied, true); assert.ok(!read(file).includes('Old history')); assert.match(read(file), /Never push to main/);
  assert.equal(JSON.parse(read(path.join(x.root, '.claude/settings.local.json'))).skillOverrides.draw, 'user-invocable-only');
  assert.deepEqual((await x.cli('history'))[0].what.sort(), ['Skill draw hidden from Claude', '“Old history” cut from CLAUDE.md'].sort());
  assert.deepEqual((await x.cli('cuts')).skills, []); await x.cli('undo', done.id); assert.equal(read(file), md); assert.equal((await x.cli('cuts')).skills.length, 1);
});
test('the cut list says so when a project has no sessions, and refuses unknown picks', async () => {
  const x = await setup(); await assert.rejects(x.cli('cuts', '--pick', 'zzz'), /out of date/);
  const empty = path.join(x.base, 'empty'); fs.mkdirSync(path.join(empty, '.git'), { recursive: true }); await assert.rejects(x.cli('cuts', '--project', empty, '--x', 'y'), /no sessions/i);
});
test('the command for it exists, and the bloat audit points to it', () => { const s = n => read(path.join(__dirname, `../plugin/skills/${n}/SKILL.md`)); assert.match(s('hide-or-cut'), /cuts --pick/); assert.match(s('bloat-audit'), /tokens-on-trial:hide-or-cut/); assert.match(read(path.join(__dirname, '../plugin/README.md')), /`hide-or-cut`/); });
