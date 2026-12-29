'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { compare } = require('../src/core/rules');
const { main } = require('../src/core/cli'), { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), { build } = require('./fixture');

// Marks of one trim to one file, as "kept", "changed" and "missing" lists.
const check = (before, after, others = []) => compare([{ path: '/p/CLAUDE.md', before, after }], others);
const texts = r => ({ kept: r.kept.map(x => x.was), changed: r.changed.map(x => [x.was, x.now]), missing: r.missing.map(x => x.was) });

test('each must, never and always rule is marked kept, changed or missing', () => {
  const r = check('# X\n\n- Never commit to the main branch.\n- Always run the full set of tests before you say work is finished.\n- You must ask before a release.\n- Replies are short.\n',
    '# X\n\n- Never commit to the main branch.\n- Run the tests before you say work is finished.\n');
  assert.deepEqual(texts(r), { kept: ['Never commit to the main branch.'], changed: [['Always run the full set of tests before you say work is finished.', 'Run the tests before you say work is finished.']], missing: ['You must ask before a release.'] });
});

test('new line breaks, bold and a different bullet don’t count as a change', () => {
  const r = check('* **Never** push\r\n  straight to main.\r\n', '1. Never push straight to main\n');
  assert.deepEqual([r.kept.length, r.changed.length, r.missing.length], [1, 0, 0]);
});

test('new line breaks inside a quoted block don’t count as a change', () => {
  assert.equal(check('> You must target dev, not\n> the main branch.\n', '> You must target dev,\n> not the main branch.\n').kept.length, 1);
});

test('a rule inside a longer paragraph is found on its own', () => {
  const r = check('It broke in March. Never touch `db.js` by hand. It was a long day.\n', 'It broke in March.\n');
  assert.deepEqual(texts(r), { kept: [], changed: [], missing: ['Never touch `db.js` by hand.'] });
});

test('“do not” and “don’t” count as rules when they give an order, not when they describe', () => {
  const r = check('Do not edit the schema.\n\nIf it fails, don’t retry.\n\nVisitors don’t see this page.\n', 'x\n');
  assert.deepEqual(r.missing.map(x => x.was), ['Do not edit the schema.', 'If it fails, don’t retry.']);
});

test('items under “Never:” or a “Never” heading are rules too', () => {
  const list = check('Never:\n\n- commit to main\n- delete a backup\n\nOther notes.\n', 'Never:\n\n- commit to main\n\nOther notes.\n');
  assert.deepEqual(list.missing.map(x => [x.under, x.was]), [['Never:', 'delete a backup']]);
  const head = check('## Always\n\n- run the tests\n- ask first\n\n## Notes\n\n- blue is nice\n', '## Always\n\n- run the tests\n\n## Notes\n');
  assert.deepEqual(head.missing.map(x => [x.under, x.was]), [['Always', 'ask first']]);
});

test('an item moved from a “Never” list to an “Always” list isn’t kept', () => {
  const r = check('Never:\n- squash commits on merge\n\nAlways:\n- run the tests\n', 'Always:\n- squash commits on merge\n- run the tests\n');
  assert.ok(!r.kept.some(x => /squash/.test(x.was))); assert.ok(r.changed.concat(r.missing).some(x => /squash/.test(x.was)));
});

test('a similar rule that was already there doesn’t hide a lost one', () => {
  const r = check('- Never push to main without a review.\n- Never push to main on a Friday.\n', '- Never push to main on a Friday.\n');
  assert.deepEqual(r.missing.map(x => x.was), ['Never push to main without a review.']); assert.equal(r.changed.length, 0);
});

test('a word that turns a rule around is shown as changed, never as kept', () => {
  assert.deepEqual(texts(check('Always squash commits on merge.\n', 'Never squash commits on merge.\n')).changed, [['Always squash commits on merge.', 'Never squash commits on merge.']]);
});

test('a second copy can go, in the same file or in another file that loads', () => {
  assert.equal(check('Never do X here.\n\nNever do X here.\n', 'Never do X here.\n').missing.length, 0);
  const r = check('Never do X here.\n', '', [{ path: '/home/CLAUDE.md', text: '- Never do X here\n' }]);
  assert.deepEqual([r.missing.length, r.kept[0].in], [0, '/home/CLAUDE.md']);
});

test('a skill’s description and code are checked, a hidden comment isn’t', () => {
  const r = check('---\nname: x\ndescription: Deploys. Never use it on Fridays.\n---\n```\n# always run as root\n```\n<!-- never shown -->\n', '---\nname: x\ndescription: Deploys.\n---\n');
  assert.equal(r.missing.length, 2); assert.ok(r.missing.some(x => /Fridays/.test(x.was)) && r.missing.some(x => /as root/.test(x.was)));
});

test('a copy that is only in an example block doesn’t stand in for the rule', () => {
  const r = check('- Never skip the tests.\n\n```\n- Never skip the tests.\n```\n', '```\n- Never skip the tests.\n```\n');
  assert.deepEqual(r.missing.map(x => x.was), ['Never skip the tests.']);
});

test('a rule written three times counts once', () => {
  assert.equal(check('Never guess.\n\nNever guess.\n\nNever guess.\n', 'Never guess.\n').kept.length, 1);
});

