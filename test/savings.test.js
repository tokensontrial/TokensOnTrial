'use strict';
// What a trim is said to save: picks that overlap count once, and only sessions
// that load the trimmed file count.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { world, say, rep } = require('./kit'), { Suggest } = require('../src/core/suggest'), report = require('../src/core/report'), { spent, keep } = require('../src/core/spent'), { main } = require('../src/core/cli'), { FIELDS, dayBefore, day } = require('../src/core/daily');
const HOUR = 36e5, DAY = 24 * HOUR, put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const LINE = '- Always run every release check before publishing the final build of the app.\n', NOTES = `## Old notes\n\nSome old words that nobody needs at all any more here.\n\n${LINE}\n`;

async function app(files, rows = r => [say(r, Date.now() - 9000), rep(r, Date.now() - 8000, 'A', 1000, 100)]) {
  const w = world(), root = w.proj('app'); for (const [f, t] of Object.entries(files)) put(path.join(root, f), t);
  w.log('s1', rows(root)); await w.load(); return { ...w, w, root, p: w.core.projects[0], s: new Suggest({ core: w.core, daily: w.daily }), core: w.core };
}
// What the page adds up in its bar, with the page's own code.
const bar = (items, ids) => { const src = fs.readFileSync(path.join(__dirname, '../src/core/page/page.js'), 'utf8'), [fn] = /const fewer = [^\n]+/.exec(src); return new Function('items', 'wants', `${fn}\nreturn fewer(items.filter(x => wants.has(x.id)));`)(items, new Set(ids)); };

test('a section and a repeat inside it are counted once, on the page, in the review and in the history', async () => {
  const x = await app({ 'CLAUDE.md': `# App\n\n## Old notes\n\nSome old words that nobody needs at all any more here.\n\n${LINE}${LINE}\n## Rules\n\n- Be kind.\n` }), { items } = x.s.all(x.p), sec = items.find(t => t.title === 'Old notes'), dup = items.find(t => t.kind === 'repeat');
  const one = x.s.preview(x.p, [sec.id]), two = x.s.preview(x.p, [sec.id, dup.id]); assert.equal(one.code, two.code); assert.equal(two.tokens, one.tokens); assert.equal(one.tokens, sec.tokens);
  assert.equal(bar(items, [sec.id, dup.id]), sec.tokens); assert.equal(bar(items, [dup.id]), dup.tokens);
  x.s.apply(x.p, [sec.id, dup.id], two.code); assert.equal(x.core.history.list()[0].tokens, sec.tokens);
});

test('a repeat that stays because its first copy goes isn’t counted as a saving', async () => {
  const x = await app({ 'CLAUDE.md': `# App\n\n${NOTES}## Rules\n\n${LINE}` }), { items } = x.s.all(x.p), sec = items.find(t => t.title === 'Old notes'), dup = items.find(t => t.kind === 'repeat');
  const c = x.s.preview(x.p, [sec.id, dup.id]); assert.equal(c.tokens, sec.tokens); assert.equal(bar(items, [sec.id, dup.id]), sec.tokens);
});

test('picks that don’t overlap still add up', async () => {
  const x = await app({ 'CLAUDE.md': `# App\n\n${NOTES}## More\n\nOther words that are here for now.\n` }), { items } = x.s.all(x.p), l = items.filter(t => t.kind === 'section'); assert.equal(l.length, 2);
  assert.equal(x.s.preview(x.p, l.map(t => t.id)).tokens, l[0].tokens + l[1].tokens);
});

const change = (w, at, files, more) => w.core.history && put(path.join(w.home, 'history', 't1', 'record.json'), JSON.stringify({ id: 't1', at: new Date(at).toISOString(), project: w.core.projects[0].key, tokens: 100, titles: ['cut'], undone: null, files, ...more }));
const trim = (w, count = 30) => { const p = w.core.projects[0]; return report.usage(p, count, w.core.history.list(), w.daily.days(p), undefined, spent(w.core, p)).trims[0]; };

test('a trim of a subfolder’s CLAUDE.md saves only in sessions that load it', async () => {
  const w = world(), root = w.proj('app'), web = path.join(root, 'web'), now = Date.now(); put(path.join(web, 'CLAUDE.md'), 'Web.\n');
  for (const [n, cwd] of [['a', root], ['b', web], ['c', path.join(web, 'src')], ['d', path.join(root, 'website')]]) w.log(n, [say(cwd, now - 9000), rep(cwd, now - 8000, n + 1, 1000, 100), rep(cwd, now - 7000, n + 2, 1000, 100)]);
  await w.load(); const at = now - 20000;
  for (const f of ['CLAUDE.md', 'AGENTS.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', '.claude/rules/x.md']) { change(w, at, [{ path: path.join(web, f) }]); const t = trim(w); assert.deepEqual([t.startsSince, t.stepsSince, t.savedAtEveryStep, t.savedSoFar], [2, 4, 400, 200], f); }
  for (const f of ['CLAUDE.md', 'docs/team.md']) { change(w, at, [{ path: path.join(root, f) }]); assert.equal(trim(w).startsSince, 4, f); }
  change(w, at, [{ path: path.join(w.claude, 'CLAUDE.md') }]); assert.equal(trim(w).startsSince, 4);
  // One change to both: a session at the top saves only its own file's part.
  change(w, at, [{ path: path.join(root, 'CLAUDE.md'), cut: 60 }, { path: path.join(web, 'CLAUDE.md'), cut: 40 }]); const t = trim(w); assert.equal(t.startsSince, 4); assert.equal(t.savedSoFar, 60 + 100 + 100 + 60);
  // The log's own list of loaded files is proof.
  w.log('a', [say(root, now - 9000), { type: 'attachment', cwd: root, timestamp: new Date(now - 8500).toISOString(), attachment: { type: 'instructions', files: [{ path: path.join(web, 'CLAUDE.md'), content: 'Web.' }] } }, rep(root, now - 8000, 'a1', 1000, 100)]);
  await w.load(); change(w, at, [{ path: path.join(web, 'CLAUDE.md') }]); assert.equal(trim(w).startsSince, 3);
});

