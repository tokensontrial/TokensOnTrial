'use strict';
// What a project in the Claude app used online. Those chats leave no logs on
// this computer, so a Claude in the project looks the totals up and hands them
// over in a file. They're kept apart from everything this plugin counts itself.
const fs = require('fs'), path = require('path');
const { remove } = require('./remove');
const { writeFile } = require('./history'), { totalOf } = require('./mailbox');
const MOST = 1000, KINDS = ['chat', 'task'], GOING = ['chat', 'task', 'call'], LONGEST = 2 * 36e5, QUIET = 6e5, SHOWN = 300;
const fail = m => { throw new Error(m); };
const fileOf = home => path.join(home, 'online.json');
const kept = home => { try { const v = JSON.parse(fs.readFileSync(fileOf(home), 'utf8')); return v && typeof v.projects === 'object' && v.projects ? v : { projects: {} }; } catch { return { projects: {} }; } };
const clean = (s, what) => { const t = typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : ''; if (!t || t.length > 200) fail(`Every ${what} needs a name of up to 200 characters.`); return t; };

// Adds to what is already there. A chat that is handed over again replaces its
// older total, as each total covers the chat from its start.
function add(home, v, now = Date.now()) {
  if (v && typeof v === 'object' && v.working !== undefined && v.items === undefined) return going(home, v, now);
  if (!v || typeof v !== 'object' || !Array.isArray(v.items) || !v.items.length || v.items.length > MOST) fail('The file needs "project", "lookedUp" and "items", a list of chats and tasks.');
  const name = clean(v.project, 'project'), at = Date.parse(v.lookedUp);
  if (!(at > 0) || at > now + 6e5) fail('"lookedUp" has to be the time the totals were looked up, such as 2026-12-29T21:05:00Z.');
  const items = v.items.map(x => {
    if (!x || !/^[\w-]{4,100}$/.test(x.id)) fail('Every item needs an "id".');
    if (!KINDS.includes(x.kind)) fail('"kind" has to be chat or task.');
    if (!Number.isSafeInteger(x.tokens) || x.tokens < 0) fail('"tokens" has to be a whole number.');
    return { id: x.id, kind: x.kind, name: clean(x.name, 'item'), tokens: x.tokens, at };
  });
  const all = kept(home), own = Object.hasOwn(all.projects, name) ? all.projects[name] : { items: [] };
  if (own.at > at) fail('Newer totals are already saved.');
  // Each total keeps the time it was looked up.
  const byId = new Map(own.items.map(x => [x.id, { at: own.at, ...x }])); for (const x of items) byId.set(x.id, x);
  // What the person wrote there, with what each reply used. Kept only for chats that are listed.
  const said = new Map((own.messages || []).map(x => [x.id, x])), at0 = t => { const n = Date.parse(t); return n > 0 && n <= now + 6e5 ? n : fail('Every message needs the time it was sent, "at".'); };
  if (v.messages !== undefined && !Array.isArray(v.messages)) fail('"messages" has to be a list.');
  for (const x of v.messages || []) {
    if (!x || !/^[\w-]{4,100}$/.test(x.id) || !byId.has(x.item)) fail('Every message needs an "id", and an "item" that is one of the chats or tasks.');
    const text = typeof x.text === 'string' ? x.text.trim() : ''; if (!text || text.length > 4000) fail('Every message needs a "text" of up to 4,000 characters.');
    for (const k of ['tokens', 'steps']) if (!Number.isSafeInteger(x[k]) || x[k] < 0) fail(`"${k}" of a message has to be a whole number.`);
    said.set(x.id, { id: x.id, item: x.item, at: at0(x.at), text, tokens: x.tokens, steps: x.steps });
  }
  const messages = [...said.values()].sort((a, b) => b.at - a.at).slice(0, MOST);
  if (byId.size > MOST) fail('That is too many chats for one project.');
  all.projects = { ...all.projects, [name]: { at, items: [...byId.values()], ...(messages.length && { messages }), ...(own.working && own.working.at > at + 6e4 && { working: own.working }) } };
  fs.mkdirSync(home, { recursive: true }); writeFile(fileOf(home), JSON.stringify(all));
  return show(home).find(p => p.name === name);
}

