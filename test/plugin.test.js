'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const { main } = require('../src/core/cli'), tickets = require('../src/core/tickets'), { build, RULE } = require('./fixture');
const REPO = path.join(__dirname, '..');

// Runs one command the way a skill does, and returns its JSON and its text.
const setup = () => {
  const f = build(), at = { dir: f.claude, historyDir: path.join(f.base, 'tot', 'history') };
  const run = async (...a) => { const said = []; await main([...a, '--project', f.root], { ...at, exec: at.exec, machine: at.machine, print: s => said.push(s) }); const js = said.filter(s => /^[{[]/.test(s)).map(s => JSON.parse(s)); return { text: said.filter(s => !/^[{[]/.test(s)).join('\n'), json: js[js.length - 1], all: js }; };
  const put = (n, v) => { const p = path.join(f.base, n); fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); return p; };
  return { ...f, at, run, put, read: n => fs.readFileSync(path.join(f.root, n), 'utf8') };
};
const go = async (s, cmd) => { const shown = await s.run(...cmd); const code = shown.json.code; return { shown, done: await s.run(...cmd, '--code', code) }; };

test('the plugin holds the same core as the app', () => {
  const list = d => fs.readdirSync(d, { recursive: true }).map(String).filter(f => /\.\w+$/.test(f)).sort(), a = path.join(REPO, 'src/core'), b = path.join(REPO, 'plugin/scripts/core');
  assert.deepEqual(list(a), list(b));
  for (const f of list(a)) assert.equal(fs.readFileSync(path.join(a, f), 'utf8'), fs.readFileSync(path.join(b, f), 'utf8'), f + ': run npm run sync:plugin');
});

test('the plugin runs on its own, from another folder', () => {
  const s = setup(), away = path.join(s.base, 'installed'); fs.cpSync(path.join(REPO, 'plugin'), away, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(away, 'scripts', 'tot.js'), 'audit', '--json'], { cwd: s.root, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: s.claude, HOME: s.base, USERPROFILE: s.base } });
  assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).opening.tokens, 40010);
});

const addLog = (s, name, extra, t = Date.now()) => {
  const u = { input_tokens: 0, cache_read_input_tokens: 20000, cache_creation_input_tokens: 10000, output_tokens: 100 };
  const rows = [{ type: 'user', cwd: s.root, timestamp: new Date(t).toISOString(), message: { role: 'user', content: 'hi' } },
    { type: 'attachment', attachment: { type: 'skill_listing', names: ['draw-diagram', 'expo:router', 'expo:ui'], content: '- draw-diagram: ' + 'a'.repeat(400) + '\n- expo:router: ' + 'b'.repeat(800) + '\n- expo:ui: ' + 'c'.repeat(800) } },
    { type: 'attachment', attachment: { type: 'deferred_tools_delta', addedNames: ['mcp__Docs__find', 'mcp__Docs__read', 'mcp__Mail__send', 'CronList'], addedLines: ['mcp__Docs__find', 'mcp__Docs__read', 'mcp__Mail__send', 'CronList'] } },
    { type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: ['Docs'], addedBlocks: ['d'.repeat(4000)] } }, ...extra,
    { type: 'assistant', timestamp: new Date(t).toISOString(), message: { id: name + '-1', model: 'claude-opus-5-6', usage: u, content: [{ type: 'tool_use', id: name + 'u1', name: 'mcp__Mail__send', input: {} }] } },
    { type: 'assistant', timestamp: new Date(t).toISOString(), message: { id: name + '-1', model: 'claude-opus-5-6', usage: u, content: [{ type: 'tool_use', id: name + 'u1', name: 'mcp__Mail__send', input: {} }] } }];
  fs.writeFileSync(path.join(s.claude, 'projects', 'recipe-box', name + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
};

test('audit takes the opening from the newest session and splits it up', async () => {
  const s = setup(); addLog(s, 'new', [], Date.now() + 60000);
  const { json } = await s.run('audit');
  assert.equal(json.opening.tokens, 30000);
  assert.ok(json.items.find(i => i.name === 'Skills from the expo plugin (2)').tokens > 400);
  assert.ok(json.items.find(i => i.name === 'Connector Docs').tokens > 1000);
  assert.equal(json.groups.reduce((n, g) => n + g.tokens, 0), 30000);
});

test('connectors: counts each call once and says how to switch each one off', async () => {
  const s = setup(); addLog(s, 'new', []);
  fs.writeFileSync(path.join(s.root, '.mcp.json'), '{"mcpServers":{"Docs":{}}}');
  const { json } = await s.run('connectors'), by = Object.fromEntries(json.connectors.map(c => [c.name, c]));
  assert.equal(by.Mail.calls, 1); assert.equal(by.Docs.calls, 0); assert.deepEqual(by.Docs.toolNames, ['find', 'read']);
  assert.deepEqual(by.Docs.switchOff, { connectorsOff: ['Docs'] }); assert.match(by.Mail.switchOff, /\/mcp/);
});

test('switching a connector off is shown first, then made, then undone around later edits', async () => {
  const s = setup(); fs.writeFileSync(path.join(s.root, '.mcp.json'), '{"mcpServers":{"Docs":{},"Old":{}}}');
  const file = path.join(s.root, '.claude', 'settings.local.json'), plan = s.put('p.json', { connectorsOff: ['Docs'] });
  const { shown, done } = await go(s, ['apply', '--plan', plan]);
  assert.match(shown.text, /\+ .*Docs/); assert.deepEqual(JSON.parse(fs.readFileSync(file)), { disabledMcpjsonServers: ['Docs'] });
  fs.writeFileSync(file, '{"disabledMcpjsonServers":["Docs","Old"],"model":"opus"}');
  await s.run('undo', done.json.id);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { disabledMcpjsonServers: ['Old'], model: 'opus' });
  await assert.rejects(s.run('apply', '--plan', s.put('q.json', { connectorsOff: ['Mail'] })), /by hand/);
});

