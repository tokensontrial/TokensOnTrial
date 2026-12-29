'use strict';
// What four real sessions on planted projects let slip: named files that don't
// exist, a personal rule offered for removal, and skills looked at only in part.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { main } = require('../src/core/cli'), skill = n => fs.readFileSync(path.join(__dirname, `../plugin/skills/${n}/SKILL.md`), 'utf8');
function setup(files, personal = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-word-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'); fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [b, l] of [[root, files], [dir, personal]]) for (const [f, t] of Object.entries(l)) { fs.mkdirSync(path.dirname(path.join(b, f)), { recursive: true }); fs.writeFileSync(path.join(b, f), t); }
  return async (...a) => { const o = []; await main([...a, '--project', root], { dir, historyDir: path.join(base, 'tot', 'history'), print: s => o.push(s) }); return JSON.parse(o[o.length - 1]); };
}
const RULE = '- Write short sentences and leave out words that add nothing.\n';

test('named files: finds the paths a file names that aren’t in the project', async () => {
  const run = setup({ 'src/cart.js': 'x', 'docs/a b.md': 'x', 'CLAUDE.md': '# Shop\n\nUse `src/cart.js`.\n\nAfter a price change, update `src/old-prices.js` too.\nCopy it to `releases/`. See `src/old-prices.js:12` and [notes](docs/gone.md#top).\n\nType `/doctor`, use `feature/name`, `src/*.js`, `src/<name>.js`, `https://a.com/b.js` and `npm test`.\nBare `user-card.js` is an example.\n\n```\ncat src/in-code.js\n```\n' });
  const r = await run('names', 'CLAUDE.md');
  assert.deepEqual(r.missing, [{ path: 'src/old-prices.js', lines: [5, 6] }, { path: 'docs/gone.md', lines: [6] }]); assert.deepEqual(r.found, ['src/cart.js']);
  await assert.rejects(run('names'), /Name the file/); await assert.rejects(run('names', 'nope.md'), /doesn’t exist/);
});

test('repeats: a personal rule that other projects need comes without an edit, and says why', async () => {
  const d = await setup({ 'CLAUDE.md': '# Shop\n\n' + RULE, 'CLAUDE.local.md': RULE }, { 'CLAUDE.md': RULE })('duplicates');
  const [own, personal] = d.wordForWord; assert.equal(own.sameReach, true); assert.equal(own.edit.new, ''); assert.equal(own.keepBoth, undefined);
  assert.equal(personal.sameReach, false); assert.equal(personal.edit, null); assert.match(personal.keepBoth, /every project/);
});

test('skills: lists every skill of the person’s own, longest description first, with where it is', async () => {
  const s = (d, more = '') => `---\nname: x\ndescription: ${d}\n${more}---\n\nBody\n`.replace('name: x\n', '');
  const d = await setup({ '.claude/skills/short/SKILL.md': s('Use when short.'), '.claude/skills/long/SKILL.md': s('Use when long. '.repeat(20).trim()), '.claude/skills/typed/SKILL.md': s('Publishes the shop.', 'disable-model-invocation: true\n') }, { 'skills/mine/SKILL.md': s('Use when mine and nobody else’s is needed.') })('skills');
  assert.deepEqual(d.skills.map(x => [x.name, x.everyProject || false]), [['long', false], ['mine', true], ['short', false]]); assert.match(d.skills[0].file, /^\.claude[\\/]skills[\\/]long[\\/]SKILL\.md$/); assert.ok(d.skills[0].tokens > 70); assert.match(d.skills[0].description, /^Use when long/); assert.deepEqual(d.onlyWhenTyped, ['typed']);
});

test('the commands use these checks', () => {
  assert.match(skill('trim-suggester'), /tot\.js" names/); assert.match(skill('description-tuner'), /tot\.js" skills/); assert.match(skill('duplicate-finder'), /keepBoth/);
});

