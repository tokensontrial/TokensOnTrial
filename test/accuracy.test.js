'use strict';
// Cases where a suggestion would be wrong advice, or a count would be off.
// Each one was found by checking the plugin against Claude Code's documentation
// and against real token counts in session logs.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Suggest } = require('../src/core/suggest'), { Tools } = require('../src/core/tools');
const report = require('../src/core/report'), md = require('../src/core/markdown'), { build } = require('./fixture');

const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const logs = f => path.join(f.claude, 'projects', 'recipe-box');
const wipe = f => { for (const x of fs.readdirSync(logs(f))) fs.unlinkSync(path.join(logs(f), x)); };
// One short session, i days old, with the given opening pieces and tool calls.
function session(f, i, { opening = [], uses = [], cwd = f.root, model = 'claude-opus-5-6', said = 'hi' } = {}) {
  const ts = new Date(Date.now() - i * 864e5).toISOString(), usage = { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 40000, output_tokens: 50 };
  put(path.join(logs(f), `n${i}.jsonl`), [{ type: 'user', cwd, timestamp: ts, message: { role: 'user', content: said } }, ...opening.map(a => ({ type: 'attachment', cwd, timestamp: ts, attachment: a })),
    { type: 'assistant', cwd, timestamp: ts, message: { id: 'n' + i, model, usage, content: [{ type: 'text', text: 'ok' }, ...uses.map((u, k) => ({ type: 'tool_use', id: `t${i}-${k}`, ...u }))] } }].map(r => JSON.stringify(r)).join('\n') + '\n');
}
const tools = names => ({ type: 'deferred_tools_delta', addedNames: names, addedLines: names });
async function open(f) {
  const core = new Core({ dir: f.claude, historyDir: f.history }), daily = new Daily(path.join(f.base, 'tot')); await core.load();
  const p = core.projects.find(x => x.root === f.root), s = new Suggest({ core, daily }), all = s.all(p);
  return { core, p, s, all, suggested: all.items.filter(t => t.group === 'suggested'), setup: () => core.setupOf(p) };
}

test('1. the same sentence in a different place is not offered as a repeat to cut', async () => {
  const f = build(); fs.unlinkSync(path.join(f.root, 'CLAUDE.local.md'));
  put(path.join(f.root, 'CLAUDE.md'), '# App\n\n## Staging\n\n- Run the database migration by hand before each deploy.\n\n## Production\n\n- Run the database migration by hand before each deploy.\n\n## Git\n\nNever:\n\n- push straight to the release branch without a review\n\nAsk first:\n\n- push straight to the release branch without a review\n\n## Style\n\n- Keep every reply short and lead with the answer to the question.\n- Keep every reply short and lead with the answer to the question.\n');
  const x = await open(f), repeats = x.all.items.filter(t => t.kind === 'repeat'), lines = fs.readFileSync(path.join(f.root, 'CLAUDE.md'), 'utf8').split('\n');
  const cutLines = t => x.all.raw.get(t.id).cuts.map(c => c.start + 1);
  // Only the copy that sits right beside its twin, under one heading, is a sure repeat.
  const sure = repeats.filter(t => t.group === 'suggested').flatMap(cutLines);
  assert.deepEqual(sure, [lines.lastIndexOf('- Keep every reply short and lead with the answer to the question.') + 1]);
  // “Never” and “Ask first” make two different rules of the same words: never a cut.
  const ask = lines.lastIndexOf('- push straight to the release branch without a review') + 1;
  assert.ok(!repeats.flatMap(cutLines).includes(ask));
  // Under another heading it may mean something else there, so it's the person's call, with the reason.
  const unsure = repeats.filter(t => t.group === 'yours');
  assert.deepEqual(unsure.flatMap(cutLines), [lines.lastIndexOf('- Run the database migration by hand before each deploy.') + 1]);
  assert.match(unsure[0].check, /Staging.*Production/);
  const d = report.duplicates(x.p, x.setup()).wordForWord, lead = d.find(r => /release branch/.test(r.text)), head = d.find(r => /migration/.test(r.text)), same = d.find(r => /Keep every reply/.test(r.text));
  assert.equal(lead.edit, null); assert.match(lead.keepBoth, /Never.*Ask first/);
  assert.match(head.check, /Staging.*Production/); assert.ok(head.edit);
  assert.ok(same.edit && !same.check && !same.keepBoth);
});

