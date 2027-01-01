'use strict';
// One run, step by step: what the person wrote, what Claude did in each step,
// what came back, and the lines of the log that say so. It's read from Claude
// Code's own log when the page asks for it, so it uses no tokens.
const fs = require('fs'), path = require('path');
const { split, runsOf, placeOf, helpersOf, label, isWorking } = require('./runs'), { loadedOf } = require('./prices'), { detailOf, add, none } = require('./detail');
const MOST = 8;

// Passwords and keys in a command or a result don't belong on a screen.
const KEYS = [[/-----BEGIN[\s\S]*?(?:-----END[^\n]*|$)/g, '[hidden]'], [/((?:key|token|secret|passw(?:or)?d|authorization|bearer)["']?\s*[:=]\s*["']?(?:bearer\s+)?)[^\s"',;]{6,}/gi, '$1[hidden]'], [/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[a-z]|eyJ|AKIA|sb)[-_]?[\w.-]{16,}/g, '[hidden]']];
const hide = t => KEYS.reduce((s, [r, to]) => s.replace(r, to), t);
function cut(t, lines, chars) {
  const all = hide(String(t)).replace(/\r/g, '').replace(/\u001b\[[\d;]*m/g, '').trim().split('\n'), some = all.slice(0, lines).map(l => l.length > 300 ? l.slice(0, 300) + '…' : l).join('\n'), s = some.length > chars ? some.slice(0, chars) + '…' : some;
  return all.length > lines && !s.endsWith('…') ? `${s}\n…` : s;
}
const oneLine = (t, chars) => cut(t, 1, chars).replace(/\n…$/, '');
const words = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x && x.type === 'text' ? x.text : x && x.type === 'image' ? '[picture]' : '').join('\n') : '';
const size = t => t ? t.replace(/\n$/, '').split('\n').length : 0, many = (n, one) => `${n.toLocaleString('en-US')} ${n === 1 ? one : one + 's'}`;

