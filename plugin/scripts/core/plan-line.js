'use strict';
// Claude Code's status line. It gives this script the share of the plan's
// limits that is used up, after each reply. The numbers are saved for the stats
// page and shown in one short line. It works alone, from a copy beside the
// history, and uses no tokens.
const fs = require('fs'), path = require('path');
const SAME = 120, NAMES = { five_hour: '5 hours', seven_day: 'week' };

// Another session can still hold an older number, and use only goes up until the
// reset. Another reset time is a new window or another account, so then the newest counts.
function merge(was, now, at) {
  const out = {};
  for (const k of Object.keys(NAMES)) {
    const a = was && was[k], v = now && now[k], b = v && Number.isFinite(v.used_percentage) && Number.isFinite(v.resets_at) ? { used: Math.min(100, Math.max(0, v.used_percentage)), resets: v.resets_at, at } : null;
    const good = a && Number.isFinite(a.used) && Number.isFinite(a.resets) ? a : null;
    const pick = !good || !b ? b || good : Math.abs(good.resets - b.resets) <= SAME ? (good.used > b.used ? good : b) : b.resets * 1000 > at ? b : good;
    if (pick) out[k] = pick;
  }
  return out;
}
const read = f => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

function main(file, text, now = Date.now()) {
  let v = null; try { v = JSON.parse(text); } catch { return ''; }
  const was = read(file), limits = v && v.rate_limits; let all = was;
  if (limits) {
    all = merge(was, limits, now);
    if (JSON.stringify(all) !== JSON.stringify(was)) { const tmp = `${file}.${process.pid}.tmp`; try { fs.writeFileSync(tmp, JSON.stringify(all)); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch { /* never made */ } } }
  }
  const say = Object.entries(NAMES).filter(([k]) => all[k] && all[k].resets * 1000 > now).map(([k, n]) => `${n} ${Math.round(all[k].used)}%`);
  return say.length ? `Plan used: ${say.join(', ')}` : '';
}

module.exports = { merge, main, read };
if (require.main === module) { let t = ''; process.stdin.setEncoding('utf8').on('data', c => { t += c; }).on('end', () => { console.log(main(path.join(__dirname, 'plan.json'), t)); }); }
