'use strict';
// The same words can be two rules: in two places of a file, or about two names
// that differ only in capitals. Neither may be offered as a spare copy, and a
// review may not say that one of them stays when it goes.
const test = require('node:test'), assert = require('node:assert');
const { findTrims } = require('../src/core/trims'), { compare, summary } = require('../src/core/rules'), report = require('../src/core/report');

const RULE = 'Never run the installer without reading its output before you publish.';
const setup = (...texts) => ({ files: texts.map((text, i) => ({ path: `/x/${i ? `R${i}` : 'CLAUDE'}.md`, text, scope: 'project', editable: true })), skills: [] });
const repeats = (...texts) => findTrims(setup(...texts)).filter(t => t.kind === 'repeat');
const TWO = `# App\n\n## Windows\n\n### Release\n\n- ${RULE}\n\n## Linux\n\n### Release\n\n- ${RULE}\n`;

test('the same words under two sections with an equal last heading are not a sure repeat', () => {
  const [t, ...more] = repeats(TWO); assert.equal(more.length, 0); assert.equal(t.group, 'yours');
  assert.match(t.check, /“Windows > Release”.*“Linux > Release”/);
  const [d] = report.duplicates({ name: 'x', root: require('os').tmpdir() }, setup(TWO)).wordForWord; assert.match(d.check, /“Windows > Release”.*“Linux > Release”/);
});

test('a copy in the same section is still a sure repeat, also in another file with the same headings', () => {
  assert.deepEqual(repeats(`# App\n\n## Release\n\n- ${RULE}\n- ${RULE}\n`).map(t => t.group), ['suggested']);
  const one = `# App\n\n## Release\n\n- ${RULE}\n`; assert.deepEqual(repeats(one, one).map(t => t.group), ['suggested']);
});

test('a heading of the same level or higher ends the one before it', () => {
  const text = `# A\n\n## One\n\n### Deep\n\nSome words.\n\n## Two\n\n- ${RULE}\n\n# B\n\n## Two\n\n- ${RULE}\n`;
  assert.match(repeats(text)[0].check, /“A > Two”.*“B > Two”/);
});

test('names that differ only in capitals are different rules, a capital that starts the sentence is not', () => {
  const two = (a, b) => repeats(`# A\n\n- ${a}\n- ${b}\n`).length;
  assert.equal(two('Always set the DataRoot value in the settings file first.', 'Always set the DATAROOT value in the settings file first.'), 0);
  assert.equal(two('DataRoot must be set in the settings file before anything else.', 'dataRoot must be set in the settings file before anything else.'), 0);
  assert.equal(two('Always set the DataRoot value in the settings file first.', 'always set the DataRoot value in the settings file first.'), 1);
});

test('the review shows the copy that goes when the same rule stays in another section', () => {
  const after = TWO.slice(0, TWO.lastIndexOf('- ')), r = summary(compare([{ path: '/x/CLAUDE.md', before: TWO, after }]), f => f);
  assert.equal(r.kept, 1); assert.deepEqual(r.changed, [{ file: '/x/CLAUDE.md', was: `Linux > Release: ${RULE}`, now: `Windows > Release: ${RULE}`, weaker: undefined }]); assert.equal(r.missing.length, 0);
});

test('a rule that only moved, or whose heading got another name, still counts as kept', () => {
  const r = (before, after) => compare([{ path: '/x/CLAUDE.md', before, after }]), one = h => `# App\n\n## ${h}\n\n- ${RULE}\n`;
  for (const x of [r(one('Release'), one('Releases')), r(TWO, TWO.replace('## Linux', '## Linux and Mac'))]) assert.deepEqual([x.changed.length, x.missing.length], [0, 0]);
  const spare = `# App\n\n## Release\n\n- ${RULE}\n- ${RULE}\n`, cut = r(spare, one('Release')); assert.deepEqual([cut.kept.length, cut.changed.length, cut.missing.length], [1, 0, 0]);
});

test('the title of the project’s main file is the project’s name, so it doesn’t make another place', () => {
  const main = `# Shop\n\n## Rules\n\n- ${RULE}\n`, more = `## Rules\n\n- ${RULE}\n- Ask before adding a package.\n`;
  const files = (a, b, x = {}) => ({ files: [{ path: '/x/CLAUDE.md', text: a, scope: 'project', editable: true, ...x }, { path: '/x/.claude/rules/more.md', text: b, scope: 'project', editable: true, rule: true }], skills: [] }), group = (...a) => findTrims(files(...a)).filter(t => t.kind === 'repeat').map(t => t.group);
  assert.deepEqual(group(main, more), ['suggested']);
  assert.equal(report.duplicates({ name: 'x', root: require('os').tmpdir() }, files(main, more)).wordForWord[0].check, undefined);
  const r = compare([{ path: '/x/.claude/rules/more.md', before: more, after: more.replace(`- ${RULE}\n`, '') }], files(main, more).files); assert.deepEqual([r.kept.length, r.changed.length], [1, 0]);
  // A title says what a file is about when it's another file, a subfolder's, or one of several.
  assert.deepEqual(group(main, '# Windows\n\n' + more), ['yours']); assert.deepEqual(group(main, more, { from: 'web' }), ['yours']); assert.deepEqual(group(main + '\n# Linux\n\nWords.\n', more), ['yours']);
});

