'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { compare, summary } = require('../src/core/rules');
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

test('a rule in several files that change is counted once, however it ends', () => {
  const two = '# X\n\n- Never push to main.\n- Always run the tests.\n', files = (a, b, c) => [['a', a], ['b', b], ['c', c]].map(([n, after]) => ({ path: `/p/${n}.md`, before: two, after }));
  const n = r => [r.kept, r.changed, r.missing].map(x => x.length), s = (...a) => summary(compare(files(...a)), p => p);
  assert.deepEqual(n(compare(files(two + 'More.\n', two + 'More.\n', two + 'More.\n'))), [2, 0, 0]);
  assert.deepEqual(n(compare(files('# X\n', '# X\n', '# X\n'))), [0, 0, 2]);
  assert.deepEqual(n(compare(files('# X\n\n- Never push to main.\n', '# X\n', '# X\n\n- Run the tests, always.\n'))), [1, 1, 0]);
  const r = s(two + 'More.\n', '# X\n', '# X\n'); assert.equal(r.kept, 2); assert.deepEqual(r.keptIn.map(x => [x.rule, x.nowIn]), [['Never push to main.', '/p/a.md'], ['Always run the tests.', '/p/a.md']], 'the cut copies are still shown');
  const o = compare([{ path: '/p/a.md', before: 'Use tabs in code.\n', after: '' }, { path: '/p/b.md', before: 'Use tabs in code.\n', after: '' }]); assert.equal(o.alsoGone.length, 1);
});

test('the same item under two different “Never” lines is two rules', () => {
  const r = check('Never on a Friday:\n\n- deploy the shop\n\nNever without a review:\n\n- deploy the shop\n- change prices\n', 'Never on a Friday:\n\n- deploy the shop\n\nNever without a review:\n\n- change prices\n');
  assert.deepEqual(r.missing.map(x => [x.under, x.was]), [['Never without a review:', 'deploy the shop']]); assert.equal(r.kept.length, 2);
  const w = check('Never on a Friday:\n\n- deploy the shop\n', 'Never:\n\n- deploy the shop\n'); assert.deepEqual([w.kept.length, w.changed.length + w.missing.length], [1, 1], 'the “Never” line that changed is shown');
});

test('a “Never” line or heading over a list isn’t counted as one more rule', () => {
  assert.equal(check('Never:\n\n- commit to main\n- delete a backup\n\nBye.\n', 'Never:\n\n- commit to main\n- delete a backup\n').kept.length, 2);
  assert.equal(check('## Never\n\n- commit to main\n\nBye.\n', '**Never:**\n\n- commit to main\n').kept.length, 1, 'a heading and a line that say the same');
  assert.equal(check('## Never push to main\n\nBye.\n', '## Never push to main\n').kept.length, 1, 'a heading that is a rule itself');
  assert.equal(check('## Never push to main\n\n- It breaks the shop\n', '- It breaks the shop\n').missing.filter(x => x.was === 'Never push to main').length, 1);
  const r = check('Never:\n\n- commit to main\n', '- commit to main\n'); assert.equal(r.kept.length, 0); assert.equal(r.changed[0].weaker, true);
});

test('a “Never” line that changed or went is always shown, and its items aren’t called gone', () => {
  const n = r => [r.kept, r.changed, r.missing].map(x => x.length);
  const nest = check('Required before every release:\n\n- Always check these pages:\n  - the checkout page\n  - the home page\n', '- Always check these pages:\n  - the checkout page\n  - the home page\n'); assert.ok(nest.missing.some(x => /before every release/.test(x.was)));
  assert.equal(check('Never without a review:\n\n- Do not change these:\n  - the price list\n', 'Never on a Friday:\n\n- Do not change these:\n  - the price list\n').kept.length, 1);
  assert.ok(check('Never without a review:\n\n- Do not change these:\n  - the price list\n', 'Never on a Friday:\n\n- Do not change these:\n  - the price list\n').missing.some(x => /without a review/.test(x.was)));
  assert.equal(n(check('Never edit data_dir files:\n\n- by hand\n', 'Never edit datadir files:\n\n- by hand\n'))[1], 1);
  assert.deepEqual(n(check('Never do any of these:\n\n- deploy\n- rebase\n', 'Never:\n\n- deploy\n- rebase\n')), [2, 0, 1], 'only the line is reported');
  const s = check('Main is live. Never do these:\n\n- push to main\n- rebase\n', 'Never do these:\n\n- push to main\n- rebase\n'); assert.deepEqual([n(s), s.alsoGone.map(x => x.was)], [[2, 0, 0], ['Main is live.']]);
  assert.deepEqual(check('Never:\n\n- deploy\n- rebase\n\nBye.\n', 'Bye.\n').missing.map(x => [x.under, x.was]), [['Never:', 'deploy'], ['Never:', 'rebase']], 'a list of two that goes is two rules');
  assert.equal(check('Never commit secrets:\n\n- \n', '\n').missing.length, 1);
  assert.equal(check('- Always run npm test first:\n- Never use tabs\n', '\n').missing.length, 2, 'two items beside each other are two rules');
  const moved = check('Never without a review:\n\n- deploy\n- rebase\n', 'Never without a review:\n\n- rebase\n\nNever on a Friday:\n\n- deploy\n'); assert.equal(moved.kept.length, 1, 'an item moved under another line isn’t kept');
});

