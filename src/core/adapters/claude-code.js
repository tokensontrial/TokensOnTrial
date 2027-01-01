'use strict';
// Everything that is specific to Claude Code: where it keeps its logs, which
// files it loads at the start of a session, and how a skill is switched off.
// Another tool gets its own file here with the same exports.
const fs = require('fs'), path = require('path'), os = require('os'), readline = require('readline'), crypto = require('crypto');
const md = require('../markdown'), { tidy } = require('../app');

const id = 'claude-code', name = 'Claude Code';
const defaultDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const real = f => { try { return fs.realpathSync(f); } catch { return f; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };

function logFiles(dir, out = []) {
  for (const e of list(dir)) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) logFiles(f, out);
    else if (e.name.endsWith('.jsonl')) out.push(f);
  }
  return out;
}

// mcp__server__tool. Server names are matched with other characters turned to _.
// A server's own name can hold two underscores, so the longest name that is
// known from the setup wins. Without one, the name ends at the first pair.
// (CodeBurn, MIT, settles the same question the same way.)
function serverOf(tool, known) {
  const m = /^mcp__(.+?)__/.exec(tool || ''); if (!m) return null;
  let best = m[1];
  if (known) for (const k of known) if (k.length > best.length && tool.startsWith(`mcp__${k}__`)) best = k;
  return best;
}
const serverKey = n => String(n).replace(/[^A-Za-z0-9_-]/g, '_');
// What a session's list of tools adds, by connector. list: [tool name, characters].
function toolsPiece(list, known) {
  const servers = {};
  for (const [n, chars] of list) { const s = serverOf(n, known); if (!s) continue; const v = servers[s] = servers[s] || { tools: 0, chars: 0, names: [] }; v.tools++; v.names.push(n.slice(s.length + 7)); v.chars += chars; }
  return { kind: 'tools', servers, list };
}
// Times each connector was used: its tools, its prompts, and its resources,
// which Claude reads with two tools of Claude Code's own that name the server.
function callsOf(mcp, known) {
  const out = {}, add = (k, c) => { const v = out[k] = out[k] || { times: 0, last: 0 }; v.times += c.times; v.last = Math.max(v.last, c.last); };
  for (const [n, c] of Object.entries(mcp.tools)) add(serverOf(n, known), c);
  for (const [k, c] of Object.entries(mcp.servers)) add(k, c);
  return out;
}
const RESOURCES = new Set(['ReadMcpResourceTool', 'ListMcpResourcesTool']);
const text = v => typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).join('\n') : '';