test('passages: lists every paragraph, list and table with its lines, so none is skipped', async () => {
  const long = 'When you have come to the point where you believe that a piece of work is finished, always remember to run `npm test` before you tell anyone that it is finished, because that matters a great deal to all of us here.';
  const r = await setup({ 'CLAUDE.md': `---\nname: x\n---\n# Shop\n\n## Finishing\n\n${long}\nMore of the same.\n\n<!-- a note -->\n\n## People\n\n| Name | Job |\n|---|---|\n| Ana | Pay |\n\n- One.\n  - Two.\n\n- Three.\n\n\`\`\`\nnpm test\n\nnpm run build\n\`\`\`\n` })('names', 'CLAUDE.md');
  assert.deepEqual(r.passages.map(p => [p.lines, p.heading, p.kind]), [['8-9', 'Finishing', 'paragraph'], ['15-17', 'People', 'table'], ['19-22', 'People', 'list'], ['24-28', 'People', 'code']]);
  assert.ok(r.passages[0].tokens > 50); assert.match(r.passages[0].starts, /^When you have come/); assert.ok(r.passages[0].starts.length < 90); assert.equal(r.passages[0].long, true); assert.equal(r.passages[1].long, undefined);
});

test('named files: one whose folder isn’t there either may be made later, so it’s kept apart', async () => {
  const r = await setup({ 'src/cart.js': 'x', 'CLAUDE.md': 'Copy `dist/app.js` to `releases/`. Update `src/old.js`. Put wide tests in `tests/flows/`.\n' })('names', 'CLAUDE.md');
  assert.deepEqual(r.missing.map(x => x.path), ['src/old.js']); assert.deepEqual(r.maybeMadeLater.map(x => x.path), ['dist/app.js', 'releases/', 'tests/flows/']);
});

const { audit } = require('../src/core/report');
const step = { at: 1, model: 'claude-opus-5-6' }, session = (opening, more) => ({ id: 's', helper: false, fresh: true, steps: [{ ...step, at: Date.now() }], startup: 40000, opening, calls: {}, skills: [], ...more });
const skillList = names => ({ kind: 'skills', names: Object.keys(names), text: Object.entries(names).map(([n, size]) => `- ${n}: ${'x'.repeat(size)}`).join('\n') });
const own = name => ({ name, names: [name], scope: 'project', file: `/p/.claude/skills/${name}/SKILL.md`, about: 'x', tokens: 9 });
const look = (opening, setup, more) => audit({ name: 'p', root: os.tmpdir(), sessions: [session(opening, more)] }, { files: [], skills: [], hidden: [], ...setup });

test('audit: the next command goes to the largest item the person can act on, never to Claude Code’s own skills', () => {
  const file = { path: path.join(os.tmpdir(), 'CLAUDE.md'), text: 'y'.repeat(4000), scope: 'project', editable: true };
  const a = look([skillList({ review: 20000, mine: 400 })], { files: [file], skills: [own('mine')] });
  assert.match(a.items[0].name, /^Built-in/); assert.equal(a.items[0].command, undefined); assert.match(a.items[0].why, /Claude Code/);
  assert.equal(a.next.command, '/tokens-on-trial:trim-suggester'); assert.equal(a.next.item, 'CLAUDE.md'); assert.equal(a.next.tokens, 1143);
  assert.ok(a.changeable < 1300, 'built-in skills aren’t the person’s to change'); assert.equal(a.groups.reduce((n, g) => n + g.tokens, 0), 40000);
});
test('audit: each kind of item leads to a command that can act on it', () => {
  const next = (...a) => look(...a).next.command, list = skillList({ mine: 4000 });
  assert.equal(next([list], { skills: [own('mine')] }), '/tokens-on-trial:hide-or-cut'); assert.equal(next([list], { skills: [own('mine')] }, { skills: ['mine'] }), '/tokens-on-trial:description-tuner');
  assert.equal(next([skillList({ 'kit:a': 4000 })], {}), '/plugin');
  const above = look([], { files: [{ path: '/up/CLAUDE.md', text: 'y'.repeat(4000), scope: 'above', editable: false }] }); assert.equal(above.next, null); assert.match(above.items[0].why, /above/);
});
test('audit: with nothing large enough to act on, it says so instead of naming a command', () => { const a = look([skillList({ review: 20000 })], { files: [{ path: path.join(os.tmpdir(), 'CLAUDE.md'), text: 'y'.repeat(200), scope: 'project', editable: true }] }); assert.equal(a.next, null); });