test('wording: nothing changes without the code, and undo is byte for byte', async () => {
  const s = setup(), was = s.read('CLAUDE.md'), old = 'Version 1 shipped in March with search, tags and a shopping list for each week.';
  const plan = s.put('p.json', { title: 'Shorter history', edits: [{ file: 'CLAUDE.md', old: '## Release history\n\n' + old, new: '## Release history\n\nVersion 1: March.' }] });
  const shown = await s.run('apply', '--plan', plan);
  assert.equal(s.read('CLAUDE.md'), was); assert.ok(shown.text.includes('- ' + old) && shown.text.includes('+ Version 1: March.')); assert.ok(shown.json.tokensSaved > 10);
  await assert.rejects(s.run('apply', '--plan', plan, '--code', 'nope'), /different change/);
  const done = await s.run('apply', '--plan', plan, '--code', shown.json.code);
  assert.ok(s.read('CLAUDE.md').includes('history\r\n\r\nVersion 1: March.\r\n'));
  await s.run('undo', done.json.id); assert.equal(s.read('CLAUDE.md'), was);
});

test('wording: refuses text that isn’t there, is there twice, or is out of bounds', async () => {
  const s = setup(), t = e => s.run('apply', '--plan', s.put('p.json', { edits: [e] }));
  await assert.rejects(t({ file: 'CLAUDE.md', old: 'nothing like this', new: '' }), /word for word/);
  await assert.rejects(t({ file: 'CLAUDE.md', old: RULE, new: '' }), /more than once/);
  await assert.rejects(t({ file: '../other.md', old: 'a', new: '' }), /outside this project/);
  fs.mkdirSync(path.join(s.claude, 'plugins')); fs.writeFileSync(path.join(s.claude, 'plugins', 'a.md'), 'abc');
  await assert.rejects(t({ file: path.join(s.claude, 'plugins', 'a.md'), old: 'abc', new: '' }), /installed plugin/);
});

test('duplicates come with an edit that removes only the second copy', async () => {
  const s = setup(), { json } = await s.run('duplicates');
  assert.equal(json.wordForWord.length, 2);
  await go(s, ['apply', '--plan', s.put('p.json', { edits: json.wordForWord.map(d => d.edit) })]);
  const t = s.read('CLAUDE.md'); assert.equal(t.split(RULE).length - 1, 2); assert.ok(t.indexOf(RULE) < t.indexOf('## Release'));
});

