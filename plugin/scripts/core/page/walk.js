'use strict';
// Step by step: one run, played one step at a time. Every bubble in the stack that's open has one
// of these, and only one of them plays at a time.
const short = v => v < 1000 ? String(v) : v < 999500 ? `${(v / 1000).toFixed(v < 99950 ? 1 : 0)}K` : `${(v / 1e6).toFixed(2)}M`;
const stepsOf = (n, helpers) => many(n, 'step') + (helpers ? ` and ${many(helpers, 'helper agent')}` : '');
const players = new Set();
function player() {
  const box = $('walkPage').content.firstElementChild.cloneNode(true), w = c => box.querySelector('.' + c); let walked = null, stepNo = 0, playing = false, timer = null, mark = '';
  const me = { box, touched: false, isPlaying: () => playing, play: () => { for (const p of players) if (p !== me) p.stop(); playing = true; tick(); }, stop: () => { playing = false; tick(); }, tick: () => tick(), forget: () => { mark = ''; }, close: () => { players.delete(me); playing = false; clearTimeout(timer); }, load };
  players.add(me);
  // Someone who goes to a step by hand is reading, so nothing moves by itself any more.
  const hold = () => { me.touched = true; me.stop(); };

  async function load(r) {
    const now = `${r.total} ${r.steps} ${r.state}`; if (mark === now) return; mark = now;
    let d; try { d = await ask(`/walk?session=${encodeURIComponent(r.session)}&at=${r.at}`); } catch (e) { if (mark === now) mark = ''; throw e; }
    if (mark !== now || !players.has(me)) return d;
    // A run that's still going stays at its end, unless someone went there by hand to read.
    const was = walked, atEnd = was && !playing && stepNo === was.steps.length - 1;
    walked = d; stepNo = was ? atEnd && was.working && !me.touched ? d.steps.length - 1 : Math.min(stepNo, d.steps.length - 1) : 0;
    // Drawing it again makes new buttons, so the one in use is found again.
    const at = [w('cols'), w('walkList')].map(b => [b, [...b.children].indexOf(document.activeElement)]).find(x => x[1] >= 0);
    if (d.steps.length) steady(drawWalk); if (at && at[0].children[at[1]]) at[0].children[at[1]].focus({ preventScroll: true }); if (!was || was.steps.length < 2) tick(); return d;
  }

  function drawWalk() {
    const d = walked, whole = Math.max(1, d.steps.reduce((n, s) => n + s.total, 0)); let sum = 0;
    for (const s of d.steps) { s.before = sum; sum += s.total; }
    const ours = !d.asked || OURS.test(d.asked);
    w('youHead').textContent = ours ? 'What started this run' : 'You wrote'; w('youText').textContent = d.asked ? quoted(d.asked) : 'A message without text';
    w('youNote').textContent = `${fullTime(d.at)}, ${d.byProject ? `in the Claude app. Your project worked on it here, in ${d.project}` : `in Claude Code, in ${d.project}`}.${d.askedLine ? ` It’s on line ${num(d.askedLine)} of the log.` : ''}`;
    // One graph. The line is the total so far, and each bar is only what its step added. A total is many
    // times bigger than a step, so each has its own height, and the key above says how much the highest is.
    const n = d.steps.length, most = Math.max(1, ...d.steps.map(s => s.total)), wide = n > 30 ? Math.ceil(n / 15) : 1, x = i => 100 * (i + 0.5) / n, y = s => 100 - 100 * (s.before + s.total) / whole;
    const svg = (tag, at) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); return e; }, path = cls => svg('polyline', { class: cls, 'vector-effect': 'non-scaling-stroke' }), g = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
    g.append(path('edge'), path('all'), path('sofar')); for (const e of g.children) e.setAttribute('points', d.steps.map((s, i) => `${x(i)},${y(s)}`).join(' '));
    w('keyLine').textContent = num(sum); w('keyBar').textContent = num(most);
    w('walk-line').replaceChildren(g, ...d.steps.map((s, i) => { const e = make('i', ''); e.style.left = `${x(i)}%`; e.style.top = `${y(s)}%`; return e; }));
    w('walk-line').classList.toggle('dense', n > 40); w('cols').classList.toggle('dense', n > 7); w('cols').classList.toggle('packed', n > 14);
    const inside = inOrder(d.steps); d.roomy = v => 66 * v / most > 6;
    const seg = (s, k) => { const e = block(s, k, d.roomy(s[k]), inside(s, k)); e.style.height = `${66 * s[k] / most}%`; return e; };
    w('cols').replaceChildren(...d.steps.map((s, i) => { const b = make('button', '', make('span', 'col', seg(s, 'output'), seg(s, 'newInput'), seg(s, 'reread'), seg(s, 'startup')), make('small', '', (i + 1) % wide ? '' : String(i + 1)), make('em', '', short(s.total))); b.type = 'button'; b.setAttribute('aria-label', `Step ${i + 1}: ${s.title}, ${num(s.total)} tokens`); b.addEventListener('click', () => { hold(); showStep(i); }); return b; }));
    w('colsSum').textContent = n > 1 ? `The ${n} bars add up to ${num(sum)} tokens${d.working ? ' so far' : ''}, which is where the line ends.` : '';
    w('walkListHead').textContent = `All ${stepsOf(d.steps.filter(s => !s.helper).length, d.steps.filter(s => s.helper).length)}`;
    w('walkList').replaceChildren(...d.steps.map((s, i) => { const b = make('button', '', make('span', '', String(i + 1)), make('span', 'time', inZone(s.at, { hour: 'numeric', minute: '2-digit', second: '2-digit' })), make('div', '', s.title + (s.bad ? ' (ended with an error)' : '')), make('b', '', '+' + num(s.total))); b.type = 'button'; b.addEventListener('click', () => { hold(); showStep(i); w('stepHead').scrollIntoView({ block: 'center' }); }); return b; }));
    const fresh1 = d.steps.reduce((n, s) => n + s.newInput + s.output, 0), first = d.steps.find(s => !s.helper);
    w('walkEnd').textContent = `${num(sum)} tokens${d.working ? ' so far' : ''}, and ${num(fresh1)} of them were new`;
    w('walkEndNote').textContent = `That’s what Claude wrote, and what it hadn’t seen before. The other ${num(sum - fresh1)} are the startup content and the conversation, which go along with every step.${first && first.reread > first.startup ? ` That conversation was already ${num(first.reread)} tokens long when this run began.` : ''}`;
    w('walkFile').textContent = `The log is the file ${d.file} in the projects folder inside .claude, in your user folder. Times, commands, results, Claude’s words and the token counts under them are copied from it. Long text is shortened, and passwords and keys are hidden where we recognize them. The split into startup, sent again and new is worked out from the size of each step.`;
    showStep(stepNo);
  }

  function showStep(i) {
    const d = walked, s = d.steps[i], n = d.steps.length, last = i === n - 1; stepNo = i;
    w('walk-line').querySelector('.sofar').setAttribute('points', w('walk-line').querySelector('.all').getAttribute('points').split(' ').slice(0, i + 1).join(' '));
    [...w('walk-line').querySelectorAll('i')].forEach((e, j) => { e.className = j < i ? 'done' : j === i ? 'now' : 'later'; });
    [...w('cols').children].forEach((b, j) => { b.className = (j < i ? 'done' : j === i ? 'now' : 'later') + (d.steps[j].bad ? ' bad' : ''); });
    for (const box of [w('cols'), w('walkList')]) [...box.children].forEach((b, j) => b.setAttribute('aria-current', j === i ? 'step' : 'false'));
    w('walkWhere').textContent = `Total after step ${num(i + 1)} of ${num(n)}${d.working ? ' so far' : ''}`; w('walkTotal').textContent = num(s.before + s.total); w('walkSum').textContent = i ? `${num(s.before)} before + ${num(s.total)} this step` : 'The first step';
    w('stepHead').textContent = `Step ${i + 1}: ${s.title}`; w('stepTime').textContent = `Finished at ${inZone(s.at, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}${last && d.working ? '. Claude is working on the next step, which shows up when it finishes.' : ''}`;
    w('stepDid').textContent = s.did; w('stepWhy').textContent = !i && (!d.asked || OURS.test(d.asked)) ? 'It’s the first step of this run.' : s.why; w('stepGuess').hidden = !s.guess; w('stepCame').textContent = s.back; w('stepSaidBox').hidden = !s.said; w('stepSaid').textContent = s.said;
    // Each percentage is of the whole run, not of this step.
    const all = d.steps[n - 1].before + d.steps[n - 1].total, percent = v => !v ? '0%' : v < all / 1000 ? '<0.1%' : `${(100 * v / all).toFixed(1)}%`, share = v => make('span', 'share', percent(v));
    const row = (cls, name, v, note) => make('div', 'part', make('i', d.roomy(v) && piecesOf(s, cls).length ? `${cls} split` : cls), make('span', '', name), make('span', 'n', num(v)), share(v), make('small', '', note), ...pieces(s, cls, percent));
    w('stepOf').textContent = `The percentages are of the run’s whole total${d.working ? ' so far' : ''}, ${num(all)} tokens. ${PIECES_NOTE}`;
    w('stepParts').replaceChildren(row('startup', 'Startup', s.startup, 'Instructions, skills and tools, sent at every step'), row('reread', 'Sent again', s.reread, 'The conversation up to here'), row('newInput', 'New to Claude', s.newInput, i ? 'Mostly what came back from the step before' : 'Your message and anything sent with it'), row('output', 'Written by Claude', s.output, 'Its thinking, words and commands'), make('div', 'part step-sum', make('span', ''), make('span', '', 'This step'), make('span', 'n', '+' + num(s.total)), share(s.total)));
    w('stepLines').textContent = s.helper ? `From the helper’s own log, ${s.file}` : `From the log, ${s.lines.length > 1 ? `lines ${num(s.lines[0])} to ${num(s.lines[s.lines.length - 1])}` : `line ${num(s.lines[0] || 0)}`}`;
    w('stepLog').replaceChildren(...(s.log.length ? s.log.flatMap(x => [make('small', '', x.head + (x.line ? `, line ${num(x.line)}` : '') + (x.bad ? ', marked as an error' : '')), make('pre', '', x.text)]) : [make('p', 'soft', s.helper ? 'Only the helper’s totals are shown here.' : 'No tool was used in this step.')]));
    w('stepRaw').replaceChildren(...['Input', 'Cache read', 'Cache write', 'Output'].map((k, j) => make('span', '', k, make('b', '', num(s.raw[j])))), make('span', '', 'Added up', make('b', '', num(s.total))));
    w('walkBack').disabled = !i; w('walkNext').textContent = last ? 'Start again' : 'Next step';
  }
  // It plays by itself from the moment the page is opened, and starts over after the last step. Each step
  // stays for as long as its words take to read. Going to a step by hand pauses it there.
  const secondsFor = s => Math.min(30, Math.max(8, 4 + [s.title, s.did, s.why, s.back, s.said].join(' ').split(/\s+/).length / 3.8));
  function tick() {
    clearTimeout(timer); const n = walked ? walked.steps.length : 0, on = playing && n > 1, bar = w('walkTime').firstChild;
    w('walkPlay').textContent = on ? 'Pause' : 'Play'; w('walkPlay').disabled = n < 2; w('stepWords').setAttribute('aria-live', on ? 'off' : 'polite');
    bar.style.transition = 'none'; bar.style.width = '0'; if (!on || document.hidden) return;
    const secs = secondsFor(walked.steps[stepNo]); bar.getBoundingClientRect(); bar.style.transition = `width ${secs}s linear`; bar.style.width = '100%';
    // A step that isn't on the screen waits, so nothing moves under someone who reads further down.
    timer = setTimeout(() => { if (w('stepWords').getBoundingClientRect().bottom > 0) showStep((stepNo + 1) % walked.steps.length); tick(); }, secs * 1000);
  }
  w('walkNext').addEventListener('click', () => { hold(); showStep((stepNo + 1) % walked.steps.length); });
  w('walkBack').addEventListener('click', () => { hold(); showStep(Math.max(0, stepNo - 1)); });
  w('walkPlay').addEventListener('click', () => { me.touched = true; if (playing) me.stop(); else me.play(); });
  return me;
}
document.addEventListener('visibilitychange', () => { for (const p of players) p.tick(); });
