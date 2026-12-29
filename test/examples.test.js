'use strict';
// The count of old examples a drafted trim still quotes. Claude used to do it,
// and in real sessions it often skipped it.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { main } = require('../src/core/cli'), { sets, quoted } = require('../src/core/examples'), skill = fs.readFileSync(path.join(__dirname, '../plugin/skills/trim-suggester/SKILL.md'), 'utf8');
const TEXT = 'Name a colour by what it is for. For example, "warning", not "orange". For example, "page background", not "light grey 2". For example, "link", not "blue". For example, "border", not "thin line colour".';
const LIST = '- "Save draft", not "OK"\n- "Send invoice", not "Submit"\n- "Delete photo", not "Yes"\n- "Keep editing", not "Cancel"';
const TABLE = '| Write | Not |\n|---|---|\n| `isPaid` | `paidFlag` |\n| `isOpen` | `open2` |\n| `hasNote` | `note_yes` |';
const CODE = '```\nround(2.5, 0)   not  Math.round(2.5)\nround(9.1, 1)   not  toFixed(9.1)\nround(4.4, 0)   not  parseInt(4.4)\n```';
const GOOD = 'Say what a chart shows. Good: "Rain doubled in May." Bad: "Rain chart." Good: "Half the seats were empty" Bad: "Seats" Good: "Tea outsold coffee". Bad: "Drinks".';
const count = t => sets(t).map(s => [s.lines, s.examples.length]);

function setup(text, crlf) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-ex-'))), root = path.join(base, 'shop'), dir = path.join(base, '.claude'), file = path.join(root, 'CLAUDE.md'), plan = path.join(base, 'plan.json');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true }); fs.mkdirSync(dir); fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
  const run = async (...a) => { const o = []; await main([...a, '--project', root], { dir, historyDir: path.join(base, 'tot', 'history'), print: s => o.push(s) }); return JSON.parse(o[o.length - 1]); };
  return { file, run, plan, draft: (...e) => { fs.writeFileSync(plan, JSON.stringify({ title: 'Shorter', edits: e.map(([old, now]) => ({ file: 'CLAUDE.md', old, new: now })) })); return run('draft', '--plan', plan); } };
}

test('finds a set of examples in text, a list, a table, code and good and bad pairs', () => {
  for (const [t, n] of [[TEXT, 4], [LIST, 4], [TABLE, 3], [CODE, 3], [GOOD, 3]]) assert.deepEqual(count(t).map(x => x[1]), [n], t);
});
test('text that isn’t a set of examples is left out', () => {
  for (const t of ['Use "red" for errors, not "pink". Use tabs.', '| Name | Looks after |\n|---|---|\n| Ana | Pay |\n| Ben | Search |\n| Cy | Stock |', '- Run `npm test`.\n- Run `npm run build`.\n- Copy `dist/` to `out/`.\n- Never push on a Friday.', 'The types are `loan`, `gift`, `sale` and `swap`.', '```\nnpm test\nnpm run build\nnpm start\n```']) assert.deepEqual(count(t), [], t);
});
test('an example that holds a rule of its own isn’t counted with the others', () => {
  assert.deepEqual(count(LIST + '\n- a button that costs money names the price, "Pay 4 euros", because the law asks for it'), [['1-5', 4]]);
});
test('one half still quoted counts, and a word used in a sentence doesn’t', () => {
  const s = sets(TEXT)[0].examples, n = t => quoted(s, t).length;
  assert.equal(n(TEXT), 4); assert.equal(n('Name a colour by what it is for: "warning", not "orange".'), 1);
  assert.equal(n('Name a colour by what it is for, never "orange", "light grey 2" or "blue".'), 3);
  assert.equal(n('Name a colour by what it is for, whether it is a link, a border or a warning.'), 0);
  assert.equal(n('Name a colour by what it is for: “Warning.”'), 1);
});
test('the short value inside a piece of code counts as that example', () => {
  const s = sets("```\n{ why: 'late' }   not  false\n{ why: 'lost' }   not  null\n{ why: 'torn' }   not  0\n```")[0].examples;
  assert.equal(quoted(s, 'Say why: `late`, `lost` or `torn`.').length, 3); assert.equal(quoted(s, "Say why: `{ why: 'late' }`.").length, 1);
});

