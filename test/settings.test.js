'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), { Tools } = require('../src/core/tools'), { main } = require('../src/core/cli'), { build } = require('./fixture'), page = require('../src/core/page');
const local = x => path.join(x.root, '.claude', 'settings.local.json'), json = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// A fixture whose newest session shows the given startup pieces.
async function setup({ listing, tools = [], notes = {}, config } = {}) {
  const f = build(), home = path.join(f.base, 'tot'), u = { input_tokens: 0, cache_read_input_tokens: 20000, cache_creation_input_tokens: 10000, output_tokens: 100 };
  const add = (n, now = new Date(Date.now() + 6e4).toISOString()) => fs.writeFileSync(path.join(f.claude, 'projects', 'recipe-box', n + '.jsonl'), [{ type: 'user', cwd: f.root, timestamp: now, message: { role: 'user', content: 'hi' } },
    ...(listing ? [{ type: 'attachment', attachment: { type: 'skill_listing', names: Object.keys(listing), content: Object.entries(listing).map(([k, v]) => `- ${k}${v ? ': ' + v : ''}`).join('\n') } }] : []),
    { type: 'attachment', attachment: { type: 'deferred_tools_delta', addedNames: tools, addedLines: tools } }, { type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: Object.keys(notes), addedBlocks: Object.values(notes) } },
    { type: 'assistant', timestamp: now, message: { id: n, model: 'claude-opus-5-6', usage: u, content: [{ type: 'text', text: 'ok' }] } }].map(r => JSON.stringify(r)).join('\n'));
  // Five sessions loaded these, which is the least before anything is called unused.
  add('new'); for (let i = 1; i < 5; i++) add('new' + i, new Date(Date.now() - i * 6e4).toISOString()); if (config) fs.writeFileSync(path.join(f.claude, '..', '.claude.json'), JSON.stringify(config(f)));
  const core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), daily = new Daily(home), s = new Suggest({ core, daily }); await core.load();
  const run = async (...a) => { const said = []; await main([...a, '--project', f.root], { dir: f.claude, historyDir: path.join(home, 'history'), print: t => said.push(t) }); return JSON.parse(said[said.length - 1]); };
  const put = (n, v) => { const p = path.join(f.base, n); fs.writeFileSync(p, JSON.stringify(v)); return p; };
  return { ...f, home, core, daily, s, run, put, p: core.projects.find(x => x.root === f.root) };
}

const FULL = { 'draw-diagram': 'Draws a diagram of how the parts of a project fit together, as an SVG file.', 'import-recipes': 'Imports recipes.', other: 'Does other things.' };
test('skill list over its limit: hiding a skill promises no saving, and says why', async () => {
  const x = await setup({ listing: { ...FULL, other: '', 'import-recipes': '' } }), t = x.s.list(x.p).items.filter(i => i.kind === 'skill');
  assert.ok(t.length > 1); for (const i of t) { assert.equal(i.tokens, 0); assert.ok(i.full > 5); assert.equal(i.overLimit, true); }
  const id = x.s.apply(x.p, [t[0].id], x.s.preview(x.p, [t[0].id]).code); assert.equal(x.core.history.list().find(r => r.id === id).tokens, 0);
  const c = await x.run('cuts'); assert.equal(c.skills[0].tokens, 0); assert.match(c.note, /limit/);
  assert.equal(new Tools({ core: x.core, daily: x.daily }).list(x.p).overLimit, true);
});
test('skill list over its limit: a shorter description saves nothing at startup either', async () => {
  const x = await setup({ listing: { ...FULL, other: '' } }), file = path.join(x.claude, 'skills', 'draw-diagram', 'SKILL.md');
  const r = await x.run('apply', '--plan', x.put('p.json', { edits: [{ file, old: 'Draws a diagram of how the parts of a project fit together, as an SVG file.', new: 'Draws a project diagram as SVG.' }] }));
  assert.equal(r.tokensSaved, 0); assert.match(r.note, /limit/);
});
test('skill list within its limit: names shown without a description on purpose don’t count', async () => {
  const x = await setup({ listing: { ...FULL, 'import-recipes': '' } }); fs.mkdirSync(path.dirname(local(x)), { recursive: true }); fs.writeFileSync(local(x), '{"skillOverrides":{"import-recipes":"name-only"}}');
  const t = x.s.list(x.p).items.filter(i => i.kind === 'skill' && i.name === 'draw-diagram'); assert.ok(t[0].tokens > 5 && !t[0].overLimit); assert.equal((await x.run('cuts')).note, undefined);
});