test('2. a skill made after the sessions in the logs is not called unused', async () => {
  const f = build();
  put(path.join(f.root, '.claude', 'skills', 'brand-new', 'SKILL.md'), '---\nname: brand-new\ndescription: Made five minutes ago for the job that starts tomorrow, with quite a long description.\n---\nx\n');
  const x = await open(f), fresh = x.all.items.find(t => t.kind === 'skill' && t.name === 'brand-new'), old = x.all.items.find(t => t.kind === 'skill' && t.name === 'import-recipes');
  assert.equal(fresh.group, 'yours'); assert.equal(fresh.sessions, 0);
  assert.equal(old.group, 'suggested'); assert.equal(old.sessions, 6);
  // When the log names the skills a session had, that decides it, whatever the file's date says.
  wipe(f); const listing = names => ({ type: 'skill_listing', names, content: names.map(n => `- ${n}: does things`).join('\n') });
  for (let i = 0; i < 8; i++) session(f, i, { opening: [listing(i < 2 ? ['import-recipes', 'brand-new'] : ['import-recipes'])] });
  fs.utimesSync(path.join(f.root, '.claude', 'skills', 'brand-new', 'SKILL.md'), new Date(Date.now() - 90 * 864e5), new Date(Date.now() - 90 * 864e5));
  const y = await open(f), again = y.all.items.find(t => t.name === 'brand-new');
  assert.equal(again.sessions, 2); assert.equal(again.group, 'yours');
  assert.equal(y.all.items.find(t => t.name === 'import-recipes').sessions, 8);
});

test('3. a connector that only a few sessions loaded is not called unused', async () => {
  const f = build(); wipe(f);
  for (let i = 0; i < 8; i++) session(f, i, { opening: [tools(i === 0 ? ['mcp__Docs__search', 'mcp__Old__find'] : ['mcp__Old__find'])] });
  const x = await open(f), names = x.suggested.filter(t => t.kind === 'connector').map(t => t.name);
  assert.deepEqual(names, ['Old']);
  const c = report.connectors(x.p, x.core.adapter, x.core.dir).connectors;
  assert.equal(c.find(v => v.key === 'Docs').enough, false); assert.equal(c.find(v => v.key === 'Old').enough, true);
});

test('4. a skill that a helper agent loads by name is not offered for hiding', async () => {
  const f = build();
  put(path.join(f.root, '.claude', 'agents', 'importer.md'), '---\nname: importer\ndescription: Imports recipes\nskills:\n  - import-recipes\n---\nx\n');
  put(path.join(f.claude, 'agents', 'writer.md'), '---\nname: writer\ndescription: Writes\nskills: [draw-diagram, "missing-one"]\n---\nx\n');
  const x = await open(f), skills = x.all.items.filter(t => t.kind === 'skill').map(t => t.name);
  assert.ok(!skills.includes('import-recipes')); assert.ok(!skills.includes('draw-diagram'));
  const a = report.audit(x.p, x.setup(), x.core.sessions).items.find(i => i.name === 'Skill import-recipes');
  assert.equal(a.command, undefined); assert.match(a.why, /importer/);
  assert.deepEqual(report.ownSkills(x.p, x.setup()).skills.find(s => s.name === 'import-recipes').loadedByAgents, ['importer']);
});

