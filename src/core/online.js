'use strict';
// What a project in the Claude app used online. Those chats leave no logs on
// this computer, so a Claude in the project looks the totals up and hands them
// over in a file. They're kept apart from everything this plugin counts itself.
const fs = require('fs'), path = require('path');
const { writeFile } = require('./history');
const MOST = 1000, KINDS = ['chat', 'task'];
const fail = m => { throw new Error(m); };
const fileOf = home => path.join(home, 'online.json');
const kept = home => { try { const v = JSON.parse(fs.readFileSync(fileOf(home), 'utf8')); return v && typeof v.projects === 'object' && v.projects ? v : { projects: {} }; } catch { return { projects: {} }; } };
const clean = (s, what) => { const t = typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : ''; if (!t || t.length > 200) fail(`Every ${what} needs a name of up to 200 characters.`); return t; };

// Adds to what is already there. A chat that is handed over again replaces its
// older total, as each total covers the chat from its start.
function add(home, v, now = Date.now()) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.items) || !v.items.length || v.items.length > MOST) fail('The file needs "project", "lookedUp" and "items", a list of chats and tasks.');
  const name = clean(v.project, 'project'), at = Date.parse(v.lookedUp);
  if (!(at > 0) || at > now + 6e5) fail('"lookedUp" has to be the time the totals were looked up, such as 2026-12-29T21:05:00Z.');
  const items = v.items.map(x => {
    if (!x || !/^[\w-]{4,100}$/.test(x.id)) fail('Every item needs an "id".');
    if (!KINDS.includes(x.kind)) fail('"kind" has to be chat or task.');
    if (!Number.isSafeInteger(x.tokens) || x.tokens < 0) fail('"tokens" has to be a whole number.');
    return { id: x.id, kind: x.kind, name: clean(x.name, 'item'), tokens: x.tokens };
  });
  const all = kept(home), own = Object.hasOwn(all.projects, name) ? all.projects[name] : { items: [] };
  if (own.at > at) fail('Newer totals are already saved.');
  const byId = new Map(own.items.map(x => [x.id, x])); for (const x of items) byId.set(x.id, x);
  if (byId.size > MOST) fail('That is too many chats for one project.');
  all.projects = { ...all.projects, [name]: { at, items: [...byId.values()] } };
  fs.mkdirSync(home, { recursive: true }); writeFile(fileOf(home), JSON.stringify(all));
  return show(home).find(p => p.name === name);
}

// For the page: the project's chat as one number, and its tasks one by one.
const sum = l => l.reduce((n, x) => n + x.tokens, 0);
function show(home) {
  return Object.entries(kept(home).projects).map(([name, p]) => {
    const chats = p.items.filter(x => x.kind === 'chat'), tasks = p.items.filter(x => x.kind === 'task').sort((a, b) => b.tokens - a.tokens);
    return { name, at: p.at, chat: sum(chats), tasks: sum(tasks), total: sum(p.items), list: tasks.map(x => ({ id: x.id, name: x.name, tokens: x.tokens })) };
  }).sort((a, b) => b.at - a.at);
}
const clear = home => { const had = fs.existsSync(fileOf(home)); fs.rmSync(fileOf(home), { force: true }); return had; };
module.exports = { add, show, clear };