test('usage compares periods and adds up what trims saved', async () => {
  const s = setup(), plan = s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: 'Version 1 shipped in March with search, tags and a shopping list for each week.', new: 'V1.' }] });
  const { done } = await go(s, ['apply', '--plan', plan]); addLog(s, 'later', [], Date.now() + 1000);
  await new Promise(r => setTimeout(r, 1100));
  const { json } = await s.run('usage', '--days', '5');
  assert.equal(json.now.sessions, 4); assert.equal(json.before.sessions, 2);
  assert.equal(json.now.tokens, json.now.startup + json.now.reread + json.now.newInput + json.now.output);
  assert.equal(json.trims[0].startsSince, 1); assert.equal(json.trims[0].savedSoFar, done.json.tokensSaved); assert.equal(json.trims[0].openingBefore, 40010); assert.equal(json.trims[0].openingAfter, 30000);
});

const HOMEFILE = s => path.join(s.base, 'tot', 'daily-usage.json');
const logs = s => path.join(s.claude, 'projects', 'recipe-box');

test('daily summary: use outlives the logs, and trims keep adding up', async () => {
  const s = setup(), plan = s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: '## Reminders', new: '## R' }] });
  const { done } = await go(s, ['apply', '--plan', plan]), rec = path.join(s.at.historyDir, done.json.id, 'record.json');
  const r = JSON.parse(fs.readFileSync(rec)); r.at = new Date(Date.now() - 5 * 864e5).toISOString(); fs.writeFileSync(rec, JSON.stringify(r));
  await s.run('record'); const before = (await s.run('usage', '--days', '30')).json;
  assert.equal(before.now.sessions, 6); assert.equal(before.trims[0].startsSince, 3);
  for (const f of fs.readdirSync(logs(s))) fs.rmSync(path.join(logs(s), f));
  addLog(s, 'fresh', []);
  const after = (await s.run('usage', '--days', '30')).json;
  assert.ok(after.now.sessions === 7 && after.firstDay === before.firstDay && after.logsStart > before.logsStart);
  assert.equal(after.trims[0].openingBefore, 40010); assert.ok(after.trims[0].startsSince >= 3);
});

test('daily summary: holds only numbers, dates and the project folder', async () => {
  const s = setup(); addLog(s, 'new', [{ type: 'user', message: { role: 'user', content: 'my private words <command-name>/secret-skill</command-name>' } }]);
  assert.equal((await s.run('record')).text, '');
  const t = fs.readFileSync(HOMEFILE(s), 'utf8'), p = Object.values(JSON.parse(t).projects)[0];
  assert.ok(!/private|secret|Docs|draw-diagram/.test(t)); assert.deepEqual(Object.keys(p), ['name', 'days', 'logs', 'rest', 'old']);
  for (const days of [p.days, p.rest, ...Object.values(p.logs).map(l => l.days)]) assert.ok(Object.values(days).flat().every(n => typeof n === 'number'));
  // Each log goes by a short code that says nothing about it.
  for (const [code, l] of Object.entries(p.logs)) { assert.match(code, /^[0-9a-f]{16}$/); assert.ok(Object.keys(l).every(k => ['size', 'at', 'to', 'first', 'from', 'of', 'days'].includes(k))); }
});

test('daily summary: runs at most twice a day, and sets a damaged file aside', async () => {
  const s = setup(); await s.run('record'); const was = fs.readFileSync(HOMEFILE(s), 'utf8');
  addLog(s, 'more', []); await s.run('record'); assert.equal(fs.readFileSync(HOMEFILE(s), 'utf8'), was);
  fs.writeFileSync(HOMEFILE(s), '{oops'); await s.run('record');
  assert.ok(JSON.parse(fs.readFileSync(HOMEFILE(s))).projects); assert.equal(fs.readdirSync(path.join(s.base, 'tot')).filter(f => f.includes('damaged')).length, 1);
});

