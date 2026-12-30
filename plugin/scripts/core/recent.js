'use strict';
// Tokens of the last minutes and hours. Each step counts at the time it happened,
// so a long run that began earlier only adds the steps inside the window.
const { split, helpersOf, isWorking, label, PARTS } = require('./runs'), { loadedOf } = require('./prices');
const MOST = 100, WINDOWS = [5, 10, 20, 30, 60, 120, 360, 1440];

// What Claude did in one step, in a few words.
const VERBS = { Read: 'Read', Edit: 'Changed', MultiEdit: 'Changed', NotebookEdit: 'Changed', Write: 'Wrote', Grep: 'Searched for', Glob: 'Looked for', Bash: 'Ran', PowerShell: 'Ran', Agent: 'Started a helper agent:', Task: 'Started a helper agent:', WebFetch: 'Opened a web page:', WebSearch: 'Searched the web for' };
function didIn(calls) {
  if (!calls.length) return 'Answered';
  const c = calls[0], what = c.file ? c.file.split(/[\\/]/).pop() : c.what, first = c.name === 'Skill' ? `Used the skill ${c.skill || ''}`.trim() : VERBS[c.name] && what ? `${VERBS[c.name]} ${what}` : `Used ${label(c.name)}`;
  return calls.length > 1 ? `${first}, and ${calls.length - 1} more` : first;
}

// list: the sessions to count, as sessionsOf gives them.
function recent(projects, list, now = Date.now()) {
  const out = WINDOWS.map(minutes => ({ minutes, sessions: 0, steps: 0, helperSteps: 0, helperCount: 0, total: 0, ...Object.fromEntries(PARTS.map(p => [p, 0])) })), from = now - WINDOWS[WINDOWS.length - 1] * 6e4, moves = [];
  for (const s of list) {
    const seen = new Set();
    for (const h of [s.session, ...helpersOf([s.project], s.id)]) {
      const helper = h !== s.session, had = new Set();
      for (const x of h.steps) {
        if (x.at <= from) continue;
        const k = split(x, loadedOf(h)), all = PARTS.reduce((n, p) => n + (k[p] || 0), 0);
        for (const w of out) if (x.at > now - w.minutes * 6e4) {
          if (helper) { w.helpers += all; w.helperSteps++; } else { w.steps++; for (const p in k) w[p] += k[p]; }
          w.total += all; seen.add(w); if (helper) had.add(w);
        }
        moves.push({ at: x.at, name: s.name, project: s.project.name, helper, calls: x.did, again: k.startup + k.reread, fresh: k.newInput, output: k.output, total: all });
      }
      for (const w of had) w.helperCount++;
    }
    for (const w of seen) w.sessions++;
  }
  moves.sort((a, b) => b.at - a.at);
  return { windows: out, newest: list.reduce((n, s) => Math.max(n, s.last), 0), working: list.some(s => isWorking(s.session, now)), steps: moves.slice(0, MOST).map(({ calls, ...m }) => ({ ...m, did: didIn([...(calls || [])]) })) };
}
module.exports = { recent, WINDOWS };