test('5. reading a connector’s resources or running its prompt counts as using it', async () => {
  const f = build(); wipe(f);
  for (let i = 0; i < 8; i++) session(f, i, { opening: [tools(['mcp__Wiki__read', 'mcp__Notes__add', 'mcp__Idle__x'])], uses: i ? [{ name: 'ReadMcpResourceTool', input: { server: 'Wiki', uri: 'wiki://home' } }] : [{ name: 'ListMcpResourcesTool', input: { server: 'Wiki' } }], said: i === 3 ? '<command-name>/mcp__Notes__daily</command-name>' : 'hi' });
  const x = await open(f), c = report.connectors(x.p, x.core.adapter, x.core.dir).connectors;
  assert.equal(c.find(v => v.key === 'Wiki').calls, 8); assert.equal(c.find(v => v.key === 'Notes').calls, 1);
  assert.deepEqual(x.suggested.filter(t => t.kind === 'connector').map(t => t.name), ['Idle']);
});

test('6. a connector whose name has two underscores in it keeps its whole name', async () => {
  const f = build(); wipe(f);
  put(path.join(f.root, '.mcp.json'), JSON.stringify({ mcpServers: { 'my__srv': { command: 'x' }, my: { command: 'y' } } }));
  for (let i = 0; i < 8; i++) session(f, i, { opening: [tools(['mcp__my__srv__search', 'mcp__my__list', 'mcp__other__get__all'])], uses: [{ name: 'mcp__my__srv__search', input: {} }] });
  const x = await open(f), c = report.connectors(x.p, x.core.adapter, x.core.dir).connectors, by = k => c.find(v => v.key === k);
  assert.equal(by('my__srv').calls, 8); assert.equal(by('my__srv').tools, 1);
  assert.equal(by('my').calls, 0); assert.equal(by('my').tools, 1);
  // With no setup that knows better, the name ends at the first pair of underscores.
  assert.equal(by('other').tools, 1);
  assert.deepEqual(x.suggested.filter(t => t.kind === 'connector').map(t => t.name).sort(), ['my', 'other']);
});

test('7. files that claudeMdExcludes leaves out are not counted or trimmed', async () => {
  const f = build();
  put(path.join(f.root, '.claude', 'settings.local.json'), JSON.stringify({ claudeMdExcludes: ['**/CLAUDE.local.md'] }));
  put(path.join(f.root, '.claude', 'rules', 'old', 'legacy.md'), 'Use tabs in every legacy file.\n'); put(path.join(f.root, '.claude', 'rules', 'style.md'), 'Use two spaces.\n');
  put(path.join(f.claude, 'settings.json'), JSON.stringify({ claudeMdExcludes: [path.join(fs.realpathSync(f.root), '.claude', 'rules', 'old').replace(/\\/g, '/') + '/**'] }));
  const x = await open(f), files = x.setup().files.map(v => path.relative(fs.realpathSync(f.root), v.path).replace(/\\/g, '/'));
  assert.deepEqual(files.sort(), ['.claude/rules/style.md', 'CLAUDE.md']);
  assert.ok(!x.all.items.some(t => /CLAUDE\.local\.md/.test(t.file || '')));
});

