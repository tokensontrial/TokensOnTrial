'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), page = require('../src/core/page'), { build } = require('./fixture');

const LONG = 'When you are about to deploy the site, please always make sure that you first run the full set of tests, because it once broke in March.';
async function setup(reply) {
  const f = build(), home = path.join(f.base, 'tot'), md = path.join(f.root, 'CLAUDE.md'), read = p => fs.readFileSync(p, 'utf8');
  fs.appendFileSync(md, `\n## Deploying\n\n${LONG}\n`);
  const core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), daily = new Daily(home), s = new Suggest({ core, daily });
  await core.load(); const p = core.projects.find(x => x.root === f.root);
  // Stands in for the claude command: keeps what it was sent, and answers with the given reply.
  const fake = path.join(f.base, 'claude'), log = path.join(f.base, 'asked.json');
  fs.writeFileSync(fake, `#!${process.execPath}\nlet t='';process.stdin.on('data',d=>t+=d).on('end',()=>{const fs=require('fs');let n=0;try{n=JSON.parse(fs.readFileSync(${JSON.stringify(log)})).n}catch{}fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({n:n+1,text:t,args:process.argv.slice(2),files:fs.readdirSync('.')}));console.log(JSON.stringify({type:'result',is_error:false,result:${JSON.stringify(typeof reply === 'string' ? reply : JSON.stringify(reply || {}))},usage:{input_tokens:900,output_tokens:100}}))})`, { mode: 0o755 });
  const withFake = async fn => { const was = process.env.TOT_CLAUDE; process.env.TOT_CLAUDE = fake; try { return await fn(); } finally { if (was === undefined) delete process.env.TOT_CLAUDE; else process.env.TOT_CLAUDE = was; } };
  return { ...f, home, md, read, core, daily, s, p, withFake, asked: () => JSON.parse(read(log)) };
}
const win = process.platform === 'win32';

// Its stand-in for Claude doesn't run on Windows, and without that no instruction file changes.
test('picks are shown first, made together with one code, and undone byte for byte', { skip: process.platform === 'win32' }, async () => {
  const x = await setup({ suggestions: [{ file: 1, old: LONG, new: 'Run all tests before a deploy.', why: 'Drops the story' }] });
  if (!win) await x.withFake(() => x.s.askClaude(x.p));
  fs.writeFileSync(path.join(x.root, '.mcp.json'), '{"mcpServers":{"docs":{"command":"x"}}}');
  const before = x.read(x.md), list = x.s.list(x.p), ids = list.items.filter(t => t.group === 'suggested' && t.scope === 'project').map(t => t.id);
  assert.ok(list.items.some(t => t.kind === 'repeat')); assert.ok(list.items.some(t => t.kind === 'skill')); if (!win) assert.ok(list.items.some(t => t.kind === 'wording'));
  const shown = x.s.preview(x.p, ids); assert.equal(x.read(x.md), before);
  const cut = shown.files.find(f => f.file === 'CLAUDE.md').rows.filter(Boolean); if (!win) assert.ok(cut.some(r => r[0] === '-' && r[1] === LONG) && cut.some(r => r[0] === '+' && r[1] === 'Run all tests before a deploy.'));
  assert.throws(() => x.s.apply(x.p, ids, 'wrong'), /Review the changes again/); assert.equal(x.read(x.md), before);
  fs.appendFileSync(x.md, 'edited meanwhile\n'); assert.throws(() => x.s.apply(x.p, ids, shown.code)); fs.writeFileSync(x.md, before);
  const id = x.s.apply(x.p, ids, x.s.preview(x.p, ids).code); assert.notEqual(x.read(x.md), before);
  assert.equal(x.s.list(x.p).items.filter(t => ids.includes(t.id)).length, 0); assert.equal(x.s.history()[0].id, id);
  assert.deepEqual(x.s.undo(id).leftAlone, []); assert.equal(x.read(x.md), before);
});

