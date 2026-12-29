'use strict';
// Cloud chats leave their numbers in a private repository, and this computer pulls them into a folder.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const { Core } = require('../src/core/index'), { Daily } = require('../src/core/daily'), { Mailbox, summaries, clean, findMailbox, MARK } = require('../src/core/mailbox'), page = require('../src/core/page');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const base0 = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tot-mail-')));
function machine(base, name, id) {
  const at = path.join(base, name), dir = path.join(at, '.claude'), root = path.join(at, 'work', 'gym-app'), log = path.join(dir, 'projects', 'x', id + '.jsonl'), t = Date.now(); fs.mkdirSync(path.join(root, '.git'), { recursive: true }); fs.mkdirSync(path.dirname(log), { recursive: true });
  const row = (n, cwd, o) => JSON.stringify({ cwd, uuid: id + n, timestamp: new Date(t - 9e4 + n * 1000).toISOString(), ...o }), rows = [row(0, path.join(at, 'work'), { type: 'user', promptId: 'p', message: { role: 'user', content: 'My secret plan' } })];
  const say = n => { rows.push(row(n, root, { type: 'assistant', message: { id: id + 'm' + n, model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000 * n, output_tokens: 10 }, content: [{ type: 'text', text: 'private answer' }] } })); fs.writeFileSync(log, rows.join('\n') + '\n'); };
  say(1); say(2); const home = path.join(at, 'tot'), core = new Core({ dir, historyDir: path.join(home, 'history') }), daily = new Daily(home);
  return { at, say, core, daily, home, box: new Mailbox({ core, daily, gap: 0, settle: 0 }) };
}
const A = 'aaaaaaaa-1111', B = 'bbbbbbbb-2222';
async function setup() { const base = base0(), repo = path.join(base, 'box.git'); git(base, 'init', '-q', '--bare', '-b', 'main', repo); const pc = machine(base, 'pc', 'cccccccc-3333'); await pc.box.connect(repo); const cloud = (n, id) => { const m = machine(base, n, id); git(path.join(m.at, 'work'), 'clone', '-q', repo, 'data'); return m; }; return { base, repo, pc, cloud }; }

test('cloud chats arrive in the folder on this computer, and grow with each reply', async () => {
  const s = await setup(), a = s.cloud('a', A), b = s.cloud('b', B);
  assert.deepEqual(await Promise.all([a.box.leave([path.join(a.at, 'work')]), b.box.leave([path.join(b.at, 'work')])]), [true, true], 'two at once both get through');
  await s.pc.box.pull(true); assert.deepEqual(s.pc.box.chats().map(c => c.id).sort(), [A, B]); assert.deepEqual(fs.readdirSync(path.join(s.pc.home, 'cloud')).sort(), [A + '.json', B + '.json']);
  assert.equal(await a.box.leave([path.join(a.at, 'work')]), false, 'nothing new, nothing sent'); a.say(5); assert.equal(await a.box.leave([path.join(a.at, 'work')]), true); await s.pc.box.pull(true);
  const c = s.pc.box.chats().find(x => x.id === A); assert.equal(c.tokens, 1010 + 2010 + 5010); assert.equal(c.project, 'gym-app', 'named after where it worked, not where it started'); assert.ok(c.cost > 0 && Math.abs(Object.values(c.parts).reduce((x, y) => x + y, 0) - c.cost) < 0.001);
});

test('only the named fields are sent, never a message', async () => {
  const s = await setup(), a = s.cloud('a', A); await a.box.leave([path.join(a.at, 'work')]); const text = git(s.repo, 'show', `main:chats/${A}.json`);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['version', 'id', 'project', 'began', 'last', 'runs', 'steps', 'helpers', 'tokens', 'cost', 'parts']); assert.doesNotMatch(text, /secret|private answer|claude-opus|work/);
});

test('without the repository in the chat, or after disconnecting, nothing is sent', async () => {
  const s = await setup(), m = machine(s.base, 'lone', A); assert.equal(findMailbox([path.join(m.at, 'work')]), null); assert.equal(await m.box.leave([path.join(m.at, 'work')]), false);
  const a = s.cloud('a', B); await s.pc.box.disconnect(); assert.equal(s.pc.box.status(), null); assert.equal(await a.box.leave([path.join(a.at, 'work')]), false); assert.doesNotMatch(git(s.repo, 'ls-tree', '-r', '--name-only', 'main'), /chats|mailbox/);
});

test('refuses a public repository, one with other files, and can’t tell means no', async () => {
  const s = await setup(), m = machine(s.base, 'x', A), say = status => { m.box.ask = async () => ({ status }); return m.box.connect('https://github.com/me/data'); };
  await assert.rejects(say(200), /public/); await assert.rejects(say(500), /couldn’t be asked/);
  const other = path.join(s.base, 'other'); git(s.base, 'init', '-q', '-b', 'main', other); fs.writeFileSync(path.join(other, 'app.js'), 'x'); git(other, 'add', '-A'); git(other, '-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-qm', 'x');
  await assert.rejects(m.box.connect(other), /other files/); assert.equal(m.box.status(), null);
});

test('what comes from the repository is checked before it’s kept', async () => {
  const good = { id: A, project: 'p\u0007', began: 1, last: 2, runs: 1, steps: 1, helpers: 0, tokens: 5, cost: 1, parts: { docs: 1, evil: 3, code: 'x' }, extra: 'y' };
  assert.deepEqual(clean(good), { version: 1, id: A, project: 'p ', began: 1, last: 2, runs: 1, steps: 1, helpers: 0, tokens: 5, cost: 1, parts: { docs: 1 } });
  for (const bad of [null, { ...good, id: '../../x' }, { ...good, tokens: -1 }, { ...good, cost: 'x' }, { ...good, parts: null }]) assert.equal(clean(bad), null);
});

test('the button pulls, and a mailbox that can’t be reached doesn’t stop the page', async () => {
  const s = await setup(), a = s.cloud('a', A); await a.box.leave([path.join(a.at, 'work')]); s.pc.daily.set({ live: false });
  const server = page.create({ core: s.pc.core, daily: s.pc.daily, mailbox: s.pc.box, key: 'k' }), port = await page.listen(server, 0), ask = async (w, body) => { const r = await fetch(`http://127.0.0.1:${port}${w}`, { method: body ? 'POST' : 'GET', headers: { 'X-Page-Key': 'k' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
  try {
    assert.equal((await ask('/cloud'))[1].chats.length, 0); assert.equal((await ask('/update', {}))[0], 200); assert.equal((await ask('/cloud'))[1].chats.length, 1);
    fs.renameSync(s.repo, s.repo + '-gone'); assert.equal((await ask('/update', {}))[0], 200); const c = (await ask('/cloud'))[1]; assert.equal(c.chats.length, 1); assert.ok(c.error); assert.equal((await ask('/mailbox', { repo: 5 }))[0], 400);
  } finally { server.close(); server.closeAllConnections(); }
});