// Text that parts a file without a # in front of it parts it all the same.
test('the same words under other kinds of headings and introducing lines are never a sure repeat', () => {
  const two = (a, b) => `# App\n\n${a}- ${RULE}\n- Another line that is only here.\n\n${b}- ${RULE}\n- One more line.\n`, sure = t => repeats(t).filter(x => x.group === 'suggested').length;
  for (const [a, b] of [['**Do:**\n\n', '**Never:**\n\n'], ['**Windows**\n\n', '**Mac**\n\n'], ['__Windows__\n\n', '__Mac__\n\n'], ['Windows\n-------\n\n', 'Mac\n---\n\n'], ['Windows\n=======\n\n', 'Mac\n===\n\n'], ['<windows>\n\n', '</windows>\n\n<mac>\n\n'], ['Do all of these things:\n', 'Never do any of these things —\n'], ['On Windows:\n\n', 'On a Mac:\n\n']]) assert.equal(sure(two(a, b)), 0, a + b);
  assert.equal(sure(`# App\n\n- ${RULE}\n- Something else here.\nNever:\n- ${RULE}\n`), 0);
  const code = c => `${RULE}\n\n\`\`\`\n${c}\n\`\`\`\n\n`; assert.equal(sure(`# App\n\n${code('one')}${code('two')}`), 0);
  // The same one twice is still one.
  for (const a of ['**Windows**\n\n', 'Windows\n-------\n\n', 'On Windows:\n\n', '<windows>\n\n']) assert.equal(sure(two(a, a)), 1, a);
  assert.equal(sure(two('', '')), 1); assert.equal(sure(two('Some words.\n\n---\n\n', 'Other words.\n\n---\n\n')), 1, 'a line across the page is no heading');
});
test('the review shows a rule that went from under another introducing line or kind of heading', () => {
  for (const [a, b, name] of [['On Windows:\n\n', 'On a Mac:\n\n', 'On a Mac'], ['**Windows**\n\n', '**Mac**\n\n', 'Mac'], ['Windows\n-------\n\n', 'Mac\n---\n\n', 'Mac'], ['<windows>\n\n', '</windows>\n\n<mac>\n\n', 'mac']]) {
    const before = `# App\n\n${a}- ${RULE}\n\n${b}- ${RULE}\n- Another line.\n`, i = before.lastIndexOf(`- ${RULE}\n`), r = summary(compare([{ path: '/x/CLAUDE.md', before, after: before.slice(0, i) + before.slice(i + RULE.length + 3) }]), f => f);
    assert.equal(r.changed.length, 1, a); assert.ok(r.changed[0].was.includes(name), r.changed[0].was); assert.equal(r.missing.length, 0);
  }
});
test('tags with other attributes, italic headings, a paragraph after a line with a colon, and a list after code are other places', () => {
  const sure = t => repeats(t).filter(x => x.group === 'suggested').length, tag = `# App\n\n<rules os="windows">\n- ${RULE}\n</rules>\n\n<rules os="mac">\n- ${RULE}\n</rules>\n`;
  for (const t of [tag, `# App\n\n*Windows*\n\n- ${RULE}\n\n*Mac*\n\n- ${RULE}\n`, `# App\n\n***Windows***\n\n- ${RULE}\n\n***Mac***\n\n- ${RULE}\n`, `# App\n\nOn Windows:\n\n${RULE}\n\nOn a Mac:\n\n${RULE}\n`, `# App\n\nFor hotfixes:\n- ${RULE}\n\n\`\`\`\nrun\n\`\`\`\n\n- ${RULE}\n`]) assert.equal(sure(t), 0, t);
  const gone = compare([{ path: '/x/CLAUDE.md', before: tag, after: tag.slice(0, tag.indexOf('<rules os="mac">')) }]); assert.equal(gone.changed.length, 1); assert.match(gone.changed[0].under, /mac/);
});
test('taking out a line across the page isn’t lost text', () => {
  const t = `# App\n\nWords.\n\n---\n\n## One\n\n- ${RULE}\n\n* * *\n\n## Two\n\nMore words.\n`, r = compare([{ path: '/x/CLAUDE.md', before: t, after: t.replace('---\n\n', '').replace('* * *\n\n', '') }]); assert.deepEqual([r.alsoGone.length, r.changed.length, r.missing.length, r.kept.length], [0, 0, 0, 1]);
});