test('the safest suggestions come first, and the largest first within each kind', async () => {
  const x = await setup(), md = '# Shop\n\n- Run the tests before you say that something is finished.\n- Run the tests before you say that something is finished.\n\n' + LONG + '\n\n' + LONG.replace('site', 'shop') + ' ' + 'And then there is more to say about it. '.repeat(9) + '\n';
  fs.writeFileSync(x.md, md); fs.rmSync(path.join(x.root, 'CLAUDE.local.md')); await x.core.load(); x.p = x.core.projects.find(p => p.root === x.root);
  const big = md.split('\n').find(l => l.includes('shop,')); fs.mkdirSync(x.home, { recursive: true });
  fs.writeFileSync(path.join(x.home, 'found.json'), JSON.stringify({ [x.p.key]: { at: 7, tokens: 900, items: [{ path: fs.realpathSync(x.md), old: LONG, new: 'Test before a deploy.', why: 'a' }, { path: fs.realpathSync(x.md), old: big, new: 'Test first.', why: 'b' }] } }));
  const l = x.s.all(x.p).items, good = l.filter(t => t.group === 'suggested'), kinds = good.map(t => t.kind); assert.deepEqual([...new Set(kinds)], ['repeat', 'skill', 'wording']);
  for (let i = 1; i < good.length; i++) if (kinds[i] === kinds[i - 1]) assert.ok(good[i - 1].tokens >= good[i].tokens); const w = good.filter(t => t.kind === 'wording'); assert.equal(w.length, 2); assert.ok(w[0].tokens > good[0].tokens, 'the larger, riskier one still comes later');
  assert.ok(l.slice(good.length).every(t => t.group === 'yours'), 'what the person has to judge comes last');
  const go = ids => { const id = x.s.apply(x.p, ids, x.s.preview(x.p, ids).code); return x.core.history.list().find(r => r.id === id); }; const a = go([w[0].id]); assert.equal(a.via, 'page'); assert.deepEqual(a.check, { at: 7, tokens: 900 });
  const b = go([x.s.all(x.p).items.find(t => t.kind === 'skill').id]); assert.equal(b.via, 'page'); assert.equal(b.check, undefined);
});

test('a connector and a skill that share one settings file are switched off together', async () => {
  const x = await setup(), all = x.s.all.bind(x.s), local = path.join(x.root, '.claude', 'settings.local.json');
  x.s.all = p => { const a = all(p); a.raw.set('aaaaaaaaaaaa', { id: 'aaaaaaaaaaaa', kind: 'connector', name: 'docs', server: 'docs', tokens: 5 }); return a; };
  const skill = x.s.all(x.p).items.find(t => t.kind === 'skill' && t.scope === 'project'), ids = [skill.id, 'aaaaaaaaaaaa'];
  const id = x.s.apply(x.p, ids, x.s.preview(x.p, ids).code), j = JSON.parse(x.read(local));
  assert.deepEqual(j, { skillOverrides: { [skill.name]: 'user-invocable-only' }, disabledMcpjsonServers: ['docs'] });
  x.s.undo(id); assert.equal(fs.existsSync(local), false);
});