test('daily summary: the setting shows sizes, and asks before it deletes days', async () => {
  const s = setup(); await s.run('record');
  const now = (await s.run('summary')).json; assert.equal(now.keepsDays, 365); assert.equal(now.daysSaved, 6); assert.ok(now.choices.every(c => /MB$/.test(c.size)));
  const less = (await s.run('summary', '--keep', '5')).json; assert.equal(less.changed, false); assert.equal(less.wouldDelete, 3); assert.equal((await s.run('summary')).json.daysSaved, 6);
  await s.run('summary', '--keep', '5', '--code', less.code); const kept = (await s.run('summary')).json; assert.deepEqual([kept.keepsDays, kept.daysSaved], [5, 3]);
  await s.run('summary', '--keep', '0'); const was = fs.readFileSync(HOMEFILE(s), 'utf8'); await s.run('usage'); await s.run('record'); assert.equal(fs.readFileSync(HOMEFILE(s), 'utf8'), was);
  await assert.rejects(s.run('summary', '--keep', 'lots'), /whole number/);
});

test('schedule: is shown first, runs from its own copy, and can be removed', async () => {
  const s = setup(), calls = [], home = path.join(s.base, 'tot'); s.at.machine = { user: s.base }; s.at.exec = (...c) => { calls.push(c.flat().join(' ')); return { status: 0 }; };
  await assert.rejects(s.run('summary', '--at', '9pm'), /24-hour/);
  const first = (await s.run('summary', '--at', '21:00')).json; assert.equal(first.changed, false); assert.equal(calls.length, 0); assert.ok(!fs.existsSync(path.join(home, 'collector')));
  await s.run('summary', '--at', '21:00', '--code', first.code); assert.ok(calls.length); assert.equal((await s.run('summary')).json.collectAt, '21:00');
  const r = spawnSync(process.execPath, [path.join(home, 'collector', 'tot.js'), 'record'], { encoding: 'utf8', env: { ...process.env, HOME: path.join(s.base, 'nobody'), USERPROFILE: path.join(s.base, 'nobody'), CLAUDE_CONFIG_DIR: s.claude } });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ''); assert.ok(fs.existsSync(path.join(s.base, 'nobody', '.tokens-on-trial', 'daily-usage.json')));
  await s.run('summary', '--at', 'off'); assert.ok(!fs.existsSync(path.join(home, 'collector'))); assert.equal((await s.run('summary')).json.collectAt, null);
});

test('schedule: a refused job leaves nothing behind', async () => {
  const s = setup(); s.at.machine = { user: s.base }; s.at.exec = () => ({ status: 1, stderr: 'Access is denied.' });
  const first = (await s.run('summary', '--at', '7:05')).json; await assert.rejects(s.run('summary', '--at', '7:05', '--code', first.code), /Access is denied/);
  assert.ok(!fs.existsSync(path.join(s.base, 'tot', 'collector'))); assert.equal((await s.run('summary')).json.collectAt, null);
});

test('schedule: a missed time is caught up, once', () => {
  const { lastRun, job } = require('../src/core/schedule'), { Daily } = require('../src/core/daily'), at = (d, h) => new Date(2026, 5, d, h).getTime();
  assert.equal(lastRun('21:00', at(10, 22)), at(10, 21)); assert.equal(lastRun('21:00', at(10, 9)), at(9, 21));
  const d = new Daily(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-'))); d.set({ collectAt: '21:00' }); d.write({ saved: at(9, 20), projects: {} });
  assert.equal(d.due(at(9, 20.5)), false); assert.equal(d.due(at(10, 9)), true); d.write({ saved: at(10, 9), projects: {} }); assert.equal(d.due(at(10, 12)), false); assert.equal(d.due(at(10, 21)), true);
  const w = job('21:00', { platform: 'win32', home: 'C:\\Users\\A & B\\.tokens-on-trial', node: 'C:\\Program Files\\nodejs\\node.exe', account: 'PC\\A & B' });
  assert.ok(w.files[0].text.includes('<Arguments>&#34;C:\\Users\\A &#38; B\\.tokens-on-trial\\collector\\tot.js&#34; record</Arguments>') && w.files[0].text.includes('<StartWhenAvailable>true'));
});

test('a trim put back by hand is no longer offered by undo', async () => {
  const s = setup(), { done } = await go(s, ['apply', '--plan', s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: '## Reminders', new: '## Notes' }] })]);
  fs.appendFileSync(path.join(s.root, 'CLAUDE.md'), 'later\r\n'); assert.equal((await s.run('undo', done.json.id)).json.leftAlone.length, 1);
  await go(s, ['apply', '--plan', s.put('q.json', { putsBack: done.json.id, edits: [{ file: 'CLAUDE.md', old: '## Notes', new: '## Reminders' }] })]);
  assert.ok((await s.run('history')).json.every(h => h.undone));
});