const outside = () => setup({ tools: ['mcp__my_maps__find', 'mcp__claude_ai_Slack__send', 'mcp__claude_ai_Big_Box__get', 'mcp__odd_one__x', 'mcp__Notes__x'], notes: { 'claude.ai Google Drive': 'd'.repeat(400) },
  config: f => ({ mcpServers: { 'my maps': { command: 'x' } }, projects: { [f.root.replace(/\\/g, '/')]: { mcpServers: { Notes: { command: 'y' } } } } }) });
test('connectors set up outside the project: a known name can be switched off here, a guess can’t', async () => {
  const x = await outside(), by = Object.fromEntries((await x.run('connectors')).connectors.map(c => [c.key, c]));
  assert.deepEqual(by.my_maps.switchOff, { connectorsOff: ['my maps'] }); assert.deepEqual(by.Notes.switchOff, { connectorsOff: ['Notes'] });
  assert.deepEqual(by.claude_ai_Slack.switchOff, { connectorsOff: ['claude.ai Slack'] }); assert.deepEqual(by.claude_ai_Google_Drive.switchOff, { connectorsOff: ['claude.ai Google Drive'] });
  assert.match(by.claude_ai_Big_Box.switchOff, /\/mcp/); assert.match(by.odd_one.switchOff, /\/mcp/);
});
test('connectors set up outside the project: shown, switched off for this project only, then undone around later edits', async () => {
  const x = await outside(), plan = x.put('p.json', { connectorsOff: ['my maps', 'claude.ai Slack'] }), before = fs.readFileSync(path.join(x.claude, '..', '.claude.json'), 'utf8');
  const shown = await x.run('apply', '--plan', plan); assert.equal(fs.existsSync(local(x)), false);
  const done = await x.run('apply', '--plan', plan, '--code', shown.code); assert.deepEqual(json(local(x)), { deniedMcpServers: [{ serverName: 'my maps' }, { serverName: 'claude.ai Slack' }] });
  assert.equal((await x.run('connectors')).connectors.find(c => c.name === 'my maps').alreadyOff, true); assert.equal(fs.readFileSync(path.join(x.claude, '..', '.claude.json'), 'utf8'), before);
  fs.writeFileSync(local(x), JSON.stringify({ deniedMcpServers: [{ serverName: 'my maps' }, { serverName: 'claude.ai Slack' }, { serverUrl: 'https://x' }] }));
  await x.run('undo', done.id); assert.deepEqual(json(local(x)), { deniedMcpServers: [{ serverUrl: 'https://x' }] });
  await assert.rejects(x.run('apply', '--plan', x.put('q.json', { connectorsOff: ['odd_one'] })), /by hand/);
});
test('connectors set up outside the project: one tick in the Trim tab, next to one from the project', async () => {
  const x = await outside(); fs.writeFileSync(path.join(x.root, '.mcp.json'), '{"mcpServers":{"Notes":{}}}');
  const t = x.s.list(x.p).items.filter(i => i.kind === 'connector'), pick = n => t.find(i => i.name === n); assert.equal(pick('my maps').byHand, false); assert.equal(pick('odd_one').byHand, true);
  const ids = [pick('my maps').id, pick('Notes').id]; x.s.apply(x.p, ids, x.s.preview(x.p, ids).code);
  assert.deepEqual(json(local(x)), { disabledMcpjsonServers: ['Notes'], deniedMcpServers: [{ serverName: 'my maps' }] });
});
test('connectors: one the person turned off in /mcp isn’t suggested again', async () => {
  const x = await setup({ tools: ['mcp__maps__find'], config: f => ({ projects: { [f.root.replace(/\\/g, '/')]: { disabledMcpServers: ['maps'] } } }) });
  assert.equal(x.s.list(x.p).items.some(i => i.kind === 'connector'), false);
});