// Says what a tool call did. The words follow from the log alone: title for the
// list, did for the explanation, shown for the text that went in.
function tell(c, short) {
  const i = c.input || {}, file = i.file_path || i.notebook_path, f = file && short(String(file)), base = f && f.split('/').pop(), about = i.description && hide(String(i.description)).trim(), n = c.name, q = t => `“${hide(String(t)).replace(/\s+/g, ' ').slice(0, 120)}”`;
  if (n === 'Read' && f) return { title: `Read ${base}`, did: `Claude read ${f}.` };
  if (n === 'Write' && f) return { title: `Wrote ${base}`, did: `Claude wrote ${f}, ${many(size(String(i.content || '')), 'line')}.`, shown: [['What it wrote', cut(i.content || '', 8, 700)]] };
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(n) && f) {
    const e = Array.isArray(i.edits) ? i.edits : typeof i.old_string === 'string' ? [i] : [], first = e[0];
    return { title: `Changed ${base}`, did: first ? `Claude changed ${f}. It replaced ${many(e.reduce((a, x) => a + size(String(x.old_string || '')), 0), 'line')} with ${many(e.reduce((a, x) => a + size(String(x.new_string || '')), 0), 'line')}.` : `Claude changed ${f}.`, shown: first ? [['Before', cut(first.old_string || '', 6, 500)], ['After', cut(first.new_string || '', 6, 500)]] : [] };
  }
  if (/^(Bash|PowerShell)$/.test(n)) return { title: about || 'Ran a command', did: about ? `Claude ran a command and described it as ${q(about)}.` : 'Claude ran a command.', shown: [['Command', cut(i.command || '', 10, 800)]] };
  if (/^(Grep|Glob|LS)$/.test(n)) return { title: i.pattern ? `Searched for ${q(i.pattern)}` : 'Looked through your files', did: i.pattern ? `Claude searched your files for ${q(i.pattern)}.` : 'Claude looked at which files there are.' };
  if (/^(Agent|Task)$/.test(n)) return { title: about ? `Started a helper: ${about}` : 'Started a helper agent', did: `Claude started a helper agent${about ? ` for ${q(about)}` : ''}. The helper’s tokens are in a row of their own.` };
  if (n === 'WebFetch' || n === 'WebSearch') { const w = i.url || i.query || ''; return { title: n === 'WebFetch' ? 'Opened a web page' : `Searched the web for ${q(w)}`, did: n === 'WebFetch' ? `Claude opened a web page: ${hide(String(w)).slice(0, 200)}` : `Claude searched the web for ${q(w)}.` }; }
  if (n === 'Skill') return { title: `Used the skill ${i.skill || i.command || ''}`.trim(), did: `Claude loaded the skill ${q(i.skill || i.command || 'unknown')}.` };
  const code = i.code || i.expression || i.script, note = code && /^\s*(?:\(.*?=>\s*\{\s*)?\/\/\s*(.+)/.exec(String(code)), what = note ? note[1].trim() : about;
  return { title: what ? oneLine(what, 80) : `Used ${label(n)}`, did: `Claude used ${label(n)}${what ? `. Its own note says ${q(what)}` : ''}.`, shown: Object.keys(i).length ? [[code ? 'Code it ran' : 'What it sent', cut(code || JSON.stringify(i, null, 1), 10, 800)]] : [] };
}

function shorter(root) {
  const same = f => process.platform === 'win32' ? f.toLowerCase() : f, r = root ? root.replace(/\\/g, '/').replace(/\/$/, '') + '/' : null;
  return f => { const n = f.replace(/\\/g, '/'); return r && same(n).startsWith(same(r)) ? n.slice(r.length) : path.posix.basename(n); };
}

// The log's rows, with their line numbers, sorted by what they belong to.
function rowsOf(file, wordsOf) {
  const replies = new Map(), results = new Map(), asked = [];
  fs.readFileSync(file, 'utf8').split('\n').forEach((t, i) => {
    let r; try { r = JSON.parse(t); } catch { return; }
    const m = r && r.message; if (!m) return;
    if (r.type === 'user') {
      if (Array.isArray(m.content)) for (const c of m.content) if (c && c.type === 'tool_result' && !results.has(c.tool_use_id)) results.set(c.tool_use_id, { line: i + 1, at: Date.parse(r.timestamp) || 0, bad: !!c.is_error, text: words(c.content) });
      const said = wordsOf(r); if (said) asked.push({ line: i + 1, at: Date.parse(r.timestamp) || 0, text: said });
    }
    if (r.type === 'assistant') {
      const id = m.id || r.uuid, g = replies.get(id) || { lines: [], said: [], uses: new Map() }; replies.set(id, g); g.lines.push(i + 1);
      for (const c of Array.isArray(m.content) ? m.content : []) { if (c && c.type === 'tool_use') g.uses.set(c.id, c); if (c && c.type === 'text' && c.text && c.text.trim()) g.said.push(c.text.trim()); }
    }
  });
  return { replies, results, asked };
}

function came(results) {
  const l = results.filter(Boolean); if (!l.length) return { text: 'No result is in the log yet.', bad: false };
  const bad = l.filter(r => r.bad), first = bad[0] && oneLine(bad[0].text.replace(/<\/?tool_use_error>/g, ''), 160);
  if (bad.length) return { text: `${l.length === 1 ? 'It' : `${bad.length} of ${l.length}`} ended with an error${first ? `: ${first}` : '.'}`, bad: true };
  const n = l.reduce((a, r) => a + size(r.text), 0), one = l.length === 1 && n === 1 ? oneLine(l[0].text, 160) : '';
  return { text: !n ? 'It worked, and nothing was sent back.' : one ? `It answered: ${one}` : `It worked and sent back ${many(n, 'line')}.`, bad: false };
}

function walk({ projects, wordsOf, files = 0 }, pick, at) {
  const s = pick.session, helpers = helpersOf(projects, pick), runs = runsOf(s, helpers), run = runs.find(r => r.at === at); if (!run) throw new Error('That run is no longer in the logs.');
  const loaded = loadedOf(s), short = shorter(pick.project.root), { replies, results, asked } = rowsOf(s.file, wordsOf), mine = s.steps.filter(x => ((s.runs[x.run] || {}).at || x.at) === at);
  const detail = new Map(detailOf(s, files).map((d, i) => [s.steps[i], d])); let before = null;
  const steps = mine.map((x, n) => {
    const g = replies.get(x.message) || { lines: [], said: [], uses: new Map() }, k = split(x, loaded), uses = [...g.uses.values()], told = uses.map(c => tell(c, short)), back = uses.map(c => results.get(c.id)), end = uses.length ? came(back) : null, last = n === mine.length - 1;
    const said = g.said.length ? cut(g.said.join('\n\n'), 8, 700) : '';
    const why = !n ? 'You sent the message above.' : before.uses ? `Step ${n} ${before.bad ? 'ended with an error' : 'was done'}. ${before.bad ? 'The error' : 'Its result'} had to go back to Claude before it could go on.` : 'Claude Code asked Claude to go on.';
    before = { uses: uses.length, bad: end && end.bad };
    return { at: x.at, title: told.length ? told[0].title + (told.length > 1 ? `, and ${told.length - 1} more` : '') : last ? 'Answered you' : 'Wrote to you', did: told.length ? told.slice(0, MOST).map(t => t.did).join(' ') + (told.length > MOST ? ` It did ${told.length - MOST} more things in this step.` : '') : 'Claude wrote its answer and used no tools.',
      why, guess: n > 0, back: end ? end.text : 'Nothing. No tool was used.', bad: !!(end && end.bad), said, lines: g.lines, startup: k.startup, reread: k.reread, newInput: k.newInput, output: k.output, total: k.startup + k.reread + k.newInput + k.output,
      more: detail.get(x), raw: [x.input, x.read, x.write5m + x.write1h, x.output],
      log: uses.slice(0, MOST).flatMap((c, i) => [...(told[i].shown || []).map(([head, text]) => ({ head: `${label(c.name)}: ${head.toLowerCase()}`, text })), ...(back[i] ? [{ head: `Result of ${label(c.name)}`, line: back[i].line, bad: back[i].bad, text: cut(back[i].text, 10, 900) || '(empty)' }] : [])]) };
  });
  // A helper works beside the steps, so all of it is one row at the time it finished.
  const place = placeOf(s, helpers, runs);
  for (const h of helpers) if (h.steps.length && runs[place(h)] === run) {
    const sum = { startup: 0, reread: 0, newInput: 0, output: 0 }, raw = [0, 0, 0, 0], more = detailOf(h).reduce(add, none()); for (const x of h.steps) { const k = split(x, loadedOf(h)); for (const p in sum) sum[p] += k[p]; [x.input, x.read, x.write5m + x.write1h, x.output].forEach((v, i) => { raw[i] += v; }); }
    steps.push({ at: h.steps[h.steps.length - 1].at, helper: true, title: 'A helper agent finished its work', did: `A helper agent that Claude started did part of the work in ${many(h.steps.length, 'step')} of its own.`, why: 'Claude started it in this run.', guess: false, back: 'Its report went back to Claude.', bad: false, said: '', lines: [], file: path.basename(h.file), ...sum, total: sum.startup + sum.reread + sum.newInput + sum.output, more, raw, log: [] });
  }
  steps.sort((a, b) => a.at - b.at);
  const row = asked.find(a => a.at === at), working = run === runs[runs.length - 1] && isWorking(s);
  return { session: pick.id, at, project: pick.project.name, byProject: !!pick.byProject, asked: row ? cut(row.text, 40, 4000) : run.text, askedLine: row ? row.line : null, file: path.basename(s.file), total: run.total, working, steps };
}
// picks: the logs of one session. It has two with one name when it went on in another folder, and
// a run can have steps in both. files: how big the instruction files of a pick's project are.
function walkAll({ projects, wordsOf, files }, picks, at) {
  const has = picks.filter(p => p.session.steps.some(x => ((p.session.runs[x.run] || {}).at || x.at) === at)), parts = (has.length ? has : picks.slice(0, 1)).map(p => walk({ projects, wordsOf, files: files(p) }, p, at));
  if (parts.length === 1) return parts[0];
  const last = d => Math.max(...d.steps.filter(s => !s.helper).map(s => s.at)), [d, ...older] = parts.sort((a, b) => last(b) - last(a)), steps = [d, ...older].flatMap(p => p.steps).sort((a, b) => a.at - b.at);
  steps.filter(s => !s.helper).forEach((s, i) => { if (i && !s.guess) Object.assign(s, { why: 'Claude Code asked Claude to go on, in another folder.', guess: true }); });
  return { ...d, total: parts.reduce((n, p) => n + p.total, 0), steps };
}
module.exports = { walk, walkAll, hide };