const LIST = ['# Tickets', '', 'Every ticket needs a test.', '', '# Layer 1', '', '## APP-1 Login', '', '- [x] a', '- [x] b', '', '## APP-2 Search', '', '```', '## APP-9 not a ticket', '```', '- [x] a', '- [ ] b', '', '# Layer 2', '', 'Do these last.', '', '## APP-3 Export', '', '**Status:** In progress', '', '## APP-4 Themes', 'last line'].join('\r\n');

test('tickets: scan, split, show, move, check and undo', async () => {
  const s = setup(), file = path.join(s.root, 'tickets.md'); fs.writeFileSync(file, LIST);
  const scan = (await s.run('tickets', 'scan', 'tickets.md')).json;
  assert.deepEqual(scan.list.map(t => [t[0], t[2]]), [['APP-1', 'finished'], ['APP-2', 'unclear'], ['APP-3', 'current'], ['APP-4', 'backlog']]);
  const plan = s.put('p.json', { file: 'tickets.md', states: { 'APP-1': 'finished', 'APP-3': 'current' }, rest: 'backlog', unclear: ['APP-2'], edits: [{ file: 'CLAUDE.local.md', old: '- Run', new: '- Tickets: read tickets/current.md.\n- Run' }] });
  const { shown, done } = await go(s, ['tickets', 'split', '--plan', plan]);
  assert.deepEqual(shown.all[0].perFile['backlog.md'].tickets, 2); assert.match(shown.all[0].editsDiff[0], /\+ - Tickets/);
  assert.match(done.all[1].checked, /exactly one file/);
  assert.ok(s.read('tickets/current.md').startsWith('# Tickets\r\n\r\nEvery ticket needs a test.') && s.read('tickets/current.md').includes('Do these last.'));
  assert.ok(s.read('tickets/index.md').includes('| APP-2 Search | backlog.md | state unclear |') && s.read('tickets.md').includes('tickets/index.md'));
  assert.equal([1, 2].filter(n => s.read('tickets/backlog.md').includes('# Layer ' + n)).length, 2); assert.ok(!s.read('tickets/current.md').includes('Layer 1'));
  assert.ok((await s.run('tickets', 'show', 'app-2')).text.includes('## APP-9 not a ticket'));
  await s.run('tickets', 'move', 'APP-3', 'finished');
  const c = (await s.run('tickets', 'check')).json; assert.deepEqual([c.ok, c.counts], [true, { current: 0, backlog: 2, finished: 2 }]);
  fs.appendFileSync(path.join(s.root, 'tickets/current.md'), '\n## APP-4 Themes\n'); assert.equal((await s.run('tickets', 'check')).json.ok, false);
  const last = (await s.run('history')).json[0]; await assert.rejects(s.run('undo', 'x')); await s.run('undo', last.id);
  assert.ok(!s.read('tickets/finished.md').includes('APP-3'));
  const u = (await s.run('undo', done.all[0].id)).json; assert.equal(s.read('tickets.md'), LIST); assert.equal(u.leftAlone.length, 1);
});