test('8. files load from where sessions start, AGENTS.md is found in .claude too, and a rule’s settings block is not counted', async () => {
  let f = build(); wipe(f);
  put(path.join(f.root, 'api', 'CLAUDE.md'), '- Always use the house style for every endpoint name in here.\n'); put(path.join(f.root, 'web', 'CLAUDE.md'), '- Web only.\n');
  for (let i = 0; i < 6; i++) session(f, i, { cwd: path.join(f.root, 'api') });
  let x = await open(f), names = x.core.project(x.p.key, 0).loads.map(l => l.name.replace(/\\/g, '/'));
  assert.ok(names.includes('api/CLAUDE.md')); assert.ok(!names.includes('web/CLAUDE.md'));
  assert.equal(x.setup().files.find(v => /api.CLAUDE\.md$/.test(v.path)).from, 'api');

  f = build(); for (const n of ['CLAUDE.md', 'CLAUDE.local.md']) fs.unlinkSync(path.join(f.root, n));
  put(path.join(f.root, 'AGENTS.md'), 'Agents at the top.\n'); put(path.join(f.root, '.claude', 'AGENTS.md'), 'Agents inside.\n');
  put(path.join(f.root, '.claude', 'rules', 'x.md'), '---\nowner: ' + 'z'.repeat(400) + '\n---\nshort\n');
  x = await open(f); const loads = x.core.project(x.p.key, 0).loads, rel = l => l.name.replace(/\\/g, '/');
  assert.ok(loads.some(l => rel(l) === 'AGENTS.md')); assert.ok(loads.some(l => rel(l) === '.claude/AGENTS.md'));
  assert.ok(loads.find(l => rel(l) === '.claude/rules/x.md').tokens <= 3);
  // Any CLAUDE.md in the folder takes the place of AGENTS.md, unless the setting asks for both.
  put(path.join(f.root, 'CLAUDE.local.md'), 'Mine.\n');
  assert.ok(!(await open(f)).setup().files.some(v => /AGENTS\.md$/.test(v.path)));
  put(path.join(f.claude, 'settings.json'), JSON.stringify({ pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } } }));
  assert.equal((await open(f)).setup().files.filter(v => /AGENTS\.md$/.test(v.path)).length, 2);
  put(path.join(f.claude, 'settings.json'), JSON.stringify({ pluginConfigs: { 'agents-md@builtin': { options: { instructionFiles: 'claude-md' } } } })); fs.unlinkSync(path.join(f.root, 'CLAUDE.local.md'));
  assert.equal((await open(f)).setup().files.filter(v => /AGENTS\.md$/.test(v.path)).length, 0);
});

test('9. token estimates use the measured rates, by kind of text and by model', async () => {
  // Measured in real sessions on the newer models: about 3.5 characters a token
  // for CLAUDE.md text, 3.0 for the skill list and 2.2 for connectors.
  assert.equal(md.estimateTokens('x'.repeat(3500)), 1000);
  assert.equal(md.estimate(3000, 'list'), 1000); assert.equal(md.estimate(2200, 'connector'), 1000);
  // Models before 4.7 count about 30% fewer tokens for the same text.
  assert.equal(md.estimate(3500, 'prose', 'claude-sonnet-4-6'), 769); assert.equal(md.estimate(3500, 'prose', 'claude-haiku-4-5-20251001'), 769); assert.equal(md.estimate(3500, 'prose', 'claude-3-5-sonnet-20241022'), 769);
  for (const m of ['claude-opus-4-7', 'claude-sonnet-5-5', 'claude-mythos-5-2', 'claude-fable-5-2', 'claude-haiku-5-5', 'something-new', '']) assert.equal(md.estimate(3500, 'prose', m), 1000, m);
  const text = '# Notes\n\n' + 'All of this is plain prose about the project. '.repeat(100);
  let f = build(); fs.unlinkSync(path.join(f.root, 'CLAUDE.local.md')); put(path.join(f.root, 'CLAUDE.md'), text); wipe(f);
  const con = { type: 'deferred_tools_delta', addedNames: ['mcp__Docs__search'], addedLines: ['x'.repeat(2199)] };
  for (let i = 0; i < 6; i++) session(f, i, { opening: [con] });
  let x = await open(f); const size = () => x.core.project(x.p.key, 0).loads.find(l => l.name === 'CLAUDE.md').tokens;
  assert.equal(size(), Math.round(text.length / 3.5));
  assert.equal(report.connectors(x.p, x.core.adapter, x.core.dir).connectors.find(c => c.key === 'Docs').tokens, 1000);
  wipe(f); for (let i = 0; i < 6; i++) session(f, i, { opening: [con], model: 'claude-sonnet-4-6' });
  x = await open(f); assert.equal(size(), Math.round(text.length / 3.5 / 1.3));
  assert.equal(report.connectors(x.p, x.core.adapter, x.core.dir).connectors.find(c => c.key === 'Docs').tokens, 769);
});
