'use strict';
// Counts the tokens of an online chat, inside that chat's own workspace. Online
// chats write no log there. But Claude Code can report each request's token
// counts to an address, and with the settings below that address is this small
// program, in the same workspace. It keeps the counts, drops everything else,
// and leaves them in the person's private mailbox. It uses no Claude tokens.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawn } = require('child_process');
const { writeFile } = require('./history'), { Mailbox, onGitHub, findMailbox, line, RUNS } = require('./mailbox'), { checkRepo } = require('./share');
const PORT = 47822, HOST = '127.0.0.1', GAP = 2 * 60e3, SETTLE = 7000, BIGGEST = 20e6, FIRST = 1.6e12, LATE = 5000;
// Goes into the online workspace's settings once. Nothing here is secret.
const SETTINGS = { CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_EXPORTER_OTLP_ENDPOINT: `http://${HOST}:${PORT}` };
const isOnline = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true' && /^(cse|session)_\w{8,90}$/.test(env.CLAUDE_CODE_REMOTE_SESSION_ID || '');
// The same id that the Claude app shows for the chat.
const chatId = (env = process.env) => env.CLAUDE_CODE_REMOTE_SESSION_ID.replace(/^cse_/, 'session_');
const fileOf = home => path.join(home, 'this-chat.json');
const namesOf = home => path.join(home, 'this-chat-name.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// One report holds many events. Only the ones about a finished request count,
// and of those only the time, the run and the four sizes are read.
const list = v => Array.isArray(v) ? v : [];
function* requests(v) {
  for (const a of list(v && v.resourceLogs)) for (const b of list(a && a.scopeLogs)) for (const r of list(b && b.logRecords)) {
    const at = {}; for (const x of list(r && r.attributes)) if (x && x.value) at[x.key] = x.value.stringValue !== undefined ? x.value.stringValue : x.value.intValue !== undefined ? x.value.intValue : x.value.doubleValue;
    if (at['event.name'] !== 'api_request') continue;
    const n = k => { const x = Number(at[k] || 0); return Number.isSafeInteger(x) && x >= 0 ? x : 0; }, t = Date.parse(at['event.timestamp']) || Math.round(Number(r.timeUnixNano) / 1e6);
    if (!(t > FIRST && t < Date.now() + 864e5)) continue;
    const text = k => typeof at[k] === 'string' ? at[k] : '';
    // A Claude Code that starts again can number its events from 1 again, so the time and the sizes are part of the key.
    yield { at: t, took: Math.min(n('duration_ms'), 36e5), chat: text('ccr.session.id'), key: crypto.createHash('sha256').update(JSON.stringify(['session.id', 'event.sequence', 'event.timestamp', 'request_id', 'prompt.id', 'input_tokens', 'cache_creation_tokens', 'cache_read_tokens', 'output_tokens'].map(k => at[k]).concat(t))).digest('hex').slice(0, 20), run: /^[\w-]{8,100}$/.test(text('prompt.id')) ? at['prompt.id'] : 'without-a-run', fresh: n('input_tokens') + n('cache_creation_tokens'), read: n('cache_read_tokens'), written: n('output_tokens') };
  }
}
// stopped: when the chat last finished a reply. What comes in late but happened
// before that doesn't open the run again.
function addTo(runs, x, part, stopped = 0) {
  let r = runs.find(r => r.id === x.run && r.part === part); if (!r) runs.push(r = { id: x.run, part, at: x.at - x.took, end: x.at, steps: 0, fresh: 0, read: 0, written: 0, done: x.at <= stopped });
  r.at = Math.min(r.at, x.at - x.took); r.end = Math.max(r.end, x.at); r.steps++; r.fresh += x.fresh; r.read += x.read; r.written += x.written; if (x.at > stopped + LATE) r.done = false;
}
// The mailbox's copy and ours, part by part. A part only grows, so of two copies the
// one with more steps holds the other. That way nothing is added twice or lost when the
// workspace is made anew or put back to an earlier state.
function merge(old, runs) {
  const parts = l => { const by = new Map(); for (const r of l) { const k = r.part || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(r); } return by; }, steps = l => l.reduce((n, r) => n + r.steps, 0);
  const all = parts(old); for (const [k, l] of parts(runs)) if (!all.has(k) || steps(l) >= steps(all.get(k))) all.set(k, l);
  // Only a chat with more runs than fit has its older ones added up, in its longest part.
  for (;;) { const list = [...all], over = list.reduce((n, [, l]) => n + l.length, 0) - RUNS, [k, l] = list.reduce((a, b) => b[1].length > a[1].length ? b : a, ['', []]); if (over <= 0 || l.length < 2) return list.flatMap(([, l]) => l); all.set(k, short(l, Math.max(1, l.length - over))); }
}
// A very long part keeps its newest runs, and the older ones as one.
function short(runs, most = RUNS) {
  const l = [...runs].sort((a, b) => a.end - b.end); if (l.length <= most) return l;
  const old = l.splice(0, l.length - most + 1), sum = k => old.reduce((n, r) => n + r[k], 0);
  return [{ id: 'older-runs', ...(old[0].part && { part: old[0].part }), at: Math.min(...old.map(r => r.at)), end: Math.max(...old.map(r => r.end)), steps: sum('steps'), fresh: sum('fresh'), read: sum('read'), written: sum('written'), done: true }, ...l];
}

// What the chat is called. The Claude app puts the names in front of the first
// message. Only the two names are kept, and only from that message, as later ones
// can hold anything. A task's title counts only next to its project.
const plainText = t => t.replace(/&(amp;)?(quot|#34|#39|apos|lt|gt|amp);/g, (_, a, n) => ({ quot: '"', '#34': '"', '#39': "'", apos: "'", lt: '<', gt: '>', amp: '&' }[n]));
function namesIn(text) {
  // A chat of the project itself has no title, so a title there is only quoted.
  const t = plainText(String(text || '').slice(0, 400000)), project = /^Project: "(.+)" \(id: `?chan_/m.exec(t) || /<project id="chan_[^"]*" name="([^"]*)"/.exec(t), task = project && (/^Project: /.test(project[0]) || /<thread ts=/.test(t)) && /^Thread title: "(.+)"$/m.exec(t);
  return { kind: task || !project || /<thread ts=/.test(t) ? 'task' : 'chat', project: line(project && project[1]), name: line(task && task[1]) };
}
function noteNames(home, text, id) {
  const was = readJson(namesOf(home)); if (was && was.id === id) return was;
  const v = { id, at: Date.now(), ...namesIn(text) };
  fs.mkdirSync(home, { recursive: true }); writeFile(namesOf(home), JSON.stringify(v)); return v;
}

// The program itself. send: leaves the counts in the mailbox.
function create({ home, id, send, gap = GAP, settle = SETTLE }) {
  const saved = readJson(fileOf(home)), same = saved && saved.id === id, runs = same && Array.isArray(saved.runs) ? saved.runs : [], seen = new Set(same && saved.seen || []), part = crypto.randomBytes(5).toString('hex');
  let names = same && saved.names || {}, changed = runs.length > 0 && !(same && saved.sent), timer = null, due = 0, last = 0, stopped = 0, hurry = false, closed = false, busy = null, error = null, edits = 0;
  const keep = () => { fs.mkdirSync(home, { recursive: true }); writeFile(fileOf(home), JSON.stringify({ id, names, runs, seen: [...seen].slice(-3000), sent: !changed })); };
  const plan = ms => { const t = Date.now() + ms; if (timer && due <= t) return; clearTimeout(timer); due = t; timer = setTimeout(() => { timer = null; go(); }, ms); };
  const make = before => {
    let own = readJson(namesOf(home)); if (!own || own.id !== id) own = {}; const old = before(id);
    runs.splice(0, runs.length, ...merge(old ? old.runs : [], runs));
    // The names that were sent first stay. In a workspace made anew, the first message it sees isn't the chat's first.
    const late = old && old.runs.some(r => r.end < own.at); if (old && (old.project || old.name || late || !own.kind)) names = { kind: old.kind, project: old.project, name: old.name }; else if (own.kind) names = { kind: own.kind, project: own.project, name: own.name };
    keep(); return { version: 1, id, kind: names.kind || 'task', project: names.project || null, name: names.name || null, runs: runs.map(r => ({ ...r })) };
  };
  async function go() {
    if (busy) return busy; if (!changed) return;
    const at = edits; last = Date.now(); hurry = false;
    busy = (async () => { try { const ok = await send(make); error = ok ? null : 'The mailbox is closed.'; closed = !ok; if (ok && edits === at) changed = false; keep(); } catch (e) { error = e.message.slice(0, 300); } finally { busy = null; } })();
    await busy; if (changed) plan(closed ? 15 * gap : hurry ? 0 : gap);
  }
  const soon = () => plan(Math.max(settle, last + gap - Date.now()));
  const server = http.createServer((req, res) => {
    const say = (code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
    // A web page can't reach this: it would have to send its own name along.
    if (req.headers.origin || req.headers.host !== `${HOST}:${server.address().port}`) { req.resume(); return say(403, {}); }
    if (req.method === 'GET' && req.url === '/ping') return say(200, { made: 'tokens-on-trial', id, runs: runs.length, changed, error });
    if (req.method !== 'POST') return say(404, {});
    // The chat finished a reply. The last counts come a few seconds after that.
    if (req.url === '/done') { req.resume(); const at = stopped = Date.now(); setTimeout(() => { let any = false; for (const r of runs) if (!r.done && r.at <= at && r.end <= at + LATE) { r.done = any = true; } if (any) { edits++; changed = true; keep(); } if (changed) { hurry = true; plan(0); } }, settle); return say(200, {}); }
    let size = 0; const all = []; req.on('data', d => { size += d.length; if (size <= BIGGEST) all.push(d); });
    req.on('end', () => {
      if (size <= BIGGEST && req.url === '/v1/logs' && /json/.test(req.headers['content-type'] || '')) try {
        let any = false; for (const x of requests(JSON.parse(Buffer.concat(all).toString('utf8')))) {
          // The same report can come twice, when the answer to the first was lost.
          if ((x.chat && x.chat.replace(/^cse_/, 'session_') !== id) || seen.has(x.key)) continue; seen.add(x.key); if (seen.size > 6000) seen.delete(seen.values().next().value); addTo(runs, x, part, stopped); any = true;
        }
        if (any) { edits++; changed = true; keep(); soon(); }
      } catch { /* not a report we know */ }
      say(200, {});
    });
  });
  server.on('close', () => clearTimeout(timer)); if (changed) plan(settle);
  return Object.assign(server, { go, state: () => ({ runs, changed, error }) });
}

const call = async (where, method = 'GET', port = PORT) => { try { const r = await fetch(`http://${HOST}:${port}${where}`, { method, signal: AbortSignal.timeout(2000) }); return r.ok ? await r.json() : null; } catch { return null; } };

// Runs in the background for as long as the workspace does.
async function serve({ home, core, daily, repo, env = process.env, port = PORT }) {
  const box = new Mailbox({ core, daily }), server = create({ home, id: chatId(env), send: make => box.leave(repo, make) });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, HOST, ok); }); return server;
}
// At the start of an online chat, and again with each message, in case the
// workspace was made anew. Without the person's mailbox in it, nothing starts.
async function ensure({ home, dir, env = process.env }) {
  if (!isOnline(env)) return false; const up = await call('/ping'); if (up && up.made === 'tokens-on-trial') return true;
  const at = findMailbox([env.CLAUDE_PROJECT_DIR, process.cwd(), os.homedir()]); if (!at) return false;
  fs.mkdirSync(home, { recursive: true });
  const run = `require(${JSON.stringify(path.join(__dirname, 'cli.js'))}).main(['online','collect',${JSON.stringify(at)}],${JSON.stringify({ dir, historyDir: path.join(home, 'history') })}).catch(()=>process.exit(1))`;
  spawn(process.execPath, ['-e', run], { detached: true, stdio: 'ignore', cwd: home, env: { ...env, NODE_USE_ENV_PROXY: '1' } }).unref(); return true;
}
// What the hooks do in an online chat. They say nothing and never fail.
async function hook(what, { home, dir, input, env = process.env }) {
  try {
    if (!isOnline(env) || !findMailbox([env.CLAUDE_PROJECT_DIR, process.cwd(), os.homedir()])) return; if (what === 'done') return void await call('/done', 'POST');
    if (input) { const v = JSON.parse(input); if (v && typeof v.prompt === 'string') noteNames(home, v.prompt, chatId(env)); }
    await ensure({ home, dir, env });
  } catch { /* counting is never worth stopping a chat for */ }
}
// Where the mailbox's own copy in the workspace came from.
async function repoOf(at, share) { const a = await share.git(['config', 'remote.origin.url'], { cwd: at }); return /^http:/.test(a) && onGitHub(a) ? a : checkRepo(a); }

module.exports = { create, serve, ensure, hook, repoOf, requests, namesIn, noteNames, merge, short, isOnline, chatId, SETTINGS, PORT };