test('settings files, new files and files with no rules give nothing to check', () => {
  assert.equal(compare([{ path: '/p/settings.json', before: '{"never":1}', after: '{}' }, { path: '/p/new.md', before: null, after: 'Never.' }], []), null);
  assert.equal(check('Hello there.\n\nBye.\n', 'Bye.\n\nHello there.\n'), null);
});

test('a rule in other strong words counts too, even deep inside a long sentence', () => {
  const was = 'It would help if any parcel that leaves the building has a label which is easy to read, and under no circumstances should the home address of the sender be printed on it, since only the city is allowed to show.';
  assert.deepEqual(texts(check(was + '\n', 'Give each parcel a label that is easy to read.\n')).missing, [was]);
  assert.deepEqual(texts(check(was + '\n', 'Give each parcel a label that is easy to read. Never print the home address of the sender on it. Only the city may show.\n')).missing, []);
  for (const s of ['Only the owner may delete a list.', 'On no account share the key.', 'At no time stop the queue.', 'In no case skip the backup.', 'Tabs are not allowed in tables.', 'Direct pushes are forbidden.', 'You should not reuse old ids.', 'You shouldn’t reuse old ids.', 'A login is required for reports.', 'Avoid inline styles.'])
    assert.deepEqual(texts(check(s + '\n', 'x\n')).missing, [s], s);
  for (const s of ['Only two customers use it.', 'It may rain in May.', 'The team avoids meetings.']) assert.deepEqual(check(s + '\n', 'x\n').missing, [], s);
});

test('other sentences that go are listed apart, so an instruction in plain words isn’t lost unseen', () => {
  const r = check('# X\n\nWe moved house in spring. Save names as last name, then first name.\n\nReplies say what happens next.\n\n- Use tabs in code.\n- Keep commits small and tidy.\n\n| Shop | Opens |\n|---|---|\n| North | 9 |\n', '# X\n\nKeep replies short.\n\n- Keep commits tidy and small.\n\nShops: North 9.\n');
  assert.deepEqual(r.alsoGone.map(x => x.was), ['We moved house in spring.', 'Save names as last name, then first name.', 'Replies say what happens next.', 'Use tabs in code.']); assert.deepEqual([r.kept.length, r.changed.length, r.missing.length], [0, 0, 0]);
  assert.deepEqual(check('Use tabs in code.\n\nMore.\n', 'More.\n', [{ path: '/p/other.md', text: 'Use tabs in code.\n' }]), null, 'still in another file that loads');
});

test('a ban whose new wording bans nothing is marked weaker', () => {
  const [a, b] = [check('Never send the weekly report to customers.\n', 'Send the weekly report to customers.\n'), check('Never send the weekly report to customers.\n', 'Don’t send the weekly report to customers.\n')];
  assert.equal(a.changed[0].weaker, true); assert.equal(b.changed[0].weaker, undefined);
});

const RULES = '\n## Shipping\n\nNever deploy on a Friday afternoon. Always tell Priya before a release goes out.\n';
test('the command shows the check beside the edit, before anything changes', async () => {
  const f = build(), md = path.join(f.root, 'CLAUDE.md'), said = []; fs.appendFileSync(md, RULES.replace(/\n/g, '\r\n'));
  const plan = path.join(f.base, 'p.json'); fs.writeFileSync(plan, JSON.stringify({ edits: [{ file: 'CLAUDE.md', old: RULES.slice(1), new: '## Shipping\n\nTell Priya before a release goes out.\n' }] }));
  await main(['apply', '--plan', plan, '--project', f.root], { dir: f.claude, historyDir: path.join(f.base, 'h'), print: s => said.push(s) });
  const r = JSON.parse(said[said.length - 1]).rules;
  assert.deepEqual(r.missing, [{ file: 'CLAUDE.md', rule: 'Never deploy on a Friday afternoon.' }]);
  assert.deepEqual(r.changed, [{ file: 'CLAUDE.md', was: 'Always tell Priya before a release goes out.', now: 'Tell Priya before a release goes out.' }]);
  assert.equal(r.kept, 1, 'the rule the edit didn’t touch'); assert.match(fs.readFileSync(md, 'utf8'), /Friday/);
});

test('the page’s preview holds the check, and removing a repeat loses no rule', async () => {
  const f = build(), home = path.join(f.base, 'tot'); fs.appendFileSync(path.join(f.root, 'CLAUDE.md'), RULES);
  const core = new Core({ dir: f.claude, historyDir: path.join(home, 'history') }), s = new Suggest({ core, daily: new Daily(home) }); await core.load();
  const p = core.projects.find(x => x.root === f.root), items = s.list(p).items, id = q => items.find(q).id;
  assert.deepEqual(s.preview(p, [id(t => t.title === 'Shipping')]).rules.missing.map(x => x.rule), ['Never deploy on a Friday afternoon.', 'Always tell Priya before a release goes out.']);
  const twice = s.preview(p, [id(t => t.kind === 'repeat')]).rules; assert.equal(twice.missing.length, 0); assert.ok(twice.kept >= 1);
  assert.equal(s.preview(p, [id(t => t.kind === 'skill')]).rules, null);
});