test('a trim still knows which sessions loaded its file once their logs are gone', async () => {
  const w = world(), root = w.proj('app'), web = path.join(root, 'web'), now = Date.now(); put(path.join(web, 'CLAUDE.md'), 'Web.\n');
  const logs = [['a', root, 3], ['b', web, 3], ['c', root, 1], ['d', web, 0.1]].map(([n, cwd, d]) => w.log(n, [say(cwd, now - d * DAY), rep(cwd, now - d * DAY + 1000, n + 1, 1000, 100)]));
  await w.load(); change(w, now - 4 * DAY, [{ path: path.join(web, 'CLAUDE.md') }]); assert.equal(trim(w).startsSince, 2);
  w.daily.save(w.core.projects); keep(w.core, w.core.projects); for (const f of logs.slice(0, 3)) fs.rmSync(f); await w.load(); const t = trim(w); assert.deepEqual([t.startsSince, t.stepsSince], [2, 2]);
  w.daily.save(w.core.projects); keep(w.core, w.core.projects); await w.load(); assert.equal(trim(w).startsSince, 2);
});

test('a trim counts one session once when its day changes between two saves', async () => {
  const w = world(), r = w.proj('app'), m = new Date(new Date().setHours(0, 0, 0, 0)).getTime() - 2 * DAY, rows = [say(r, m - 5000), rep(r, m - 1000, 'A', 1000, 10, { stop: null })];
  w.log('s', rows); await w.load(); change(w, m - 9000, [{ path: path.join(r, 'CLAUDE.md') }]); w.daily.save(w.core.projects, m - 500); keep(w.core, w.core.projects);
  w.log('s', [...rows, rep(r, m + 1000, 'A', 1000, 100)]); await w.load(); const t = trim(w); assert.deepEqual([t.startsSince, t.stepsSince], [1, 1]);
});

test('what an older version saved about a trim still counts', async () => {
  const w = world(), r = w.proj('app'), now = Date.now(), f = ['a', 'b'].map((n, i) => w.log(n, [say(r, now - 3 * DAY + i * 1000), rep(r, now - 3 * DAY + i * 1000 + 1, n + 1, 1000, 100), rep(r, now - 3 * DAY + i * 1000 + 2, n + 2, 1000, 100)])); w.log('c', [say(r, now - 9000), rep(r, now - 8000, 'c1', 1000, 100)]);
  await w.load(); change(w, now - 3 * DAY - 1000, [{ path: path.join(r, 'CLAUDE.md') }]); w.daily.save(w.core.projects); const j = JSON.parse(fs.readFileSync(w.daily.file)); for (const p of Object.values(j.projects)) delete p.logs; fs.writeFileSync(w.daily.file, JSON.stringify(j));
  put(path.join(w.home, 'trim-costs.json'), JSON.stringify({ version: 1, trims: { t1: { make: null, tests: {}, edges: { [day(now - 3 * DAY - 1000)]: [2, 4] } } } }));
  for (const x of f) fs.rmSync(x); await w.load(); for (const _ of [1, 2]) { const t = trim(w); assert.deepEqual([t.startsSince, t.stepsSince], [3, 5]); w.daily.save(w.core.projects); keep(w.core, w.core.projects); await w.load(); }
});

const cli = async (w, cwd, ...args) => { const out = []; await main([...args, '--project', cwd], { dir: w.claude, historyDir: path.join(w.home, 'history'), print: s => out.push(s) }); return JSON.parse(out[out.length - 1]); };
test('a typed change is measured at the rate of the project’s own model', async () => {
  const text = 'a'.repeat(454) + '\n', size = async model => { const w = world(), r = w.proj('app'); put(path.join(r, 'CLAUDE.md'), `# T\n\n${text}`); w.log('s', [say(r, Date.now() - 9000), rep(r, Date.now() - 8000, 'A', 1000, 100, { model })]); put(path.join(w.base, 'plan.json'), JSON.stringify({ title: 't', edits: [{ file: 'CLAUDE.md', old: text, new: '' }] })); return (await cli(w, r, 'apply', '--plan', path.join(w.base, 'plan.json'))).tokensSaved; };
  assert.equal(await size('claude-opus-5-6'), 130); assert.equal(await size('claude-sonnet-4-6'), 100);
});

test('what a connector saves is worked out from the logs, not taken from the plan', async () => {
  const w = world(), r = w.proj('app'); put(path.join(r, '.mcp.json'), '{"mcpServers":{"Docs":{}}}'); const at = Date.now() - 9000;
  w.log('s', [say(r, at), { type: 'attachment', cwd: r, timestamp: new Date(at).toISOString(), attachment: { type: 'mcp_instructions_delta', addedNames: ['Docs'], addedBlocks: ['d'.repeat(2200)] } }, rep(r, at + 1000, 'A', 5000, 100)]);
  const plan = path.join(w.base, 'p.json'); for (const said of [undefined, 999999]) { put(plan, JSON.stringify({ connectorsOff: ['Docs'], connectorTokens: said })); assert.equal((await cli(w, r, 'apply', '--plan', plan)).tokensSaved, 1000); }
});