// For the page: the project's chat as one number, and its tasks one by one.
// A chat, call or task that has just begun says so here, because nothing on this
// computer can notice it. The page shows that until its numbers come.
function going(home, v, now) {
  if (!GOING.includes(v.working)) fail('"working" has to be chat, call or task.');
  const name = clean(v.project, 'project'), all = kept(home), own = Object.hasOwn(all.projects, name) ? all.projects[name] : { at: 0, items: [] };
  all.projects = { ...all.projects, [name]: { ...own, working: { kind: v.working, at: now } } };
  fs.mkdirSync(home, { recursive: true }); writeFile(fileOf(home), JSON.stringify(all));
  return show(home, now).find(p => p.name === name);
}
// What the mailbox brought: every run of a chat, which also gives its total. A
// total that was handed over covers the chat up to then, so only the runs that
// began later are added to it, unless the runs alone come to more.
function withRuns(projects, chats, now) {
  const all = Object.fromEntries(Object.entries(projects).map(([k, p]) => [k, { ...p, items: p.items.map(x => ({ ...x })), runs: [] }]));
  // The chat knows its project's full name, and a handed over total can have a shorter one.
  const plain = s => s.toLowerCase().replace(/\s+project$/, ''), placeOf = c => Object.keys(all).find(k => all[k].items.some(x => x.id === c.id)) || (c.project && Object.keys(all).find(k => plain(k) === plain(c.project)));
  for (let c of chats) {
    // A time that's yet to come can't be right.
    c = { ...c, runs: c.runs.filter(r => r.end < now + 864e5) }; if (!c.runs.length) continue;
    // A name that the chat didn't send can be known from an earlier total.
    const was = placeOf(c), name = c.project || was || 'Claude app', p = Object.hasOwn(all, was || name) ? all[was || name] : all[name] = { at: 0, items: [], runs: [] };
    let x = p.items.find(x => x.id === c.id); const had = !!x; if (!x) p.items.push(x = { id: c.id, kind: c.kind, name: c.name || (c.kind === 'chat' ? 'Project chat' : 'A task without a name'), tokens: 0 });
    if (c.name) x.name = c.name; if (!had) x.kind = c.kind;
    const add = l => l.reduce((n, r) => n + totalOf(r), 0); x.tokens = Math.max(add(c.runs), x.tokens + add(c.runs.filter(r => r.at >= (x.at || p.at))));
    for (const r of c.runs) p.runs.push({ id: r.id, session: c.id, task: x.kind === 'task' ? c.id : null, name: x.kind === 'task' ? x.name : 'Project chat', project: was || name, at: r.at, end: r.end, steps: r.steps, fresh: r.fresh, read: r.read, written: r.written, total: totalOf(r), state: !r.done && Math.abs(now - r.end) < QUIET ? 'working' : 'done' });
  }
  for (const p of Object.values(all)) { p.runs.sort((a, b) => b.end - a.end); p.seen = p.runs.length ? p.runs[0].end : 0; }
  return all;
}
const sum = l => l.reduce((n, x) => n + x.tokens, 0);
function show(home, now = Date.now(), chats = []) {
  return Object.entries(withRuns(kept(home).projects, chats, now)).map(([name, p]) => {
    const chats = p.items.filter(x => x.kind === 'chat'), tasks = p.items.filter(x => x.kind === 'task').sort((a, b) => b.tokens - a.tokens);
    const w = p.working && now - p.working.at < LONGEST && p.seen < p.working.at ? p.working : null;
    return { name, at: p.at, newest: p.seen, runs: p.runs.slice(0, SHOWN), runCount: p.runs.length, ...(w && { working: w }), chat: sum(chats), tasks: sum(tasks), total: sum(p.items), list: tasks.map(x => ({ id: x.id, name: x.name, tokens: x.tokens })),
      messages: (p.messages || []).slice(0, 200).map(({ item, ...m }) => { const x = p.items.find(i => i.id === item) || {}; return { ...m, task: x.kind === 'task' ? item : null, where: x.kind === 'task' ? x.name : 'Project chat' }; }) };
  }).filter(p => p.at || p.working || p.runCount).sort((a, b) => Math.max(b.at, b.newest) - Math.max(a.at, a.newest));
}
const clear = home => { const had = fs.existsSync(fileOf(home)); remove(fileOf(home), { force: true }); return had; };
module.exports = { add, show, clear };