test('history: one change shows the text it took out and put in, and the rules it lost', async () => {
  const run = setup({ 'CLAUDE.md': '# Shop\n\nAlways name files in lower case with dashes, such as `user-card.js`.\n\nOther text.\n' });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-plan-')), plan = path.join(base, 'p.json'); fs.writeFileSync(plan, JSON.stringify({ title: 'Shorter', edits: [{ file: 'CLAUDE.md', old: 'Always name files in lower case with dashes, such as `user-card.js`.', new: 'Use clear file names.' }] }));
  const { id } = await run('apply', '--plan', plan, '--code', (await run('apply', '--plan', plan)).code), h = await run('history', id);
  assert.equal(h.id, id); assert.match(h.planFile, /\.json$/); assert.deepEqual(h.files, [{ file: 'CLAUDE.md', removed: ['Always name files in lower case with dashes, such as `user-card.js`.'], added: ['Use clear file names.'] }]); assert.equal(h.rules.missing.length, 1); assert.equal(h.undone, null);
  await assert.rejects(run('history', 'nope'), /No such change/); await run('undo', id); assert.deepEqual((await run('history', id)).files[0].removed.length, 0);
});

test('the commands account for every passage and wait for their helpers', () => {
  assert.match(skill('trim-suggester'), /passages/); assert.match(skill('bloat-audit'), /`next`/); assert.match(skill('description-tuner'), /background/); assert.match(skill('trial-runner'), /history <id>/); assert.match(skill('trial-runner'), /"slip"/);
});
test('audit: what the person could change is exactly the items that have a command', () => {
  const file = (n, scope, editable) => ({ path: n, text: 'y'.repeat(4000), scope, editable }), text = n => 'z'.repeat(n);
  const a = look([skillList({ review: 8000, mine: 400, 'kit:a': 900 }), { kind: 'agents', text: text(3600) }, { kind: 'hooks', text: text(1200) }], { files: [file(path.join(os.tmpdir(), 'CLAUDE.md'), 'project', true), file('/up/CLAUDE.md', 'above', false)], skills: [own('mine')] });
  for (const n of ['List of helper agents', 'Text added by hooks', '/up/CLAUDE.md']) assert.ok(a.items.find(i => i.name === n && i.why && !i.command), n);
  assert.ok(a.items.every(i => !i.command !== !i.why), 'every item has either a command or a reason');
  assert.equal(a.changeable, a.items.filter(i => i.command).reduce((n, i) => n + i.tokens, 0)); assert.equal(a.groups.reduce((n, g) => n + g.tokens, 0), 40000);
});

test('the script names a new file in the temp folder for each plan, so nobody has to look for that folder', async () => {
  const run = setup({ 'CLAUDE.md': '# Shop\n\nSome text.\n' }), at = [];
  for (const a of [['names', 'CLAUDE.md'], ['skills'], ['duplicates'], ['connectors'], ['newfile']]) at.push((await run(...a)).planFile);
  for (const f of at) { assert.equal(path.dirname(f), os.tmpdir()); assert.match(f, /\.json$/); assert.ok(!fs.existsSync(f), 'only a name: nothing is written'); } assert.equal(new Set(at).size, at.length);
  for (const n of ['trim-suggester', 'duplicate-finder', 'description-tuner', 'connector-check', 'trial-runner']) assert.match(skill(n), /`planFile`/, n);
  for (const n of ['undo', 'ticket-sorter']) assert.match(skill(n), /tot\.js" newfile/, n);
});

test('usage: says how much of the opening can be changed, with a command only when it’s worth it', async () => {
  const open = async text => { const run = setup({ 'CLAUDE.md': text }); return (await run('usage')).opening; };
  assert.deepEqual(await open('y'.repeat(400)), { tokens: null, changeable: 114, changeableHow: 'estimated', next: null });
  assert.deepEqual((await open('y'.repeat(4000))).next, { command: '/tokens-on-trial:trim-suggester', item: 'CLAUDE.md', tokens: 1143 }); assert.match(skill('usage-report'), /`opening\.next`/);
});