// Claude Code puts this line first when a connector is known only by an id.
const NAMED = /^\s*This connector is named ["“]([^"”\n]{1,80})["”][^.\n]*(?:\.|\n|$)/;

function openingPiece(a) {
  if (a.type === 'skill_listing') return { kind: 'skills', names: a.names || [], text: text(a.content) };
  if (a.type === 'agent_listing_delta') return { kind: 'agents', names: a.addedTypes || [], text: text(a.addedLines) };
  // The files that were really loaded, including ones outside the project.
  if (a.type === 'instructions') return { kind: 'files', files: (a.files || []).filter(f => f && f.path).map(f => ({ path: f.path, chars: text(f.content).length })) };
  // A startup hook's plain output is kept here. Structured output comes separately, below.
  if (a.type === 'hook_success') return a.hookEvent === 'SessionStart' && text(a.content).trim() ? { kind: 'hooks', names: [a.hookName || 'hook'], text: text(a.content) } : null;
  if (a.type === 'hook_additional_context') return { kind: 'hooks', names: [a.hookName || a.hookEvent || 'hook'], text: text(a.content) };
  if (a.type === 'deferred_tools_delta') return toolsPiece((a.addedNames || []).map((n, i) => [String(n), String((a.addedLines || [])[i] || n).length + 1]));
  if (a.type === 'mcp_instructions_delta') {
    const servers = {};
    (a.addedNames || []).forEach((n, i) => { const t = text((a.addedBlocks || [])[i]), body = t.replace(/^\s*#{1,6} .*\n/, ''), own = NAMED.exec(body), first = body.replace(NAMED, '').replace(/\s+/g, ' ').trim(); servers[serverKey(n)] = { name: n, named: own && own[1].trim() || undefined, chars: t.length, about: first.length > 160 ? first.slice(0, 160) + '…' : first }; });
    return { kind: 'instructions', servers };
  }
  return null;
}

// The Claude app's projects wrap each message in their own markup. This finds
// the person's words in it. Null when the message isn't wrapped that way.
const APP = /^\s*(?:<(system-note|system-reminder|session-context|project-memory)\b[^>]*>[\s\S]*?<\/\1>\s*)*<(?:wake|coordinator-relay|relay|project_claude_message)\s*(?:\s[^>]*)?>/;
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function fromApp(t) {
  if (!APP.test(t)) return null;
  const all = [...t.matchAll(/<message\b([^>]*)>([\s\S]*?)<\/message>/g)].filter(m => /from="human"/.test(m[1])), said = all.find(m => /trigger="true"/.test(m[1])) || all[all.length - 1];
  const cited = [...t.matchAll(/<cited\b[^>]*\bauthor="user"[^>]*>([\s\S]*?)<\/cited>/g)].pop(), note = /<note>([\s\S]*?)<\/note>/.exec(t);
  return said ? unescape(said[2]) : cited ? unescape(cited[1]) : note ? 'A note from another chat: ' + unescape(note[1]).trim() : 'Started by the Claude app';
}

// An attached file is written into the message as the place it was saved, under
// a name the person has never seen. This takes those out and counts them.
const UPLOAD = /@"[^"\n]*[\\/](?:\.claude|user-data)[\\/]uploads[\\/][^"\n]*"|@[^\s"]*[\\/](?:\.claude|user-data)[\\/]uploads[\\/]\S+/g;
function uploadsIn(t) { let pictures = 0, files = 0; const rest = t.replace(UPLOAD, m => { if (/\.(png|jpe?g|gif|webp|heic|bmp|svg)"?$/i.test(m)) pictures++; else files++; return ' '; }).replace(/<attachment\b[^>]*>(?:<\/attachment>)?/g, ' '); return { rest, pictures, files }; }
const WRAPPED = /<(ci-monitor-event|system-note|system-reminder|session-context|project-memory|untrusted-uploads)\b[^>]*>[\s\S]*?<\/\1>/g, LEFT = /^\s*<\/?(?:ci-monitor-event|project_claude_message|system-note|system-reminder|session-context|project-memory|untrusted-uploads|wake|relay|coordinator-relay|cross-session-message|remote-control-[a-z-]+)\b/;

// The words of a message the person sent, without what Claude Code wraps
// around them. Null for anything else that the log files under "user".
function wordsOf(r) {
  if (r.type !== 'user' || r.isMeta || r.isCompactSummary || !r.message) return null;
  const c = r.message.content;
  if (Array.isArray(c) && c.some(x => x && x.type === 'tool_result')) return null;
  const sent = uploadsIn(typeof c === 'string' ? c : text(Array.isArray(c) ? c.map(x => x && x.type === 'text' ? x.text : '') : '')), t = sent.rest, cmd = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(t);
  const args = cmd && /<command-args>([^<]*)<\/command-args>/.exec(t);
  const app = fromApp(t), said = (app !== null ? app : cmd ? `/${cmd[1]} ${args ? args[1] : ''}` : t.replace(/<(system-reminder|local-command-[a-z]+|ide_[a-z_]+|task-notification)>[\s\S]*?<\/\1>/g, ' ').replace(/<\/?pasted_content\b[^>]*>/g, ' ')), own = uploadsIn(said.replace(WRAPPED, ' '));
  if (/^\s*\[Request interrupted by user[^\]]*\]\s*$/.test(t)) return 'You stopped Claude';
  // Markup that isn't known in full says nothing to the person, so it's never shown.
  if (own.rest.trim()) return LEFT.test(own.rest) ? 'Started by the Claude app' : own.rest.trim();
  const pictures = Math.max(sent.pictures + own.pictures, Array.isArray(c) ? c.filter(x => x && x.type === 'image').length : 0), files = sent.files + own.files;
  if (!pictures && !files) return /<task-notification>/.test(t) ? 'A background task reported back' : /<ci-monitor-event\b/.test(t) ? 'Started by the Claude app' : '';
  return pictures ? pictures === 1 ? 'A picture' : `${pictures} pictures` : files === 1 ? 'A file' : `${files} files`;
}
// The first of them, so a run can be recognised.
function asked(r) {
  const words = wordsOf(r); if (words === null) return null;
  const s = words.replace(/\s+/g, ' '); return s.length > 120 ? [...s].slice(0, 119).join('') + '…' : s;
}
// About how much a message sent before the first reply holds, which is work and
// not something that loads by itself: the person's words and pictures, and what
// a command they typed puts in. The log only gives one size for all of it.
function openerOf(r, runs) {
  const c = r.message.content, typed = r.isMeta && runs.length && runs[runs.length - 1].text.startsWith('/');
  if (typed) return { chars: text(typeof c === 'string' ? c : (Array.isArray(c) ? c : []).map(x => x && x.type === 'text' ? x.text : '')).length, pictures: 0 };
  const words = wordsOf(r); return { chars: words ? words.length : 0, pictures: words !== null && Array.isArray(c) ? c.filter(x => x && x.type === 'image').length : 0 };
}
// A shorter message is within the error of the estimate, so it isn't taken off.
const WORTH = 100;

// What kind of thing a tool puts in the conversation.
function kindOf(tool) {
  if (!tool.startsWith('mcp__')) return /^Web/.test(tool) ? 'web' : /^(Agent|Task)$/.test(tool) ? 'agents' : 'code';
  return /chrome|browser|playwright|puppeteer|computer-use/i.test(tool) ? 'browser' : 'apps';
}
// About how many tokens a result takes. A helper's report is prose. A picture has no text, so it gets a typical size.
const PICTURE = 1500;
const weigh = (c, model, kind = 'result') => typeof c === 'string' ? md.estimate(c.length, kind, model) : Array.isArray(c) ? c.reduce((n, x) => n + (!x ? 0 : x.type === 'image' ? PICTURE : typeof x.text === 'string' ? md.estimate(x.text.length, kind, model) : 0), 0) : 0;

// What a tool was asked to do, in a few words.
function whatOf(input) {
  const v = input && ['file_path', 'description', 'command', 'pattern', 'url', 'query', 'prompt'].map(k => input[k]).find(x => typeof x === 'string' && x.trim());
  const t = v ? v.replace(/\s+/g, ' ').trim() : ''; return t.length > 90 ? [...t].slice(0, 89).join('') + '…' : t;
}

// Which commands of this plugin's own script a tool call runs. "trial commits" only looks for a task, so it keeps its own name. None are named when it can't be read from the text.
function totOf(c) {
  const t = c.input && typeof c.input.command === 'string' ? c.input.command : ''; if (!/[\\/]scripts[\\/]+tot\.js\b/.test(t)) return {};
  return { tot: [...t.matchAll(/[\\/]scripts[\\/]+tot\.js["']?\s+([a-z]+(?:\s+commits)?)/g)].map(m => m[1].replace(/\s+/, ' ')) };
}
const fileOf = input => { const f = input && (input.file_path || input.notebook_path); return typeof f === 'string' ? f : null; };

// What Claude Code adds to a conversation that has begun: files that go with a
// message, lists of skills and connectors that come later, and words typed while
// Claude was working. Kinds it isn't known to send to Claude are left out. The log
// doesn't say how much of the rest was sent, so it's kept apart, in plus.
const LATER = /"type":\s*"(?:skill_listing|invoked_skills|instructions|file|queued_command|hook_success|hook_additional_context|[a-z_]+_delta)"/;
function laterOf(a, model) {
  const size = (n, kind) => md.estimate(n, kind, model), all = v => typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((n, x) => n + all(x), 0) : v && typeof v === 'object' ? Object.entries(v).reduce((n, [k, x]) => n + (/^(?:content|file|text|skills)$/.test(k) ? all(x) : 0), 0) : 0;
  if (a.type === 'file') return ['attached', size(all(a.content), 'result')];
  if (a.type === 'queued_command') return ['messages', size(text(typeof a.prompt === 'string' ? a.prompt : (Array.isArray(a.prompt) ? a.prompt : []).map(x => x && x.type === 'text' ? x.text : '')).length, 'prose')];
  if (a.type === 'invoked_skills') return ['loaded', size(all(a.skills), 'prose')];
  const p = openingPiece(a); if (!p) return ['loaded', 0];
  if (p.servers) return ['loaded', size(Object.values(p.servers).reduce((n, v) => n + v.chars, 0), 'connector')];
  return p.kind === 'hooks' ? ['hooks', size(p.text.length, 'prose')] : ['loaded', p.files ? size(p.files.reduce((n, f) => n + f.chars, 0), 'prose') : size(p.text.length, 'list')];
}

// Whether a tool call only looks at something, makes an edit, or does more.
const LOOKS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'ToolSearch']), CHANGES = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SEES = /^(?:cd [^&|;]+ && )?(?:ls|cat|head|tail|wc|grep|rg|find|tree|pwd|stat|file|which|git (?:status|log|diff|show|blame|ls-files))\b/, DOES = /[>;`&]|\$\(|\|(?!\s*(?:head|tail|grep|rg|wc|sort|uniq|cut)\b)|-delete|-exec|-ok/;
function jobOf(name, input) {
  if (LOOKS.has(name)) return 'look'; if (CHANGES.has(name)) return 'edit';
  const c = name === 'Bash' && input && typeof input.command === 'string' ? input.command.trim() : '';
  return SEES.test(c) && !DOES.test(c.replace(/^cd [^&|;]+ && /, '').replace(/2>(&1|\/dev\/null)/g, '')) ? 'look' : 'other';
}

function totalOf(line, session, at) {
  let r; try { r = JSON.parse(line); } catch { return null; }
  if (r.sessionId !== session || !r.modelUsage || typeof r.modelUsage !== 'object') return null;
  const tokens = Object.values(r.modelUsage).reduce((n, u) => n + ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'].reduce((k, f) => k + (+(u && u[f]) || 0), 0), 0);
  return { at, tokens, cost: r.hasUnknownModelCost || typeof r.totalCostUSD !== 'number' ? null : r.totalCostUSD };
}

// How long the conversation already was when each step was sent.
// The saved copy lasts as long as the last save asked for, from its last use.
function link(steps, runs) {
  let life = 5 * 6e4;
  steps.forEach((s, i) => { const b = steps[i - 1], asked = s.run >= 0 && b && b.run !== s.run ? runs[s.run].at : 0;
    // A long answer isn't a break, so the clock stops when the person sent the message.
    s.prior = b ? { model: b.model, fast: b.fast, life, gap: (asked > b.at ? asked : s.at) - b.at } : null;
    if (s.write1h) life = 36e5; else if (s.write5m) life = 5 * 6e4;
    s.before = b ? b.input + b.read + b.write5m + b.write1h + b.output : 0; });
  return life;
}

// One reply is written as several lines that share a message id, but some
// proxies give every reply the same id. So an id is only proof until two of its
// lines can't be one reply: they name different requests, or other counts went
// in after the first had finished or something new was sent. From then on a line
// belongs to a reply with the same counts going in. (ccusage, MIT, asks for the
// same proof.) The counts never change within a reply, but some services fill
// them in late, so an empty count proves nothing.
const IN = ['input', 'read', 'write5m', 'write1h'];
const wentIn = s => [s.model, s.fast, ...IN.map(k => s[k])].join('|'), empty = s => IN.every(k => !s[k]);
function sorter() {
  const last = new Map(), alike = new Map(), shared = new Set(), count = new Map();
  // line: what one line says. Gives the key of the reply it belongs to.
  return { shared, keyOf(id, line, side, turn) {
    const group = id + '|' + wentIn(line), found = alike.get(group) || [], b = last.get(id);
    // A side question writes earlier replies again, with their times but under new requests.
    let hit = found.find(x => x.request && x.request === line.request) || found.find(x => x.times.has(line.at) || x.side !== side || !x.request || !line.request);
    if (!hit && b) {
      const differs = !empty(b.line) && !empty(line) && wentIn(b.line) !== wentIn(line);
      if ((b.request && line.request && b.request !== line.request) || (differs && (b.line.stop || b.turn !== turn))) shared.add(id); else hit = b;
    }
    if (!hit) { const n = (count.get(id) || 0) + 1; count.set(id, n); hit = { key: n > 1 ? `${id}#${n}` : id, side, times: new Set() }; }
    if (!found.includes(hit)) alike.set(group, [...found, hit]);
    hit.request = line.request || hit.request; hit.line = line; hit.turn = turn; hit.times.add(line.at); last.set(id, hit);
    return hit.key;
  } };
}

// Tells two reads of a file apart: the same file, the same part of it and the
// same text give the same print. Only the print is kept, never the text. The
// short note that Claude Code sends in place of an unchanged file has none.
function printOf(use, c) {
  if (!use || !use.file || c.is_error) return undefined;
  const all = JSON.stringify(c.content || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ''); if (/^.{0,60}\bunchanged since (?:the )?last read/i.test(text(c.content))) return undefined;
  return crypto.createHash('sha1').update([use.file, use.part, all].join('\n')).digest('hex').slice(0, 16);
}

// A session can get a name of its own. The newest one counts.
const TITLE = /^\{[^{]{0,200}"type":"(?:ai|custom)-title"/;
function nameFrom(line, log) {
  let r; try { r = JSON.parse(line); } catch { return; }
  const own = r.type === 'custom-title', name = tidy(own ? r.customTitle : r.aiTitle); if (name) log.named[own ? 'own' : 'ai'] = name;
}
// The name of the Claude project that started a session stands only in the
// instructions it was given. With other words there, the page shows no name.
function projectIn(a) {
  if (!a || a.type !== 'prompt_snapshot' || !Array.isArray(a.systemPrompt)) return null;
  for (const t of a.systemPrompt) { const m = typeof t === 'string' && /^Project: "(.+)" \(id: `chan_/m.exec(t); if (m) return tidy(m[1]) || null; } return null;
}

const cache = new Map(), forget = () => cache.clear();
async function readLog(file) {
  const st = fs.statSync(file), tag = st.mtimeMs + ':' + st.size, hit = cache.get(file);
  if (hit && hit.tag === tag) return hit.log;
  const log = { file, helper: /[\\/]subagents[\\/]/.test(file), cwd: null, steps: [], skills: [], calls: {}, mcp: { tools: {}, servers: {} }, opening: [], runs: [], reads: [], late: [], pending: [], totals: [],
    // Helpers sent out and how they ended, requests sent again, and times it gave up.
    sent: [], ends: {}, retries: [], gaveUp: [], stops: [], agent: null, callId: null,
    // Whether a project in the Claude app started it on this computer, and not the person.
    byProject: false,
    // What the session is called: by the person, or by Claude Code. from: the Claude project that started it.
    named: { own: null, ai: null }, from: null };
  if (log.helper) try { log.callId = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).toolUseId || null; } catch { /* older versions don't write one */ }
  const steps = new Map(), uses = new Set(), did = new Map(), wrote = new Map(), called = new Map(), counted = new Set(), bad = new Set();
  // What the conversation holds so far, by kind. Every step sends all of it again.
  let model = '', opener = { chars: 0, pictures: 0 }, mix = {}, plus = {}, shortened = false, got = [], waiting = []; const jobs = new Map();
  const hold = (kind, n) => { if (n > 0) mix = { ...mix, [kind]: (mix[kind] || 0) + n }; };
  const used = (to, k, when) => { const v = to[k] = to[k] || { times: 0, last: 0 }; v.times++; v.last = Date.parse(when) || 0; };
  const told = new Set(), fresh = a => { const n = a.addedNames || [], keep = n.map(x => !told.has(a.type + x) && !!told.add(a.type + x)), only = l => (l || []).filter((_, i) => keep[i]); return { ...a, addedNames: only(n), addedLines: only(a.addedLines), addedBlocks: only(a.addedBlocks) }; };
  const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  const own = path.basename(file, '.jsonl'), replies = sorter(); let clock = 0, turn = 0;
  for await (const line of lines) {
    const when = /"timestamp":"([^"]+)"/.exec(line); if (when) clock = Math.max(clock, Date.parse(when[1]) || 0);
    // Claude Code's own running total for the session. A copied log can hold another session's.
    if (line.startsWith('{"type":"cost-state"')) { const t = totalOf(line, own, clock); if (t) log.totals.push(t); continue; }
    if (TITLE.test(line)) { nameFrom(line, log); continue; }
    if (log.cwd && (log.from || !line.includes('"prompt_snapshot"')) && !line.includes('"usage"') && !line.includes('<command-name>') && !line.includes('"type":"user"') && !line.includes('"compact_boundary"') && !line.includes('"api_error"') && !(line.includes('"attachment"') && (!steps.size || LATER.test(line)))) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (!r || typeof r !== 'object') continue;
    if (!log.cwd && typeof r.cwd === 'string') log.cwd = r.cwd;
    // Claude Code marks these sessions itself. The markup of the message is the backup, as the mark isn't documented.
    if (r.projectsSession === true) log.byProject = true;
    if (!log.from && r.attachment && !log.helper) log.from = projectIn(r.attachment);
    let later = null;
    // What Claude Code adds before the first reply is written out piece by piece.
    // Connectors that hadn't finished starting. The newest line says who's left.
    if (r.attachment && Array.isArray(r.attachment.pendingMcpServers)) log.pending = r.attachment.pendingMcpServers.map(serverKey);
    if (r.attachment && !steps.size) { const p = openingPiece(r.attachment); if (p) log.opening.push(p); fresh(r.attachment); }
    // A slow connector joins later. After a conversation is shortened, all of
    // them are named again, so only new names count.
    else if (r.attachment && /^(deferred_tools|mcp_instructions)_delta$/.test(r.attachment.type)) { const a = later = fresh(r.attachment); if (a.addedNames.length) log.late.push(openingPiece(a)); }
    if (r.attachment && steps.size && LATER.test(line)) { const [kind, n] = laterOf(later || r.attachment, model); if (kind === 'messages') hold(kind, n); else if (n > 0) plus = { ...plus, [kind]: (plus[kind] || 0) + n }; }
    if (r.type === 'system' && r.subtype === 'compact_boundary') { mix = {}; plus = {}; shortened = true; got = []; continue; }
    // Claude Code tries again by itself, and the only trace is this line. With a
    // status the request was refused. Without one the connection broke.
    if (r.type === 'system' && r.subtype === 'api_error') { const e = r.error || {}; waiting.push({ id: r.uuid, at: Date.parse(r.timestamp) || 0, dropped: !e.status, wait: r.retryInMs || 0, next: null }); log.retries.push(waiting[waiting.length - 1]); continue; }
    if (log.helper && !log.agent && r.agentId) log.agent = r.agentId;
    const m = r.message;
    if (r.type === 'user' && m) {
      turn++;
      const said = asked(r), run = log.runs[log.runs.length - 1];
      if (said !== null && !log.runs.length && fromApp(typeof m.content === 'string' ? m.content : text(Array.isArray(m.content) ? m.content.map(x => x && x.type === 'text' ? x.text : '') : '')) !== null) log.byProject = true;
      // Kept apart too, because the line can carry the id of the message it stopped.
      if (said === 'You stopped Claude') log.stops.push(Date.parse(r.timestamp) || 0);
      if (said !== null && !(run && r.promptId && run.id === r.promptId)) log.runs.push({ id: r.promptId || r.uuid || '', at: Date.parse(r.timestamp) || 0, text: said });
      if (!steps.size) { const o = openerOf(r, log.runs); opener = { chars: opener.chars + o.chars, pictures: opener.pictures + o.pictures }; }
      const results = Array.isArray(m.content) ? m.content.filter(c => c && c.type === 'tool_result' && !counted.has(c.tool_use_id)) : [];
      for (const c of results) {
        const use = called.get(c.tool_use_id), n = weigh(c.content, model, use && kindOf(use.name) === 'agents' ? 'prose' : 'result'); counted.add(c.tool_use_id); if (c.is_error) bad.add(c.tool_use_id);
        hold(Array.isArray(c.content) && c.content.some(x => x && x.type === 'image') ? 'browser' : use ? kindOf(use.name) : 'code', n);
        const pictures = Array.isArray(c.content) ? c.content.filter(x => x && x.type === 'image').length : 0;
        if (n >= 1) got.push({ tool: use ? use.name : '', what: use ? use.what : '', tokens: Math.round(n), pictures, ...(use && use.file && { file: use.file, print: printOf(use, c) }) });
        const job = use && jobs.get(c.tool_use_id), end = r.toolUseResult; if (job) { if (c.is_error) job.failed = { status: 'failed', at: Date.parse(r.timestamp) || 0, text: text(c.content) }; job.agent = (end && end.agentId) || (/to: '(a[0-9a-f]{8,})'/.exec(text(c.content)) || [])[1] || null; }
        if (use && use.file && !c.is_error) log.reads.push({ path: use.file, tokens: Math.round(n), at: Date.parse(r.timestamp) || 0 });
      }
      const words = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map(c => c && c.type === 'text' ? c.text : '').join('') : '';
      // A helper in the background reports back in a message of its own.
      for (const n of words.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) { const tag = k => (new RegExp(`<${k}>([\\s\\S]*?)</${k}>`).exec(n[1]) || [])[1] || ''; if (/^(completed|failed|killed|stopped)$/.test(tag('status'))) log.ends[tag('task-id')] = { status: tag('status').replace('stopped', 'killed'), at: Date.parse(r.timestamp) || 0, text: tag('summary') }; }
      hold(r.isCompactSummary ? 'summary' : 'messages', md.estimate(words.length, 'prose', model));
      for (const c of words.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g)) { log.skills.push(c[1]); if (/^mcp__.+__/.test(c[1]) && !uses.has(r.uuid + c[1])) { uses.add(r.uuid + c[1]); used(log.mcp.tools, c[1], r.timestamp); } }
    }
    if (r.type === 'assistant' && r.isApiErrorMessage) log.gaveUp.push({ id: r.uuid, at: Date.parse(r.timestamp) || 0 });
    if (r.type !== 'assistant' || !m || !m.usage || m.model === '<synthetic>') continue;
    for (const c of Array.isArray(m.content) ? m.content : [])
      if (c && c.type === 'tool_use' && c.name === 'Skill' && c.input) log.skills.push(String(c.input.skill || c.input.command || '').replace(/^\//, ''));
    // How long the words and the commands of the reply are. A line can be in the log twice, so each text counts once.
    { const id = m.id || r.uuid, w = wrote.get(id) || { words: new Map(), tools: new Map() }; wrote.set(id, w);
      for (const c of Array.isArray(m.content) ? m.content : []) { if (c && c.type === 'text' && c.text) w.words.set(c.text, c.text.length); if (c && c.type === 'tool_use') w.tools.set(c.id, JSON.stringify(c.input || {}).length + String(c.name).length); } }
    const made = [];
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c && c.type === 'tool_use') { made.push([c.id, { id: c.id, name: String(c.name), job: jobOf(String(c.name), c.input), what: whatOf(c.input), file: fileOf(c.input), skill: c.name === 'Skill' && c.input ? String(c.input.skill || c.input.command || '') : undefined, ...totOf(c) }]); called.set(c.id, { name: String(c.name), what: whatOf(c.input), file: c.name === 'Read' && c.input && typeof c.input.file_path === 'string' ? c.input.file_path : null, part: c.name === 'Read' && c.input ? JSON.stringify([c.input.offset, c.input.limit, c.input.pages].map(v => v === undefined ? null : v)) : undefined }); }
      if (c && c.type === 'tool_use' && /^(Agent|Task)$/.test(c.name) && !jobs.has(c.id)) { const i = c.input || {}; jobs.set(c.id, { id: c.id, sentAt: Date.parse(r.timestamp) || 0, at: Date.parse(r.timestamp) || 0, what: whatOf(i), prompt: text(i.prompt).trim(), failed: null, agent: null }); log.sent.push(jobs.get(c.id)); }
      if (!c || c.type !== 'tool_use' || uses.has(c.id)) continue;
      const reads = RESOURCES.has(c.name) && c.input && typeof c.input.server === 'string' && c.input.server;
      if (serverOf(c.name)) { uses.add(c.id); used(log.mcp.tools, c.name, r.timestamp); }
      else if (reads) { uses.add(c.id); used(log.mcp.servers, serverKey(reads), r.timestamp); }
    }
    // One reply is written as several lines that share an id; the last is complete.
    const u = m.usage, w = u.cache_creation_input_tokens || 0;
    // When Claude Code shortens a conversation by itself, it can write the last
    // message again with every count at zero. That copy says nothing about use.
    const id = m.id || r.uuid, note = k => { for (const [c, d] of made) { if (!did.has(k)) did.set(k, new Map()); did.get(k).set(c, d); } };
    if (!u.input_tokens && !u.cache_read_input_tokens && !w && !u.output_tokens) { note(id); continue; }
    const w5 = Math.min(w, (u.cache_creation && u.cache_creation.ephemeral_5m_input_tokens) || (u.cache_creation ? 0 : w));
    const now = { at: Date.parse(r.timestamp) || 0, model: m.model || '', input: u.input_tokens || 0,
      read: u.cache_read_input_tokens || 0, write5m: w5, write1h: w - w5, output: u.output_tokens || 0, fast: u.speed === 'fast', thought: u.output_tokens_details && typeof u.output_tokens_details.thinking_tokens === 'number' ? u.output_tokens_details.thinking_tokens : null, run: log.runs.length - 1, stop: m.stop_reason || null, request: r.requestId || null };
    model = now.model;
    const k = replies.keyOf(id, now, !!r.isSidechain, turn), was = steps.get(k), said = Array.isArray(m.content) && m.content.some(c => c && (c.type === 'tool_use' || (c.type === 'text' && c.text && c.text.trim())));
    const first = was || { mix, plus, shortened, got }; if (!was) { shortened = false; got = []; for (const w of waiting) w.next = k; waiting = []; }
    // The reply itself is part of the conversation from the next step on.
    hold('writing', (u.output_tokens || 0) - (was ? was.output : 0));
    steps.set(k, { mix: first.mix, plus: first.plus, shortened: first.shortened, got: first.got, said: said || !!(was && was.said),
      id: k, message: id, ...now, request: now.request || (was && was.request) || null });
    note(k);
  }
  log.steps = [...steps.values()]; log.shared = replies.shared; log.calls = callsOf(log.mcp);
  for (const s of log.steps) { const w = wrote.get(s.message), n = l => md.estimate([...l.values()].reduce((a, b) => a + b, 0), 'prose', s.model); s.wrote = w && !log.shared.has(s.message) ? { words: n(w.words), tools: n(w.tools) } : { words: 0, tools: 0 }; }
  for (const s of log.steps) { const all = [...(did.get(s.id) || new Map()).values()]; s.tools = all.map(d => d.name); s.did = all.map(({ id, job, ...d }) => ({ ...d, failed: bad.has(id) })); s.jobs = { look: 0, edit: 0, other: 0 }; for (const d of all) s.jobs[d.job]++; }
  const life = link(log.steps, log.runs);
  const said = log.steps.length ? md.estimate(opener.chars, 'prose', log.steps[0].model) + opener.pictures * PICTURE : 0; log.opener = said < WORTH ? 0 : said;
  log.changed = st.mtimeMs; log.life = life; log.cut = shortened;
  cache.set(file, { tag, log });
  return log;
}

// The ids that more than one reply uses, in one log or across them. A real copy
// in another log has the same request, or the same counts going in.
function sharedIds(logs) {
  const out = new Set(logs.flatMap(l => [...l.shared])), first = new Map();
  for (const s of logs.flatMap(l => l.steps)) {
    if (empty(s)) continue;
    const b = first.get(s.message); if (!b) { first.set(s.message, s); continue; }
    if (wentIn(b) !== wentIn(s) && !(b.request && b.request === s.request)) out.add(s.message);
  }
  return out;
}

// Claude Code can note a helper's reply in the main log when it has only begun,
// and write the whole reply in the helper's own log. Only the whole one counts.
// A different request, or other counts going in, is not the same reply. Where
// replies share an id, one that a helper finished is never a begun copy.
function begunIn(logs, shared) {
  const whole = new Map(), group = s => s.message + '|' + wentIn(s);
  for (const l of logs) if (l.helper) for (const s of l.steps) { const k = group(s); if (whole.has(k)) whole.get(k).push(s); else whole.set(k, [s]); }
  return (s, log) => !(log.helper && s.stop && shared.has(s.message)) && (whole.get(group(s)) || []).some(w => w.output > s.output && w.at >= s.at && (!s.request || !w.request || s.request === w.request));
}
function withoutBegun(log, begun) {
  const gone = new Set(log.steps.filter(s => begun(s, log))); if (!gone.size) return log;
  // The log itself stays as it was read. What came in with a dropped step goes to the next one.
  const steps = []; let got = [], shortened = false;
  for (const s of log.steps) {
    got = s.shortened ? s.got : [...got, ...s.got]; shortened = shortened || s.shortened;
    if (gone.has(s)) continue;
    steps.push({ ...s, got, shortened }); got = []; shortened = false;
  }
  return { ...log, steps, life: link(steps, log.runs) };
}

// A resumed or forked session repeats earlier steps in a new file. The id says
// so, unless replies share it. Then the counts going in have to match as well,
// and the time or the request.
function repeats(shared) {
  const seen = new Set();
  return s => {
    const k = s.message + '|' + wentIn(s), keys = shared.has(s.message) ? [`${k}|at ${s.at}`, ...(s.request ? [`${k}|request ${s.request}`] : [])] : [s.message];
    const again = keys.some(x => seen.has(x)); for (const x of keys) seen.add(x); return again;
  };
}

// more: other folders that hold logs in the same form, which are Cowork's.
async function readSessions(dir, more = []) {
  const out = [], sent = [], seen = new Set();
  // A log can go, or be locked, between the listing and the reading.
  let unreadable = 0; const files = [dir, ...more].flatMap(d => logFiles(path.join(d, 'projects')).map(f => ({ f, cowork: d !== dir }))).map(x => { try { return { ...x, t: fs.statSync(x.f).birthtimeMs }; } catch { unreadable++; return null; } }).filter(Boolean).sort((a, b) => a.t - b.t);
  const logs = [];
  for (const { f, cowork } of files) try { const l = await readLog(f); logs.push(cowork ? { ...l, cowork } : l); } catch { unreadable++; }
  const shared = sharedIds(logs), begun = begunIn(logs, shared), again = repeats(shared), owner = new Map();
  for (const read of logs) {
    const log = withoutBegun(read, begun);
    const steps = [], copied = []; for (const s of log.steps) if (again(s)) { const from = owner.get(s.message); if (from && from !== log.file) copied.push({ step: s, from }); } else { steps.push(s); if (!owner.has(s.message)) owner.set(s.message, log.file); }
    // Nothing but a message so far. It has no tokens yet, so it's kept apart from the sessions.
    if (!log.steps.length) { if (!log.helper && log.runs.length) sent.push(log); continue; }
    const s0 = log.steps[0];
    const opened = s0.input + s0.read + s0.write5m + s0.write1h;
    const once = (l, k) => l.filter(x => !seen.has(k + x.id) && seen.add(k + x.id));
    out.push({ ...log, steps, copied, began: s0.at, held: read.steps.length, lastAt: log.steps[log.steps.length - 1].at, sent: once(log.sent, 'sent '), retries: once(log.retries, 'retry '), gaveUp: once(log.gaveUp, 'end '), startup: opened, loaded: Math.max(0, opened - log.opener), fresh: steps[0] === s0, lastRun: log.steps[log.steps.length - 1].run });
  }
  return { sessions: out, sent, unreadable };
}

// Sorts one session's tools and calls again, now that the project's setup says
// which connector names there are. The session is changed, never the saved log.
function regroup(s, known) {
  const again = p => p && p.kind === 'tools' && p.list ? toolsPiece(p.list, known) : p;
  s.opening = s.opening.map(again); s.late = s.late.map(again); s.calls = callsOf(s.mcp, known);
}
// Every connector name the setup or the logs give in full.
function knownServers(dir, root, sessions) {
  const out = new Set([...outsideServers(dir, root).keys(), ...projectServers(root).map(serverKey)]);
  for (const s of sessions) for (const p of [...s.opening, ...s.late]) if (p && p.kind === 'instructions') for (const k of Object.keys(p.servers)) out.add(k);
  return out;
}

// The folder whose files Claude Code loads: the repository root, or the folder itself.
function projectRoot(cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return cwd;
  }
}

const settingsFiles = (dir, root) => [path.join(dir, 'settings.json'), path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')];

function overrides(dir, root) {
  const out = {};
  for (const f of settingsFiles(dir, root)) {
    try { Object.assign(out, JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')).skillOverrides); } catch { /* missing or not plain JSON */ }
  }
  return out;
}

function imports(file, text, seen, out, depth = 0) {
  if (depth > 3) return;
  const lines = md.splitLines(text), kinds = md.annotate(lines);
  const plain = lines.filter((_, i) => kinds[i] === 'text').join('').replace(/`[^`\n]*`/g, '');
  for (const m of plain.matchAll(/(?:^|\s)@([^\s@]+)/g)) {
    const ref = m[1].replace(/[.,;:)]+$/, '');
    const target = real(ref.startsWith('~/') ? path.join(os.homedir(), ref.slice(2)) : path.resolve(path.dirname(file), ref));
    let ok = false; try { ok = fs.statSync(target).isFile() && fs.statSync(target).size < 2e6; } catch { /* not a file reference */ }
    if (!ok || seen.has(target)) continue;
    seen.add(target);
    const t = read(target);
    out.push({ path: target, text: t, scope: 'import', editable: false });
    imports(target, t, seen, out, depth + 1);
  }
}

function rules(dir) {
  const out = [];
  for (const e of list(dir)) {
    const f = path.join(dir, e.name);
    if (isDir(f)) out.push(...rules(f));
    else if (e.name.endsWith('.md') && !('paths' in md.frontmatter(read(f) || '').data)) out.push(f);
  }
  return out;
}

// A glob from claudeMdExcludes as a test on a whole path with forward slashes.
function glob(pattern) {
  const p = String(pattern).replace(/\\/g, '/'); let re = '', depth = 0, end = 0; const ends = [];
  // Where a brace is closed, and whether what is in it has a comma of its own.
  const close = i => { for (let n = 0; i < p.length; i++) { if (p[i] === '{') n++; else if (p[i] === '}' && !--n) return i; } return -1; };
  const parts = t => { let n = 0; for (const c of t) { if (c === '{') n++; else if (c === '}') n--; else if (c === ',' && !n) return true; } return false; };
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') { if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i++; } }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{' && (end = close(i)) > 0) {
      // Braces hold a choice only with a comma or a range in them. Without, they're part of the name, as Claude Code reads them.
      const inside = p.slice(i + 1, end), r = /^(\d{1,4})\.\.(\d{1,4})$|^([a-z])\.\.([a-z])$/i.exec(inside);
      if (r) { const [a, b] = r[1] ? [+r[1], +r[2]] : [r[3].charCodeAt(0), r[4].charCodeAt(0)], l = []; for (let n = Math.min(a, b); n <= Math.max(a, b); n++) l.push(r[1] ? n : String.fromCharCode(n)); re += `(?:${l.join('|')})`; i = end; }
      else if (parts(inside)) { re += '(?:'; depth++; ends.push(end); } else { re += '\\{'; }
    }
    else if (c === '}' && ends[ends.length - 1] === i) { re += ')'; depth--; ends.pop(); }
    else if (c === ',' && depth) re += '|';
    else if (c === '[' && p.indexOf(']', i + 2) > 0) { const j = p.indexOf(']', i + 2); re += '[' + p.slice(i + 1, j).replace(/^!/, '^').replace(/[\\\]]/g, '\\$&') + ']'; i = j; }
    else re += c.replace(/[.+^$()|[\]{}\\]/g, '\\$&');
  }
  try { return new RegExp('^' + re + ')'.repeat(depth) + '$', process.platform === 'win32' ? 'i' : ''); } catch { return null; }
}
// Files the person told Claude Code to skip. Every settings file can add to the list.
function excluded(dir, root) {
  const tests = settingsFiles(dir, root).flatMap(f => { const v = parsed(f).claudeMdExcludes; return Array.isArray(v) ? v : []; }).filter(v => typeof v === 'string' && v).map(glob).filter(Boolean);
  return f => tests.length > 0 && [f, real(f)].some(x => tests.some(t => t.test(x.replace(/\\/g, '/'))));
}
// Which of CLAUDE.md and AGENTS.md load. Claude Code reads this from the
// person's own settings only, under the built-in plugin's new or old name.
const MODES = ['claude-md-or-agents-md', 'claude-md-and-agents-md', 'claude-md', 'managed-only'];
function instructionMode(dir) {
  const c = parsed(path.join(dir, 'settings.json')).pluginConfigs || {}, of = k => c[k] && c[k].options && c[k].options.instructionFiles;
  const v = of('cc-plugin-agents-md@builtin') || of('agents-md@builtin');
  return MODES.includes(v) ? v : MODES[0];
}
const inside = (root, f) => { const r = path.relative(root, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

// Files that load at the start of a session, in the order they are searched
// for repeats: shared project files first, so a private copy is the one dropped.
// start is the folder the session was opened in, when that's inside the
// project: Claude Code then also loads the files of every folder on the way down.
function instructionFiles(dir, root, start) {
  const out = [], seen = new Set(), skip = excluded(dir, root), mode = instructionMode(dir);
  // Only what the organization manages loads then, and that isn't read here.
  if (mode === 'managed-only') return out;
  const add = (f, scope, editable = true, more = {}) => {
    const p = real(f);
    if (seen.has(p) || skip(f)) return;
    const text = read(p);
    if (text === null) return;
    seen.add(p); out.push({ path: p, text, scope, editable, ...more });
  };
  const below = []; if (start && inside(root, start) && isDir(start)) for (let d = start; inside(root, d); d = path.dirname(d)) below.unshift(d);
  // AGENTS.md is read only when no CLAUDE.md is here or above. The person's own one doesn't count.
  const up = [start && below.length ? start : root]; while (path.dirname(up[0]) !== up[0]) up.unshift(path.dirname(up[0]));
  const claude = up.flatMap(d => ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'].map(f => path.join(d, f))).some(f => fs.existsSync(f) && real(f) !== real(path.join(dir, 'CLAUDE.md')));
  const agents = d => mode === 'claude-md-and-agents-md' || (mode === MODES[0] && !claude) ? [path.join(d, 'AGENTS.md'), path.join(d, '.claude', 'AGENTS.md')] : [];
  const rule = { rule: true };
  [path.join(root, 'CLAUDE.md'), path.join(root, '.claude', 'CLAUDE.md'), ...agents(root)].forEach(f => add(f, 'project'));
  rules(path.join(root, '.claude', 'rules')).forEach(f => add(f, 'project', true, rule));
  add(path.join(root, 'CLAUDE.local.md'), 'project');
  // These load only for sessions opened in that folder or below it.
  for (const d of below) {
    const from = { from: path.relative(root, d).replace(/\\/g, '/') };
    [path.join(d, 'CLAUDE.md'), path.join(d, '.claude', 'CLAUDE.md'), ...agents(d)].forEach(f => add(f, 'project', true, from));
    rules(path.join(d, '.claude', 'rules')).forEach(f => add(f, 'project', true, { ...from, ...rule }));
    add(path.join(d, 'CLAUDE.local.md'), 'project', true, from);
  }
  add(path.join(dir, 'CLAUDE.md'), 'personal');
  rules(path.join(dir, 'rules')).forEach(f => add(f, 'personal', true, rule));
  // Claude Code also loads these from every folder above the project.
  for (let d = root; path.dirname(d) !== d;) {
    d = path.dirname(d);
    [path.join(d, 'CLAUDE.md'), path.join(d, '.claude', 'CLAUDE.md'), ...agents(d)].forEach(f => add(f, 'above', false));
    rules(path.join(d, '.claude', 'rules')).forEach(f => add(f, 'above', false, rule));
    add(path.join(d, 'CLAUDE.local.md'), 'above', false);
  }
  for (const f of [...out]) imports(f.path, f.text, seen, out);
  for (const f of out) f.tokens = loaded(f.text, f.rule);
  return out;
}
// Claude Code takes the settings block off the top of a rule before it loads it.
const loaded = (text, rule) => md.loadedTokens(rule ? md.frontmatter(text).body : text);

const HIDDEN = new Set(['off', 'user-invocable-only']);
// What one skill puts in the list that loads at startup. Its body loads only when it's used.
function listed(text, folder, state) {
  const { data, body } = md.frontmatter(text), name = data.name || folder;
  const about = [data.description || (body.split(/\r?\n/).find(l => l.trim()) || '').trim(), data.when_to_use].filter(Boolean).join(' ').slice(0, 1536);
  const hidden = HIDDEN.has(state) || /^true$/i.test(data['disable-model-invocation'] || '') || !!data.paths;
  return { name, about, hidden, tokens: hidden ? 0 : md.estimateTokens(`- ${name}: ${state === 'name-only' ? '' : about}\n`, 'list') };
}

// The skills each helper agent asks for by name. It gets their whole text when
// it starts, whether or not Claude can see them in its list.
function preloaded(dir, root) {
  const by = new Map(), walk = d => { for (const e of list(d)) { const f = path.join(d, e.name); if (isDir(f)) walk(f); else if (e.name.endsWith('.md')) {
    const { data } = md.frontmatter(read(f) || ''); if (!data.skills) continue;
    for (const n of data.skills.replace(/[[\]]/g, ' ').split(/[\s,]+/).map(x => x.replace(/^['"]|['"]$/g, '')).filter(x => x && x !== '-')) by.set(n, [...(by.get(n) || []), data.name || e.name.replace(/\.md$/, '')]);
  } } };
  walk(path.join(dir, 'agents')); walk(path.join(root, '.claude', 'agents'));
  return by;
}
// When the skill's file first existed here, as near as the file's dates say.
const since = f => { try { const st = fs.statSync(f); return Math.min(st.birthtimeMs || Infinity, st.mtimeMs); } catch { return 0; } };

function skills(dir, root) {
  const set = overrides(dir, root), out = [], off = [], seen = new Set(), agents = preloaded(dir, root);
  for (const [scope, base] of [['personal', path.join(dir, 'skills')], ['project', path.join(root, '.claude', 'skills')]])
    for (const e of list(base)) {
      if (e.name.startsWith('.') || e.name.toLowerCase() === 'synced') continue;
      const file = path.join(base, e.name, 'SKILL.md'), text = read(file);
      if (text === null) continue;
      const { data } = md.frontmatter(text), names = [...new Set([data.name || e.name, e.name])];
      if (seen.has(names[0])) continue;
      seen.add(names[0]);
      const { about, hidden, tokens } = listed(text, e.name, names.map(n => set[n]).find(Boolean) || 'on');
      if (hidden) { off.push({ names, name: names[0], scope, hidden }); continue; }
      const neededBy = [...new Set(names.flatMap(n => agents.get(n) || []))];
      out.push({ names, name: names[0], scope, file, about, tokens, since: since(file), neededBy: neededBy.length ? neededBy : undefined,
        // Claude can no longer pick the skill, but typing /name still runs it.
        // The person's own settings can be a link to a file kept elsewhere, and the link has to stay.
        off: { path: scope === 'personal' ? real(path.join(dir, 'settings.json')) : path.join(root, '.claude', 'settings.local.json'), key: 'skillOverrides', value: 'user-invocable-only' } });
    }
  return { skills: out, hidden: off };
}

const parsed = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) || {}; } catch { return {}; } };
// Servers in the project's own .mcp.json have their own list in a settings file.
function projectServers(root) {
  try { return Object.keys(JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8').replace(/^\uFEFF/, '')).mcpServers || {}); } catch { return []; }
}
const serverOff = root => ({ path: path.join(root, '.claude', 'settings.local.json'), key: 'disabledMcpjsonServers' });
// Any other server or connector can be refused by its exact name, for this project only.
const serverDeny = root => ({ path: path.join(root, '.claude', 'settings.local.json'), key: 'deniedMcpServers', field: 'serverName' });

// What the person set up outside the project. Claude Code keeps it in one file,
// next to its folder or inside it, which is only read here.
function ownConfig(dir, root) {
  const j = { ...(path.basename(dir) === '.claude' ? parsed(path.join(path.dirname(dir), '.claude.json')) : {}), ...parsed(path.join(dir, '.claude.json')) };
  const same = p => { const r = real(p).replace(/\\/g, '/'); return process.platform === 'win32' ? r.toLowerCase() : r; }, here = Object.entries(j.projects || {}).find(([k]) => same(k) === same(root));
  return { all: j, project: here && here[1] || {} };
}
// The exact names of servers the logs only show as mcp__name__tool. A name that
// can't be known for sure is left out, because a wrong one would do nothing.
function outsideServers(dir, root) {
  const { all, project } = ownConfig(dir, root), apps = Array.isArray(all.claudeAiMcpEverConnected) ? all.claudeAiMcpEverConnected.filter(n => typeof n === 'string') : [];
  return new Map([...Object.keys(all.mcpServers || {}), ...Object.keys(project.mcpServers || {}), ...(Array.isArray(project.disabledMcpServers) ? project.disabledMcpServers : []), ...apps].map(n => [serverKey(n), n]));
}
const nameOf = (key, shown, known) => known.get(key) || (shown && shown !== key ? shown : null) || (/^claude_ai_[A-Za-z0-9]+$/.test(key) ? 'claude.ai ' + key.slice(10) : null);

// Servers that are already refused, in a settings file or in the /mcp list.
function serversOff(dir, root) {
  const list = v => Array.isArray(v) ? v : [];
  return [...settingsFiles(dir, root).map(parsed).flatMap(j => [...list(j.disabledMcpjsonServers), ...list(j.deniedMcpServers).map(x => x && x.serverName)]), ...list(ownConfig(dir, root).project.disabledMcpServers)].filter(x => typeof x === 'string');
}

// Tokens that one version of a file adds to every session's start.
function startupTokens(file, text, setup, set) {
  if (text === null) return 0;
  const folder = path.basename(path.dirname(file));
  if (path.basename(file) === 'SKILL.md') { const { name } = listed(text, folder); return listed(text, folder, set[name] || set[folder]).tokens; }
  if (/[\\/]\.claude[\\/]rules[\\/]/.test(file) && 'paths' in md.frontmatter(text).data) return 0;
  const f = setup.files.find(f => f.path === file);
  return f ? loaded(text, f.rule) : 0;
}

const readSetup = (dir, root, start) => ({ files: instructionFiles(dir, root, start), ...skills(dir, root) });

module.exports = { id, name, forget, wordsOf, PICTURE, defaultDir, readLog, readSessions, projectRoot, readSetup, regroup, knownServers, glob, overrides, startupTokens, settingsFiles, projectServers, serverOff, serverDeny, outsideServers, nameOf, serversOff, serverKey };
