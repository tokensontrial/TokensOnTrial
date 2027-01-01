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
// A capital that only starts the sentence doesn't count. Any other one can be
// part of a name, and DataRoot and DATAROOT are two names.
const fold = s => s.replace(/^\p{Lu}(?=[\p{Ll}'’]*(?![\p{L}\p{N}_./-]))/u, c => c.toLowerCase());
const normalize = s => fold(s.replace(BULLET, '').replace(/\s+/g, ' ').trim());
// The headings that a line sits under, from the top one down.
const under = (path, h) => [...path.filter(x => x.level < h.level), h];

// The one title at the top of a main instruction file is the name of the whole
// project, so it says nothing about where a line is, there or in another file with
// that title. Any other title does, such as “Windows” on a file with rules for Windows.
const isMain = f => !!f && !f.from && !f.rule && /(?:^|[\\/])(?:CLAUDE|AGENTS|CLAUDE\.local)\.md$/.test(f.path);
// A heading with a row of = or - under it.
const alone = (lines, kinds, i) => !i || !lines[i - 1].trim() || kinds[i - 1] !== 'text' || !!headingOf(lines[i - 1], 'text');
function underlined(lines, kinds, i, line = lines[i]) {
  const t = line.trim(), next = lines[i + 1] || ''; if (!t || kinds[i] !== 'text' || kinds[i + 1] !== 'text' || !/^ {0,3}(?:=+|-+)\s*$/.test(next) || BULLET.test(line) || /^[>|<]/.test(t) || !alone(lines, kinds, i)) return null;
  return { level: next.includes('=') ? 1 : 2, title: t };
}
function titleOf(lines, kinds) { const all = lines.map((l, i) => headingOf(l, kinds[i]) || underlined(lines, kinds, i)).filter(Boolean); return all.length && all[0].level === 1 && all.filter(h => h.level === 1).length === 1 ? normalize(all[0].title) : null; }
const projectNames = files => new Set(files.filter(isMain).map(f => { const l = splitLines(f.text); return titleOf(l, annotate(l)); }).filter(Boolean));

// What a line that introduces others says, without its marks. One that comes right
// after a list item, such as “Never:” with more items under it, begins something new.
const leadName = s => s.replace(/\*\*|__/g, '').replace(BULLET, '').replace(/\s+/g, ' ').trim().replace(/[*_\s]*[:—–][*_\s]*$/, ''), leadText = s => fold(leadName(s));
const introOf = (lines, kinds, i) => { if (/^\s/.test(lines[i]) || !INTRO.test(lines[i])) return false; let j = i + 1; while (j < lines.length && !lines[j].trim()) j++; return j < lines.length && kinds[j] === 'text' && BULLET.test(lines[j]); };

// Paragraphs and list items that can be removed whole. A list item with items
// nested under it, a table row and a line that introduces a list are left out.
// Each one comes with the headings over it and with the lines that introduce it,
// such as “Never:” above a list, because the same words can mean something else there.
// Keeps the headings over each line. Besides lines with #, these part a file as
// well: a line with a row of = or - under it, a short line in bold or italics by itself, and
// a tag such as <windows> on its own line, up to where it's closed.
const INTRO = /[:—–][*_]*\s*$/, HTML = /^(?:br|hr|img|p|div|details|summary|center|a|span|ul|ol|li|table|pre|code|sub|sup|b|i|em|strong)$/i;
function headsOf(lines, kinds, names = new Set()) {
  const named = names.has(titleOf(lines, kinds)), blank = i => !(lines[i] || '').trim(); let over = [], tags = [];
  return {
    // A heading or a tag at this line, or null. lines: how many lines it takes.
    // before: runs first when there is one, while the place is still the old one.
    at(i, line = lines[i], before = () => {}) {
      if (kinds[i] !== 'text') return null;
      let h = headingOf(line, 'text'), n = 1; const t = line.trim();
      if (!h) { h = underlined(lines, kinds, i, line); if (h) n = 2; }
      const bold = !h && alone(lines, kinds, i) && /^(\*{1,3}|_{1,3})([^*_]+)\1$/.exec(t); if (bold && !/[.!?:—–]$/.test(bold[2].trim()) && bold[2].trim().split(/\s+/).length <= 6 && (blank(i + 1) || BULLET.test(lines[i + 1]) || kinds[i + 1] !== 'text')) h = { level: 7, title: bold[2].trim() };
      if (h) { before(); over = under(over, h); return { title: h.title, level: h.level, lines: n }; }
      const tag = /^<(\/?)([a-z][\w-]*)(?:\s[^<>]*)?>$/i.exec(t); if (!tag || HTML.test(tag[2])) return null;
      before(); const k = tags.map(x => x.name).lastIndexOf(tag[2]); if (k >= 0) tags = tags.slice(0, k); if (!tag[1]) tags = [...tags.slice(-20), { name: tag[2], title: t.slice(1, -1) }];
      over = over.filter(x => x.level < 7); return { tag: true, title: t, lines: 1 };
    },
    place: () => [...tags.map(x => x.title), ...over.filter(x => !named || x.level > 1).map(x => x.title)],
  };
}

// names: the titles that are the name of the project.
function blocks(text, names = new Set()) {
  const lines = splitLines(text), kinds = annotate(lines), out = [], heads = headsOf(lines, kinds, names);
  let heading = '', i = 0, leads = [], after = false;
  const indent = s => /^\s*/.exec(s)[0].replace(/\t/g, '    ').length;
  while (i < lines.length) {
    const h = heads.at(i);
    if (h) { if (!h.tag) heading = h.title; leads = []; i += h.lines; continue; }
    // A list that comes after a piece of code stands by itself.
    if (kinds[i] === 'code' && /^\S/.test(lines[i])) leads = [];
    if (kinds[i] !== 'text' || !lines[i].trim()) { i++; continue; }
    const start = i, item = BULLET.test(lines[i]);
    i++;
    while (i < lines.length && kinds[i] === 'text' && lines[i].trim() && !headingOf(lines[i], 'text') && !BULLET.test(lines[i]) && !(item && introOf(lines, kinds, i))) i++;
    const body = lines.slice(start, i).join('');
    let j = i; while (j < lines.length && !lines[j].trim()) j++;
    const at = indent(lines[start]), deeper = j < lines.length && kinds[j] === 'text' && indent(lines[j]) > at, intro = INTRO.test(body), code = j < lines.length && kinds[j] === 'code';
    if (item) leads = leads.filter(l => l.indent < at); else if (!at) { leads = after ? leads : []; }
    after = false;
    if (deeper || intro) leads.push({ indent: item ? at : -1, text: leadText(body) }); if (intro && !item) { leads = leads.slice(-1); after = true; }
    // Words above a piece of code can be about that code.
    if (deeper || /^\s*\|/.test(body) || intro || code) continue;
    const key = normalize(body);
    if (key.length >= 40) out.push({ key, start, end: i, heading, place: heads.place(), item, lead: leads.map(l => l.text).join(' > ') });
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
// headings, up to the top one, and the same introducing lines.
const sameLead = (a, b) => (a.lead || '') === (b.lead || '');
const sameHeading = (a, b) => JSON.stringify(a.place.map(normalize)) === JSON.stringify(b.place.map(normalize));

module.exports = { headsOf, introOf, leadName, INTRO, projectNames, titleOf, headingOf, under, fold, RATE, estimate, forModel, olderTokenizer, sameLead, sameHeading, splitLines, estimateTokens, loadedTokens, sections, blocks, passages, frontmatter, annotate };
