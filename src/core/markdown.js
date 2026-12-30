'use strict';
const splitLines = text => text.split(/(?<=\n)/);
// Characters per token, measured in real Claude Code sessions on the newer
// models by comparing openings that differ in one thing: CLAUDE.md text, the
// skill list, and connectors (tool names and their instructions). Estimates
// only, but far closer than the usual four characters a token. What commands and
// files put in the conversation is denser than prose: numbers, paths and code.
const RATE = { prose: 3.5, list: 3.0, connector: 2.2, result: 2.3 };
// Models before 4.7 use an older tokenizer. Anthropic says the newer one gives
// about 30% more tokens for the same text.
const OLDER = 1.3;
function olderTokenizer(model) {
  const m = String(model || ''), a = /claude-(\d)(?:-(\d))?-(?:opus|sonnet|haiku)/.exec(m), b = /claude-(?:opus|sonnet|haiku)-(\d)(?:-(\d)(?!\d))?/.exec(m), v = a || b;
  return !!v && +v[1] + (+v[2] || 0) / 10 < 4.7;
}
// The model of the project that is being read, for estimates made without one.
let current = '';
const forModel = model => { current = model || ''; };
const estimate = (chars, kind = 'prose', model = current) => Math.round(chars / ((RATE[kind] || RATE.prose) * (olderTokenizer(model) ? OLDER : 1)));
const estimateTokens = (text, kind, model) => estimate(text.length, kind, model);