test('tickets: a lost or altered ticket is caught, and existing files are never overwritten', async () => {
  const st = { 'APP-1': 'finished', 'APP-2': 'backlog', 'APP-3': 'current', 'APP-4': 'backlog' }, out = tickets.split(LIST, st);
  assert.deepEqual(tickets.compare(LIST, out), []);
  assert.match(tickets.compare(LIST, { ...out, finished: '# x' }).join(), /APP-1 is missing/);
  assert.match(tickets.compare(LIST, { ...out, backlog: out.backlog.replace('- [ ] b', '- [x] b') }).join(), /APP-2/);
  assert.match(tickets.compare(LIST, { ...out, current: out.current + out.finished }).join(), /more than once/);
  assert.throws(() => tickets.split(LIST, { 'APP-1': 'finished' }), /No place was given for: APP-2/);
  const s = setup(); fs.writeFileSync(path.join(s.root, 'list.md'), LIST); fs.mkdirSync(path.join(s.root, 'tickets')); fs.writeFileSync(path.join(s.root, 'tickets/index.md'), 'mine');
  await assert.rejects(s.run('tickets', 'split', '--plan', s.put('p.json', { file: 'list.md', states: {}, rest: 'backlog' })), /already there/);
});

// A stand-in for the claude command: it does the job only if the rule is still in CLAUDE.md.
const fake = (s, body) => { const f = path.join(s.base, 'claude'); fs.writeFileSync(f, `#!${process.execPath}\n${body}`, { mode: 0o755 }); process.env.TOT_CLAUDE = f; };

test('trial: compares both versions on copies, hides which is which, and cleans up', { skip: process.platform === 'win32' }, async () => {
  const s = setup(); fs.writeFileSync(path.join(s.root, '.env'), 'SECRET=1');
  const { done } = await go(s, ['apply', '--plan', s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: 'Version 1 shipped in March with search, tags and a shopping list for each week.', new: 'Old news.' }] })]);
  fake(s, `const fs=require('fs');let p='';process.stdin.on('data',d=>p+=d).on('end',()=>{const t=fs.readFileSync('CLAUDE.md','utf8');if(fs.existsSync('.env'))process.exit(1);fs.writeFileSync('out.txt',t.includes('March')?'March':'unknown');console.log(JSON.stringify({type:'result',is_error:false,result:'did '+p,total_cost_usd:0.01,num_turns:1}))})`);
  const tasks = s.put('t.json', { tasks: [{ id: 'when', prompt: 'when did it ship', checks: [{ name: 'says March', run: 'grep -q March out.txt' }, { name: 'plain words', look: 'is it plain?' }] }] });
  const before = s.read('CLAUDE.md'), first = (await s.run('trial', 'start', '--change', done.json.id, '--tasks', tasks)).json;
  assert.equal(first.started, false); assert.equal(first.cost.sessions, 6);
  const st = (await s.run('trial', 'start', '--change', done.json.id, '--tasks', tasks, '--code', first.code)).json;
  assert.equal(st.stopped, null); assert.equal(st.finished, 6); assert.equal(st.toScore.length, 6);
  assert.match(fs.readFileSync(path.join(st.dir, 'results/run-01/changes.diff'), 'utf8'), /out\.txt/);
  await assert.rejects(s.run('trial', 'reveal', st.dir), /Score every check/);
  const scores = s.put('s.json', Object.fromEntries(st.toScore.map(c => [c.run, { [c.check]: true }])));
  const r = (await s.run('trial', 'reveal', st.dir, '--scores', scores)).json;
  assert.equal(r.verdict, 'the trimmed version did worse'); assert.deepEqual(r.fullPasses, { old: 3, new: 0 });
  assert.ok(!fs.existsSync(path.join(st.dir, 'copies')) && s.read('CLAUDE.md') === before && !fs.existsSync(path.join(s.root, 'out.txt')));
});

test('trial: says it can’t tell when no run passes', { skip: process.platform === 'win32' }, async () => {
  const s = setup(); await go(s, ['apply', '--plan', s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: '## Reminders', new: '## Notes' }] })]);
  fake(s, `console.log(JSON.stringify({type:'result',is_error:false,result:'no'}))`);
  const tasks = s.put('t.json', { runs: 1, tasks: [{ id: 'a', prompt: 'x', checks: [{ name: 'y', run: 'exit 1' }] }] }), first = (await s.run('trial', 'start', '--tasks', tasks)).json;
  const st = (await s.run('trial', 'start', '--tasks', tasks, '--code', first.code)).json;
  assert.match((await s.run('trial', 'reveal', st.dir)).json.verdict, /no run passed/);
});