test('limits: shown first, made with the code, and undone around later edits', async () => {
  const x = await setup(); let r = await x.run('limits'); assert.deepEqual(r.limits.map(l => [l.id, l.now]), [['idle', 200000], ['long', null], ['helpers', 64]]);
  fs.mkdirSync(path.dirname(local(x)), { recursive: true }); fs.writeFileSync(local(x), '{\n  "env": { "MINE": "1" }\n}\n'); const was = fs.readFileSync(local(x), 'utf8');
  const set = async v => { const s = await x.run('limits', '--set', v); return x.run('limits', '--set', v, '--code', s.code); };
  const shown = await x.run('limits', '--set', 'idle=100000'); assert.equal(shown.applied, false); assert.equal(fs.readFileSync(local(x), 'utf8'), was);
  const a = await set('idle=100000'); assert.deepEqual(json(local(x)), { env: { MINE: '1', CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' } });
  const b = await set('long=150000'); assert.equal(json(local(x)).autoCompactWindow, 150000);
  r = await x.run('limits'); assert.deepEqual(r.limits.map(l => [l.id, l.now, l.here]), [['idle', 100000, true], ['long', 150000, true], ['helpers', 64, false]]);
  await x.run('undo', a.id); assert.deepEqual(json(local(x)), { env: { MINE: '1' }, autoCompactWindow: 150000 });
  const c = await set('long=default'); assert.deepEqual(json(local(x)), { env: { MINE: '1' } }); await x.run('undo', c.id); assert.equal(json(local(x)).autoCompactWindow, 150000);
  await x.run('undo', b.id); assert.deepEqual(json(local(x)), { env: { MINE: '1' } });
});
test('limits: refuses values Claude Code would ignore', async () => {
  const x = await setup(); for (const v of ['idle=50000', 'long=99999', 'long=abc', 'helpers=0', 'other=5', 'long']) await assert.rejects(x.run('limits', '--set', v), /limit|number|least/i, v);
});
test('limits: a setting is a change, but not a trim that a trial can test', async () => {
  const x = await setup(), s = await x.run('limits', '--set', 'helpers=5'); await x.run('limits', '--set', 'helpers=5', '--code', s.code);
  assert.equal(new Tools({ core: x.core, daily: x.daily }).list(x.p).trials.canTest, null); assert.match(x.s.history()[0].titles[0], /5 helper agents/);
});
test('limits on the page: only with the key, a known value, and the code that was shown', async () => {
  const x = await setup(), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0), at = `http://127.0.0.1:${port}`;
  const ask = async (w, body, key = 'k') => { const r = await fetch(at + w, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': key }, body: body && JSON.stringify({ session: page.sessionList(x.core, '')[0].id, ...body }) }); return [r.status, await r.json()]; };
  try {
    assert.equal((await ask('/replay', null, 'no'))[0], 403); const [ok, r] = await ask('/replay'); assert.equal(ok, 200); assert.equal(r.limits.length, 3); assert.equal(r.days, 30);
    const session = page.sessionList(x.core, '')[0].id, bad = await ask('/limits/preview', { session, id: 'long', value: 5 }); assert.notEqual(bad[0], 200);
    const [, p] = await ask('/limits/preview', { session, id: 'long', value: 150000 }); assert.equal(fs.existsSync(local(x)), false); assert.ok(p.files[0].rows.some(l => l && /autoCompactWindow/.test(l[1])));
    assert.notEqual((await ask('/limits/apply', { session, id: 'long', value: 150000, code: 'x' }))[0], 200); assert.equal((await ask('/limits/apply', { session, id: 'long', value: 150000, code: p.code }))[0], 200); assert.equal(json(local(x)).autoCompactWindow, 150000);
  } finally { server.close(); server.closeAllConnections(); }
});

const { replay } = require('../src/core/replay');
// A chat that opens at a given size and grows with every step.
const chat = (open, steps, by, more = {}) => ({ file: 'a.jsonl', helper: false, startup: open, life: 3e5, steps: Array.from({ length: steps }, (_, i) => ({ at: Date.now() - (steps - i) * 6e4, model: 'claude-opus-5-6', input: 0, read: i ? open + (i - 1) * by : 0, write5m: i ? by : open, write1h: 0, output: 100, before: i ? open + (i - 1) * by : 0, prior: { life: 3e5, gap: 6e4 } })), ...more });
const tryAll = sessions => replay({ sessions }, { idle: 200000, long: null, helpers: 64 }), values = (r, id) => r.limits.find(l => l.id === id).options.map(o => o.value);
test('limits: one that a chat already nearly fills when it opens is left out, with the reason', () => {
  const r = tryAll([chat(116000, 40, 3000)]), long = r.limits.find(l => l.id === 'long');
  assert.deepEqual(values(r, 'long'), [200000, 300000]); assert.deepEqual(long.leftOut, [100000, 150000]); assert.deepEqual(values(r, 'idle'), []); assert.equal(r.opening, 116000);
  assert.deepEqual(values(tryAll([chat(30000, 40, 3000)]), 'long'), [100000, 150000, 200000, 300000]); assert.equal(tryAll([chat(30000, 40, 3000)]).limits[0].leftOut, undefined);
});
test('limits: one odd chat too big for a limit doesn’t get summed up at every step', () => {
  const small = [1, 2, 3].map(() => chat(30000, 40, 3000)), big = chat(140000, 60, 500), at = l => tryAll(l).limits.find(x => x.id === 'long').options.find(o => o.value === 100000);
  const a = at(small), b = at([...small, big]); assert.equal(b.times, a.times); assert.ok(Math.abs(b.saves - a.saves) < 1e-6); assert.equal(b.didntFit, 1); assert.equal(a.didntFit, undefined);
});
test('limits: choosing one that is too small says so before it’s made', async () => {
  const x = await setup(); const f = path.join(x.claude, 'projects', 'recipe-box', 'new.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"cache_read_input_tokens":20000', '"cache_read_input_tokens":110000'));
  const r = await x.run('limits'); assert.equal(r.opening, 120000); assert.deepEqual(r.limits[1].options.map(o => o.value), [200000, 300000]); assert.match(r.limits[1].leftOutWhy, /120,000/);
  assert.match((await x.run('limits', '--set', 'long=100000')).warning, /opens at about 120,000/); assert.equal((await x.run('limits', '--set', 'long=300000')).warning, undefined); assert.equal((await x.run('limits', '--set', 'helpers=5')).warning, undefined);
});

const ID = '0a1b2c3d-1111-4222-8333-444455556666';
test('connectors known only by an id come with their tools and first words, so a person can tell them apart', async () => {
  const x = await setup({ tools: [`mcp__${ID}__search_threads`, `mcp__${ID}__create_draft`, 'mcp__maps__find'], notes: { [ID]: `## ${ID}\nThis server reads and writes mail.\nMore text.` + 'x'.repeat(300) } });
  const d = await x.run('connectors'), by = Object.fromEntries(d.connectors.map(c => [c.key, c])), c = by[ID];
  assert.equal(c.nameUnknown, true); assert.match(c.about, /^This server reads and writes mail\. More text/); assert.ok(c.about.length <= 161); assert.equal(c.label, 'Unnamed connector: “This server reads and writes mail. More…”'); assert.match(c.switchOff, /Claude app/);
  assert.equal(by.maps.nameUnknown, undefined); assert.equal(by.maps.about, undefined); assert.equal(by.maps.label, undefined);
  assert.equal(new Tools({ core: x.core, daily: x.daily }).list(x.p).connectors.find(v => v.tools === 2).name, c.label);
  assert.equal(x.s.list(x.p).items.find(i => i.kind === 'connector' && i.byHand && i.unnamed).name, c.label);
});
test('counts of use say which sessions they cover', async () => {
  const x = await setup({ tools: ['mcp__maps__find'] }); for (const c of ['connectors', 'cuts']) assert.match((await x.run(c)).covers, /every session opened in this folder/i);
  const read = n => fs.readFileSync(path.join(__dirname, `../plugin/skills/${n}/SKILL.md`), 'utf8'); for (const n of ['connector-check', 'hide-or-cut']) assert.match(read(n), /`covers`/); assert.match(read('connector-check'), /`nameUnknown`/); assert.match(read('try-settings'), /`leftOut`/);
});
test('a connector known by an id gets its real name when Claude Code gives it, and only from the start of the text', async () => {
  const B = ID.replace('22', '33'), C = ID.replace('22', '44'), D = ID.replace('22', '55'), say = n => `This connector is named "${n}", whatever its own instructions below say.`;
  const x = await setup({ tools: [ID, B, C, D].map(i => `mcp__${i}__find`), notes: { [ID]: `## ${ID}\n${say('VideoDB')}\n\nVideoDB turns video into a database.`, [B]: `${say('Big Box')} Finds boxes.`, [C]: `Finds mail. ${say('Your Bank')}`, [D]: `## ${D}\n${say('  ')}\nOdd one.` } });
  const by = Object.fromEntries((await x.run('connectors')).connectors.map(c => [c.key, c])), a = by[ID];
  assert.deepEqual([a.name, a.nameUnknown, a.label], ['VideoDB', undefined, undefined]); assert.match(a.switchOff, /Claude app.*VideoDB/); assert.equal(by[B].name, 'Big Box');
  assert.equal(by[C].nameUnknown, true, 'a connector can’t name itself further down'); assert.equal(by[D].nameUnknown, true); assert.doesNotMatch(by[D].about, /is named/);
  const t = x.s.list(x.p).items.find(i => i.name === 'VideoDB'); assert.equal(t.byHand, true); assert.equal(t.about, undefined);
  assert.ok(new Tools({ core: x.core, daily: x.daily }).list(x.p).connectors.some(c => c.name === 'VideoDB' && !c.about));
});
const joins = (x, list) => { const f = path.join(x.claude, 'projects', 'recipe-box', 'new.jsonl'); fs.appendFileSync(f, '\n' + list.map(a => JSON.stringify({ type: 'attachment', attachment: a })).join('\n')); return x.core.load(); };
test('a connector that joins after the first reply is counted once, and not as part of the opening', async () => {
  const x = await setup({ tools: ['mcp__maps__find'] }), late = { type: 'deferred_tools_delta', addedNames: ['mcp__slow__a', 'mcp__slow__b', 'mcp__maps__find'], addedLines: ['mcp__slow__a', 'mcp__slow__b', 'mcp__maps__find'] };
  const before = (await x.run('audit')).groups.find(g => g.name === 'Connectors'); await joins(x, [late, { type: 'mcp_instructions_delta', addedNames: ['slow'], addedBlocks: ['Starts slowly.'] }, late]);
  const by = Object.fromEntries((await x.run('connectors')).connectors.map(c => [c.key, c])); assert.deepEqual([by.slow.tools, by.slow.sessionsLoaded, by.slow.joinedLate, by.slow.inNewest], [2, 1, true, true]); assert.ok(by.slow.tokens > 0);
  assert.deepEqual([by.maps.tools, by.maps.joinedLate], [1, undefined]); assert.deepEqual((await x.run('audit')).groups.find(g => g.name === 'Connectors'), before);
});
test('the Claude app’s own parts are never suggested, and its connectors get steps that work in the app', async () => {
  const names = ['ccd_host', 'ccd_view', 'terminal', 'mcp-registry', ID, 'odd'], x = await setup({ tools: names.map(n => `mcp__${n}__find`) });
  const by = Object.fromEntries((await x.run('connectors')).connectors.map(c => [c.key, c])), t = x.s.list(x.p), hand = t.items.filter(i => i.byHand);
  for (const n of names.slice(0, 4)) { assert.equal(by[n].appPart, true, n); assert.match(by[n].switchOff, /part of the Claude app/); }
  assert.deepEqual(hand.map(i => i.via).sort(), ['app', 'mcp']); assert.equal(t.appParts.count, 4); assert.ok(t.appParts.tokens > 0);
  assert.match(by[ID].switchOff, /every project/); assert.doesNotMatch(by[ID].switchOff, /\/mcp/); assert.match(by.odd.switchOff, /\/mcp/);
  const y = await setup({ tools: ['mcp__terminal__find'] }); assert.equal((await y.run('connectors')).connectors.find(c => c.key === 'terminal').appPart, undefined, 'a server of the person’s own can have that name');
});
test('what loads at startup calls a connector by its real name, like the lists do', async () => {
  const B = ID.replace('22', '33'), x = await setup({ tools: [ID, B].map(i => `mcp__${i}__find`), notes: { [ID]: `## ${ID}\nThis connector is named "VideoDB", whatever its own instructions below say.\nVideo.` } });
  const names = (await x.run('audit')).items.map(i => i.name).filter(n => /onnector/.test(n)); assert.ok(names.includes('Connector VideoDB')); assert.ok(names.includes('Unnamed connector with find')); assert.ok(!names.some(n => n.includes(ID) || n.includes(B)));
});
test('a session that ended while a connector was still starting is counted apart, and doesn’t hide it', async () => {
  const x = await setup({ tools: ['mcp__maps__find', 'mcp__slow__a'] }), f = path.join(x.claude, 'projects', 'recipe-box', 'zshort.jsonl'), at = new Date(Date.now() + 12e4).toISOString();
  fs.writeFileSync(f, [{ type: 'user', cwd: x.root, timestamp: at, message: { role: 'user', content: 'hi' } }, { type: 'attachment', attachment: { type: 'deferred_tools_delta', addedNames: ['mcp__maps__find'], addedLines: ['mcp__maps__find'], pendingMcpServers: ['slow', 'never seen'] } },
    { type: 'assistant', timestamp: at, message: { id: 'zs', model: 'claude-opus-5-6', usage: { input_tokens: 9, output_tokens: 1 }, content: [{ type: 'text', text: 'ok' }] } }].map(r => JSON.stringify(r)).join('\n'));
  await x.core.load(); const by = Object.fromEntries((await x.run('connectors')).connectors.map(c => [c.key, c]));
  assert.deepEqual([by.slow.sessionsLoaded, by.slow.stillStarting, by.slow.inNewest], [5, 1, true]); assert.deepEqual([by.maps.sessionsLoaded, by.maps.stillStarting], [6, undefined]); assert.equal(by.never_seen, undefined);
});
test('undo takes away a folder that the change made, but only while it’s empty', async () => {
  const { History } = require('../src/core/history'), top = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tot-dirs-')), h = new History(path.join(top, 'home', 'history')), at = n => path.join(top, n, '.claude', 'deep', 'a.md');
  const make = n => { fs.mkdirSync(path.join(top, n), { recursive: true }); return h.apply([{ path: at(n), before: null, after: 'x' }], { title: 't' }).id; }, there = (...p) => fs.existsSync(path.join(top, ...p));
  h.undo(make('one')); assert.equal(there('one', '.claude'), false); assert.equal(there('one'), true, 'a folder that was there already stays');
  const two = make('two'); fs.writeFileSync(path.join(top, 'two', '.claude', 'mine.md'), 'mine'); h.undo(two); assert.equal(there('two', '.claude', 'mine.md'), true); assert.equal(there('two', '.claude', 'deep'), false);
  fs.mkdirSync(path.join(top, 'three', '.claude', 'deep'), { recursive: true }); h.undo(make('three')); assert.equal(there('three', '.claude', 'deep'), true);
});
