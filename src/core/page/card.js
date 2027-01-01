'use strict';
// The verdict card: a picture of the numbers for the picked days, to share. It's
// drawn here in the browser and goes nowhere by itself. It holds numbers only,
// and the project's name if the person ticks that.
const VERDICTS = [[50, 'Guilty of bloat', 'Most of what Claude read was the same startup content, again and again.'], [25, 'Guilty on a lesser charge', 'A good part of what Claude read was the same startup content, again and again.'], [0, 'Not guilty', 'Most of the tokens went to the work itself.']];
function cardOf(d) {
  const all = d && d.split && d.split.total; if (!all) return null;
  const share = 100 * d.split.startup / all, [, verdict, reason] = VERDICTS.find(v => share >= v[0]), n = x => Math.round(x).toLocaleString('en-US'), some = (x, one) => `${n(x)} ${one}${x === 1 ? '' : 's'}`;
  const short = x => x >= 999.95e6 ? `${(x / 1e9).toFixed(1)} billion` : x >= 1e6 ? `${(x / 1e6).toFixed(1)} million` : n(x), charges = [];
  charges.push(['Startup content, sent again at every step', `${short(d.split.startup)} tokens`]); charges.push(['Re-reading the conversation', `${short(d.split.reread)} tokens`]);
  if (d.repeats && d.repeats.count) charges.push(['Files read again for nothing', some(d.repeats.count, 'time')]);
  if (d.small && d.small.count) charges.push(['Small jobs given to a big model', some(d.small.count, 'time')]);
  const saved = (d.trims || []).reduce((a, t) => a + Math.max(0, t.savedAtEveryStep || 0), 0);
  return { share: share > 0 && share < 1 ? 'under 1' : String(Math.floor(share)), verdict, reason, charges, total: short(all), sentence: saved ? `Time served: trims have saved about ${short(saved)} tokens since they were made.` : share >= 25 ? 'Sentence: trim what never gets used.' : 'Free to go.' };
}

function drawCard(canvas, v, { days, project, logo }) {
  const c = canvas.getContext('2d'), W = 1200, H = 675, font = (size, weight = 600) => { c.font = `${weight} ${size}px Manrope, system-ui, sans-serif`; }; canvas.width = W; canvas.height = H;
  const put = (t, x, y, color, max, align = 'left') => { c.textAlign = align; c.fillStyle = color; c.fillText(t, x, y, max); };
  const NAVY = '#17324d', PAPER = '#fbf6e9', INK = '#1b2733', SOFT = '#5d6670', GOLD = '#ffd84a', LINE = '#d8cfb8';
  c.fillStyle = NAVY; c.fillRect(0, 0, W, H); c.fillStyle = PAPER; c.fillRect(28, 28, W - 56, H - 56);
  if (logo) c.drawImage(logo, 64, 56, 64, 64);
  font(26, 700); put('Tokens On Trial', 146, 86, INK); font(20, 500); put(`The case against ${project || 'my tokens'}`, 146, 114, SOFT, 560); put(days, W - 64, 98, SOFT, 400, 'right');
  c.fillStyle = LINE; c.fillRect(64, 142, W - 128, 2);
  font(22, 600); put('The verdict', 64, 194, SOFT); font(58, 800); put(v.verdict, 64, 256, INK, 690); font(22, 500);
  const words = v.reason.split(' '); let line = '', y = 298; for (const w of words) { if (c.measureText(line + w).width > 660) { put(line, 64, y, SOFT); line = ''; y += 32; } line += w + ' '; } put(line, 64, y, SOFT);
  c.fillStyle = GOLD; c.beginPath(); c.arc(W - 212, 268, 104, 0, 7); c.fill(); c.strokeStyle = INK; c.lineWidth = 4; c.stroke();
  font(v.share.length > 3 ? 38 : 72, 800); put(`${v.share}%`, W - 212, 280, INK, 190, 'center'); font(19, 600); put('was startup', W - 212, 314, INK, 170, 'center');
  font(22, 600); put(`The evidence, from ${v.total} tokens`, 64, 412, SOFT); c.fillStyle = LINE; c.fillRect(64, 426, W - 128, 2);
  v.charges.forEach(([name, n], i) => { const at = 458 + i * 36; font(23, 500); put(name, 64, at, INK, 720); font(23, 700); put(n, W - 64, at, INK, 330, 'right'); });
  font(24, 700); put(v.sentence, 64, 617, INK, W - 128);
}
if (typeof module === 'object') module.exports = { cardOf };
else {
  const logo = new Image(); logo.src = 'tot-logo.svg';
  const paint = async () => {
    if (!time || time.mark !== fresh.time) throw new Error('The numbers are still loading. Try again in a moment.');
    const v = cardOf(time); if (!v) throw new Error('There’s nothing to judge in these days yet.');
    const days = time.from === time.to ? dayName(time.to) : `${dayName(time.from)} to ${dayName(time.to)}`, name = time.project.length > 40 ? time.project.slice(0, 39) + '…' : time.project, project = $('cardName').checked ? name : '';
    await Promise.all([500, 600, 700, 800].map(w => document.fonts.load(`${w} 24px Manrope`)).concat(logo.decode().catch(() => {})));
    const canvas = document.createElement('canvas'); drawCard(canvas, v, { days, project, logo: logo.naturalWidth ? logo : null });
    const url = canvas.toDataURL('image/png'); $('cardPicture').src = url; $('cardSave').href = url;
    $('cardPicture').alt = `${v.verdict}. ${v.share}% of ${v.total} tokens was startup content, ${days}. ${v.charges.map(x => x.join(': ')).join('. ')}. ${v.sentence}`;
  };
  $('cardOpen').addEventListener('click', () => press($('cardOpen'), async () => { $('cardName').checked = false; await paint(); $('cardDialog').showModal(); }));
  $('cardName').addEventListener('change', () => paint().catch(e => toast(e.message))); $('cardClose').addEventListener('click', () => $('cardDialog').close());
}