test('trial: stops at the first failed run and says why', { skip: process.platform === 'win32' }, async () => {
  const s = setup(); await go(s, ['apply', '--plan', s.put('p.json', { edits: [{ file: 'CLAUDE.md', old: '## Reminders', new: '## Notes' }] })]);
  fake(s, `console.log(JSON.stringify({type:'result',is_error:true,result:'Not logged in · Please run /login'}))`);
  const tasks = s.put('t.json', { runs: 1, tasks: [{ id: 'a', prompt: 'x', checks: [{ name: 'y' }] }] }), first = (await s.run('trial', 'start', '--tasks', tasks)).json;
  const st = (await s.run('trial', 'start', '--tasks', tasks, '--code', first.code)).json;
  assert.match(st.stopped, /Not logged in/); assert.equal(st.finished, 0);
});

test('a trim counts at startup only for text that loads at startup', async () => {
  const s = setup(), file = '.claude/skills/import-recipes/SKILL.md', body = 'Long body text. '.repeat(100).trim();
  fs.writeFileSync(path.join(s.root, file), `---\nname: import-recipes\ndescription: Imports recipes from a web page into the right format, with units converted.\n---\n${body}\n`);
  const plan = (o, n) => s.put('p.json', { edits: [{ file, old: o, new: n }] });
  const b = (await s.run('apply', '--plan', plan(body, 'Short.'))).json; assert.equal(b.tokensSaved, 0); assert.ok(b.tokensSavedWhenRead > 380);
  const d = (await s.run('apply', '--plan', plan(' from a web page into the right format, with units converted', ''))).json; assert.equal(d.tokensSaved, 20); assert.equal(d.tokensSavedWhenRead, undefined);
  const off = (await s.run('apply', '--plan', plan('name: import-recipes\n', 'name: import-recipes\ndisable-model-invocation: true\n'))).json; assert.ok(off.tokensSaved > 15);
  // The same goes for what usage reports later.
  await go(s, ['apply', '--plan', plan(body, 'Short.')]); assert.equal((await s.run('usage')).json.trims[0].savedPerStart, 0);
});

test('audit lists files above the project, Claude’s memory, and plain hook output', async () => {
  const s = setup(), memory = path.join(s.claude, 'projects', 'recipe-box', 'memory', 'MEMORY.md');
  fs.writeFileSync(path.join(s.base, 'CLAUDE.md'), 'Above rule. '.repeat(20)); fs.mkdirSync(path.dirname(memory), { recursive: true }); fs.writeFileSync(memory, 'x');
  const before = (await s.run('audit')).json;
  addLog(s, 'new', [{ type: 'attachment', attachment: { type: 'instructions', files: [{ path: memory, content: 'm'.repeat(800) }, { path: path.join(s.root, 'CLAUDE.md'), content: 'counted already' }, { path: '/gone/CLAUDE.md', content: 'g'.repeat(800) }] } },
    { type: 'attachment', attachment: { type: 'hook_success', hookEvent: 'SessionStart', hookName: 'SessionStart:startup', content: 'h'.repeat(400) } },
    { type: 'attachment', attachment: { type: 'hook_success', hookEvent: 'SessionStart', content: '', stdout: '{"hookSpecificOutput":{}}' } }], Date.now() + 60000);
  const { json } = await s.run('audit'), find = (j, t) => j.items.filter(i => i.name.includes(t) || (i.scope || '').includes(t));
  assert.equal(find(before, 'above')[0].tokens, 69); assert.equal(find(json, 'memory')[0].tokens, 229);
  assert.equal(json.items.filter(i => i.name === 'CLAUDE.md').length, 1); assert.equal(find(json, 'gone').length, 0);
  const plain = json.groups.find(g => g.name === 'Text added by hooks').tokens; assert.ok(plain >= 100);
  assert.equal(json.groups.reduce((n, g) => n + g.tokens, 0), json.opening.tokens);
});