test('items that moved with a reworded line stand in for nothing else', () => {
  const a = check('Delete a backup weekly.\n\nNever do these:\n\n- delete a backup\n', 'Never:\n\n- delete a backup\n'); assert.deepEqual(a.alsoGone.map(x => x.was), ['Delete a backup weekly.']);
  const b = check('Always delete a backup weekly.\n\nNever do these:\n\n- delete a backup\n', 'Never:\n\n- delete a backup\n'); assert.ok(b.missing.some(x => x.was === 'Always delete a backup weekly.')); assert.equal(b.changed.length, 0);
  const nest = check('Required before every release:\n\n- Always check these pages:\n  - the checkout page\n  - the home page\n', '\n'); assert.ok(nest.missing.some(x => /before every release/.test(x.was)));
  const c = check('Never on a Friday:\n\n- deploy the shop\n\nNever without a review:\n\n- deploy the shop\n', 'Never on any Friday:\n\n- deploy the shop\n');
  assert.equal(c.kept.length, 1); assert.ok(c.missing.some(x => x.under === 'Never without a review:'), 'one new list can’t stand in for two');
});

test('lists that differ only in looks, or are merged or split, keep their items', () => {
  const pair = [{ path: '/p/a.md', before: '*Never do these:*\n\n- deploy the shop\n', after: 'Never:\n\n- deploy the shop\n' }, { path: '/p/b.md', before: 'NEVER do these:\n\n- deploy the shop\n', after: '' }];
  for (const c of [pair, [...pair].reverse()]) assert.equal(compare(c).kept.length, 1);
  const two = 'Never on a Friday:\n\n- deploy the shop\n- push to main\n\nNever without a review:\n\n- rebase\n- edit price lists\n', one = 'Never do these:\n\n- deploy the shop\n- push to main\n- rebase\n- edit price lists\n';
  const a = check(two, one), b = check(one, two); assert.equal(a.kept.length, 4); assert.equal(a.changed.length + a.missing.length, 2, 'both old lines are shown'); assert.equal(b.kept.length, 4); assert.equal(b.changed.length + b.missing.length, 1);
  const c = check('Never do these:\n\n- deploy\n', 'Never do these:\n\nNever:\n\n- deploy\n'); assert.equal(c.kept.length, 0, 'the old line is still there, so the item left its list');
});

test('an item that moves under a line that was already there is shown as reworded, and hides nothing', () => {
  const r = check('Delete a backup weekly.\n\nNever on a Friday:\n\n- delete a backup\n\nNever without a review:\n\n- rebase\n', 'Never without a review:\n\n- rebase\n- delete a backup\n');
  assert.deepEqual(r.alsoGone.map(x => x.was), ['Delete a backup weekly.']); assert.ok(r.missing.some(x => x.was === 'Never on a Friday:')); assert.equal(r.kept.length, 2);
  const copy = 'Never on a Friday:\n\n- delete a backup\n'; assert.equal(check('Delete a backup weekly.\n\n' + copy, copy + '\nNever without a review:\n\n- delete a backup\n').alsoGone.length, 1);
  const o = check('Never:\n\n- rebase\n- squash\n', 'Never do these:\n\n- rebase\n- squash\n', [{ path: '/p/o.md', text: 'Never:\n\n- delete backups\n' }]); assert.deepEqual([o.kept.length, o.changed.map(x => [x.under, x.nowUnder]), o.missing.length], [0, [['Never:', 'Never do these:'], ['Never:', 'Never do these:']], 0], 'the old line still stands elsewhere, so the items show the change');
});

test('lines and examples in several files are listed whatever the order', () => {
  const two = (a, b) => compare([{ path: '/p/a.md', before: a, after: '' }, { path: '/p/b.md', before: b, after: '' }]);
  for (const r of [two('## Use tabs in code\n', 'Use tabs in code.\n'), two('Use tabs in code.\n', '## Use tabs in code\n')]) assert.deepEqual(r.alsoGone.map(x => x.was), ['Use tabs in code.']);
  const r = compare([{ path: '/p/a.md', before: '```\n- Never skip the tests.\n```\n', after: '' }, { path: '/p/b.md', before: '- Never skip the tests.\n\nBye.\n', after: '- Never skip the tests.\n' }]); assert.deepEqual([r.kept.map(x => x.in), r.missing.length], [['/p/b.md'], 0]);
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