test('draft: counts what each drafted trim still quotes, and changes nothing', async () => {
  const all = `# Shop\n\n## Colours\n\n${TEXT}\n\n## Buttons\n\nSay what it does.\n\n${LIST}\n`, x = setup(all);
  const r = await x.draft([TEXT, 'Name a colour by what it is for: "warning", not "orange", "light grey 2" or "blue".'], [LIST, '- "Send invoice", not "Submit"']);
  assert.deepEqual(r.sets, [{ file: 'CLAUDE.md', lines: '5', heading: 'Colours', examples: 4, stillQuoted: 3, quotes: ['warning / orange', 'light grey 2', 'blue'], cutMore: true }, { file: 'CLAUDE.md', lines: '11-14', heading: 'Buttons', examples: 4, stillQuoted: 1, quotes: ['Send invoice / Submit'] }]);
  assert.equal(r.cutMore, 1); assert.equal(r.applied, false); assert.match(r.next, /Shorten/); assert.equal(fs.readFileSync(x.file, 'utf8'), all);
  const ok = await x.draft([TEXT, 'Name a colour by what it is for: "warning", not "orange".']); assert.equal(ok.cutMore, 0); assert.match(ok.next, /at least half/);
  assert.match((await x.draft(['Say what it does.', 'Say what it does!'])).next, /by hand/);
  await assert.rejects(x.draft(), /needs "edits"/); await assert.rejects(x.draft(['Not there', 'x']), /word for word/);
});
test('draft: half left is enough, and one more is not', async () => {
  const x = setup(LIST), rows = LIST.split('\n');
  assert.equal((await x.draft([LIST, rows.slice(0, 2).join('\n')])).cutMore, 0); assert.equal((await x.draft([LIST, rows.slice(0, 3).join('\n')])).cutMore, 1);
  assert.equal((await x.draft([rows[3], '- Say what happens.'])).sets[0].stillQuoted, 3, 'the part an edit leaves alone counts too');
});
test('draft: examples moved to another edit of the same file still count, and so do Windows line ends', async () => {
  const text = `# Shop\n\nSay what it does.\n\n${LIST}\n`, x = setup(text, true);
  const r = await x.draft(['Say what it does.', 'Say what it does: "Save draft", "Send invoice" or "Delete photo".'], [LIST, '']); assert.equal(r.sets[0].stillQuoted, 3); assert.equal(r.cutMore, 1);
});
test('names: says how many examples a passage holds', async () => {
  const r = await setup(`# Shop\n\nPlain rule.\n\n${LIST}\n`).run('names', 'CLAUDE.md'); assert.deepEqual(r.passages.map(p => p.examples), [undefined, 4]);
});
test('apply: names a trim that still quotes most of its old examples, and only that', async () => {
  const x = setup(`${TEXT}\n\n${LIST}\n`); await x.draft([TEXT, TEXT.replace(/For example, /g, '')], [LIST, '- "Send invoice", not "Submit"']);
  const r = await x.run('apply', '--plan', x.plan); assert.equal(r.examplesLeft.length, 1); assert.equal(r.examplesLeft[0].stillQuoted, 4);
  await x.draft([LIST, '- "Send invoice", not "Submit"']); assert.equal((await x.run('apply', '--plan', x.plan)).examplesLeft, undefined);
});
test('the trim suggester uses the count before it shows a trim, and never its own', () => {
  assert.match(skill, /tot\.js" draft --plan/); assert.match(skill, /`cutMore`/); assert.match(skill, /not your own count/); assert.match(skill, /`examplesLeft`/); assert.ok(skill.indexOf('draft --plan') < skill.indexOf('Show the result'));
});
test('the trim suggester shows the full old text of every trim, and never a description of it', () => {
  assert.match(skill, /old text of every trim word for word, copied from `old`/); assert.match(skill, /tables, lists and long passages too/); assert.match(skill, /Never describe the old text/);
});