// Marks the lines that sit inside fenced code, and the ones inside block-level
// HTML comments, which Claude Code strips before sending the file. A settings
// block at the top of the file counts as code, so it's never offered as a trim.
function annotate(lines) {
  let fence = null, comment = false;
  const top = /^\uFEFF?---\s*$/.test(lines[0] || '') ? lines.findIndex((l, i) => i && l.trim() === '---') : -1;
  return lines.map((raw, i) => {
    if (i <= top) return 'code';
    const t = raw.trim();
    if (comment) { if (t.includes('-->')) comment = false; return 'comment'; }
    if (fence) { if (new RegExp('^' + fence[0] + '{' + fence.length + ',}$').test(t)) fence = null; return 'code'; }
    const f = /^(`{3,}|~{3,})/.exec(t);
    if (f) { fence = f[1]; return 'code'; }
    if (t.startsWith('<!--')) { if (!t.includes('-->')) comment = true; else if (!t.endsWith('-->')) return 'text'; return 'comment'; }
    return 'text';
  });
}

const headingOf = (line, kind) => {
  const m = kind === 'text' && /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line.replace(/^\uFEFF/, ''));
  return m ? { level: m[1].length, title: m[2] } : null;
};

const loadedText = (lines, kinds, start = 0, end = lines.length) => {
  let out = '';
  for (let i = start; i < end; i++) if (kinds[i] !== 'comment') out += lines[i];
  return out;
};

// Sections at the shallowest heading level that appears more than once, each
// with everything nested under it. start and end are line indexes, end excluded.
function sections(text) {
  const lines = splitLines(text), kinds = annotate(lines), heads = [];
  lines.forEach((l, i) => { const h = headingOf(l, kinds[i]); if (h) heads.push({ ...h, start: i }); });
  let level = 0;
  for (let n = 1; n <= 6 && !level; n++) if (heads.filter(h => h.level === n).length > 1) level = n;
  if (!level) return [];
  return heads.filter(h => h.level === level).map(h => {
    const next = heads.find(o => o.start > h.start && o.level <= level);
    const end = next ? next.start : lines.length;
    return { title: h.title, start: h.start, end, tokens: estimateTokens(loadedText(lines, kinds, h.start, end)) };
  });
}

const BULLET = /^(\s*)([-*+]|\d+[.)])\s+/;
const normalize = s => s.replace(BULLET, '').replace(/\s+/g, ' ').trim().toLowerCase();

// Paragraphs and list items that can be removed whole. A list item with items
// nested under it, a table row and a line that introduces a list are left out.
// Each one comes with its heading and with the lines that introduce it, such as
// “Never:” above a list, because the same words can mean something else there.
function blocks(text) {
  const lines = splitLines(text), kinds = annotate(lines), out = [];
  let heading = '', i = 0, leads = [];
  const indent = s => /^\s*/.exec(s)[0].replace(/\t/g, '    ').length;
  while (i < lines.length) {
    const h = headingOf(lines[i], kinds[i]);
    if (h) { heading = h.title; leads = []; i++; continue; }
    if (kinds[i] !== 'text' || !lines[i].trim()) { i++; continue; }
    const start = i, item = BULLET.test(lines[i]);
    i++;
    while (i < lines.length && kinds[i] === 'text' && lines[i].trim() && !headingOf(lines[i], 'text') && !BULLET.test(lines[i])) i++;
    const body = lines.slice(start, i).join('');
    let j = i; while (j < lines.length && !lines[j].trim()) j++;
    const at = indent(lines[start]), deeper = j < lines.length && kinds[j] === 'text' && indent(lines[j]) > at, intro = /:\s*$/.test(body);
    if (item) leads = leads.filter(l => l.indent < at); else if (!at) leads = [];
    if (deeper || intro) leads.push({ indent: item ? at : -1, text: normalize(body).replace(/\s*:$/, '') });
    if (deeper || /^\s*\|/.test(body) || intro) continue;
    const key = normalize(body);
    if (key.length >= 40) out.push({ key, start, end: i, heading, item, lead: leads.map(l => l.text).join(' > ') });
  }
  return out;
}

// Every paragraph, list, table and piece of code, in order, so a review can
// account for each one. Headings, comments and the settings on top are left out.
function passages(text) {
  const lines = splitLines(text), kinds = annotate(lines), out = [];
  const top = /^\uFEFF?---\s*$/.test(lines[0] || '') ? lines.findIndex((l, i) => i && l.trim() === '---') : -1;
  const kindOf = i => kinds[i] === 'code' ? 'code' : /^\s*\|/.test(lines[i]) ? 'table' : BULLET.test(lines[i]) ? 'list' : 'paragraph';
  const plain = i => i < lines.length && kinds[i] === 'text' && lines[i].trim() && !headingOf(lines[i], 'text');
  let heading = '', i = top + 1;
  while (i < lines.length) {
    const h = headingOf(lines[i], kinds[i]); if (h) heading = h.title;
    if (h || kinds[i] === 'comment' || !lines[i].trim()) { i++; continue; }
    const start = i, kind = kindOf(i); i++;
    if (kind === 'code') { while (i < lines.length && kinds[i] === 'code') i++; }
    else for (;;) {
      while (plain(i) && (kind === 'list' ? kindOf(i) !== 'table' : kindOf(i) === kind)) i++;
      // A list goes on after a blank line if more of it follows.
      let j = i; while (j < lines.length && kinds[j] === 'text' && !lines[j].trim()) j++;
      if (kind !== 'list' || j === i || !plain(j) || !(BULLET.test(lines[j]) || /^\s/.test(lines[j]))) break;
      i = j;
    }
    const body = lines.slice(start, i).join(''), tokens = estimateTokens(body), first = body.trim().replace(/\s+/g, ' ');
    out.push({ lines: i - start > 1 ? `${start + 1}-${i}` : String(start + 1), heading, kind, tokens, long: tokens >= LONG || undefined, starts: first.length > 80 ? first.slice(0, 80) + '…' : first });
  }
  return out;
}
const LONG = 40;

const loadedTokens = text => { const l = splitLines(text); return estimateTokens(loadedText(l, annotate(l))); };

// The few frontmatter fields needed here, including folded and literal blocks.
function frontmatter(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(text), data = {};
  if (!m) return { data, body: text };
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) { key = kv[1]; data[key] = /^[|>][+-]?$/.test(kv[2]) ? '' : kv[2]; }
    else if (key && /^\s+\S/.test(line)) data[key] += (data[key] ? ' ' : '') + line.trim();
  }
  for (const k in data) data[k] = data[k].trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  return { data, body: text.slice(m[0].length) };
}

// Whether two copies of the same words sit in the same place: under the same
// heading and the same introducing lines.
const sameLead = (a, b) => (a.lead || '') === (b.lead || '');
const sameHeading = (a, b) => (a.heading || '').trim().toLowerCase() === (b.heading || '').trim().toLowerCase();

module.exports = { RATE, estimate, forModel, olderTokenizer, sameLead, sameHeading, splitLines, estimateTokens, loadedTokens, sections, blocks, passages, frontmatter, annotate };