test('asking Claude: no tools, no setup, and only answers that hold up are kept', { skip: win }, async () => {
  const x = await setup('Here you go:\n' + JSON.stringify({ suggestions: [{ file: 1, old: LONG, new: 'Run all tests before a deploy.', why: 'Drops the story' }, { file: 1, old: 'words that are not there at all', new: '', why: 'x' }, { file: 99, old: 'a', new: 'b', why: 'x' }, { file: 1, old: LONG, new: LONG + ' More.', why: 'longer' }, null] }));
  const before = x.read(x.md), r = await x.withFake(() => x.s.askClaude(x.p)), a = x.asked();
  assert.deepEqual(r, { found: 1, dropped: 4, tokens: 1000 }); assert.equal(x.read(x.md), before);
  assert.deepEqual(a.files, []); for (const k of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(a.args.includes(k), k); assert.equal(a.args[a.args.indexOf('--tools') + 1], '');
  assert.ok(a.text.includes(LONG)); assert.ok(!a.text.includes('Body\n'), 'only the description of a skill is sent');
  fs.writeFileSync(x.md, before.replace(LONG, 'Changed by hand.')); assert.ok(!x.s.list(x.p).items.some(t => t.kind === 'wording'));
});

test('asking Claude: a useless answer or a failure adds nothing', { skip: win }, async () => {
  const x = await setup('Sorry, no.'); await assert.rejects(x.withFake(() => x.s.askClaude(x.p)), /right form/);
  process.env.TOT_CLAUDE = path.join(x.base, 'nope'); try { x.s.start(x.p); assert.throws(() => x.s.start(x.p), /already running/); while (x.s.job.running) await new Promise(r => setTimeout(r, 20)); } finally { delete process.env.TOT_CLAUDE; }
  assert.match(x.s.job.error, /isn’t installed/);
});

test('checks run by themselves as often as the setting says, and use Claude only if allowed', { skip: win }, async () => {
  const x = await setup({ suggestions: [] }), has = () => x.s.list(x.p).items.some(t => t.name === 'brand-new');
  const add = () => { const d = path.join(x.root, '.claude', 'skills', 'brand-new'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: brand-new\ndescription: Something that nobody uses.\n---\n'); const old = new Date(Date.now() - 60 * 864e5); fs.utimesSync(path.join(d, 'SKILL.md'), old, old); };
  assert.deepEqual(x.s.settings(), { when: 'run', claude: false }); x.s.list(x.p);
  x.s.set({ when: 'daily' }); add(); assert.equal(has(), false); await x.s.collect(x.core.projects); assert.equal(has(), true);
  assert.throws(() => x.asked(), 'Claude wasn’t asked');
  x.s.set({ claude: true }); assert.equal(x.s.settings().when, 'daily');
  await x.withFake(async () => { await x.s.collect(x.core.projects); await x.s.collect(x.core.projects); assert.equal(x.asked().n, 1, 'unchanged files aren’t sent twice'); fs.appendFileSync(x.md, 'new line\n'); await x.s.collect(x.core.projects); assert.equal(x.asked().n, 2); });
  fs.rmSync(path.join(x.root, '.claude', 'skills', 'brand-new'), { recursive: true }); x.s.set({ when: 'button' }); x.s.list(x.p, { check: true }); add(); await x.s.collect(x.core.projects); assert.equal(has(), false); x.s.set({ when: 'run' }); assert.equal(has(), true);
});

test('the page can’t name a file, a folder or a setting of its own', async () => {
  const x = await setup(), server = page.create({ core: x.core, daily: x.daily, key: 'k' }), port = await page.listen(server, 0);
  const ask = async (w, body) => { const r = await fetch(`http://127.0.0.1:${port}${w}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify({ session: page.sessionList(x.core, '')[0].id, ...body }) }); return { code: r.status, json: await r.json() }; };
  try {
    const l = (await ask('/suggest')).json, id = l.items.find(t => t.group === 'suggested').id; assert.ok(l.loads.groups.length); assert.ok(!JSON.stringify(l.items).includes(x.base));
    assert.equal((await ask('/preview', { ids: [id] })).code, 200);
    for (const b of [{ ids: ['../../x'] }, { ids: [] }, { ids: 'x' }]) assert.equal((await ask('/preview', b)).code, 400);
    assert.equal((await ask('/preview', { ids: ['000000000000'] })).code, 409); assert.equal((await ask('/apply', { ids: [id], code: 'no' })).code, 409);
    assert.equal((await ask('/undo', { id: '../../etc' })).code, 409); assert.equal((await ask('/checks', { when: 'always' })).code, 400); assert.equal((await ask('/checks', { claude: 'yes' })).code, 400);
    assert.equal((await ask('/suggest?session=nope')).code, 409);
    const run = (await ask('/data')).json.session.runs[0], { steps } = (await ask('/walk?at=' + run.at)).json; assert.equal(steps.length, run.steps); assert.equal(steps.reduce((n, s) => n + s.total, 0), run.total - run.helpers);
  } finally { server.close(); server.closeAllConnections(); }
});
test('a check with Claude that is stopped ends at once and saves nothing', { skip: process.platform === 'win32' }, async () => {
  const x = await setup(), fake = path.join(x.base, 'slow-claude'); fs.writeFileSync(fake, `#!/bin/sh\nexec sleep 20\n`, { mode: 0o755 }); const was = process.env.TOT_CLAUDE; process.env.TOT_CLAUDE = fake;
  try { const p = x.p, t = Date.now(); x.s.start(p); await new Promise(r => setTimeout(r, 200)); x.s.stop(); assert.equal(x.s.job, null);
    const c = new AbortController(), q = x.s.askClaude(p, c.signal); setTimeout(() => c.abort(), 200); await assert.rejects(q, /stopped/); assert.ok(Date.now() - t < 5000); assert.equal(x.s.read(x.s.foundFile)[p.key], undefined);
  } finally { if (was === undefined) delete process.env.TOT_CLAUDE; else process.env.TOT_CLAUDE = was; }
});
