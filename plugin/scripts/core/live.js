'use strict';
// When the program behind the stats page is on. Live: it stays on until the
// person closes the page or presses Stop, or until the end of the hours they picked. Not live: the
// page reads the numbers only when asked, and the program ends by itself after a while. With
// the page open in a browser it only pauses, so that Start there still works.
const os = require('os'), path = require('path'), schedule = require('./schedule');
const WAIT = 30, MOST = 7 * 24 * 60;
const isWait = n => Number.isInteger(n) && n >= 1 && n <= MOST;
const minutes = t => { const p = schedule.parse(t); return p.h * 60 + p.m; };
const hoursOf = h => { try { const from = schedule.parse(h.from).text, to = schedule.parse(h.to).text; return from === to ? null : { from, to }; } catch { return null; } };

const raw = (daily, s = daily.settings()) => { const l = s.live; return l && typeof l === 'object' && !Array.isArray(l) ? l : {}; };
function status(daily, s) { const l = raw(daily, s); return { on: l.on !== false, wait: isWait(l.wait) ? l.wait : WAIT, hours: l.hours ? hoursOf(l.hours) : null }; }
function set(daily, v) { daily.set(s => ({ live: { ...raw(daily, s), ...v } })); return status(daily); }

// Hours such as 20:00 to 02:00 go past midnight.
function inHours(h, now = Date.now()) {
  const d = new Date(now), at = d.getHours() * 60 + d.getMinutes(), a = minutes(h.from), b = minutes(h.to);
  return a < b ? at >= a && at < b : at >= a || at < b;
}
// The next time the hours end.
function endOf(h, now = Date.now()) {
  const d = new Date(now), t = schedule.parse(h.to); d.setHours(t.h, t.m, 0, 0);
  // Set again after the change of day, as a time that the clock skips moves by an hour.
  if (d.getTime() <= now) { d.setDate(d.getDate() + 1); d.setHours(t.h, t.m, 0, 0); }
  return d.getTime();
}

// Says when a running program should end. Someone who opens the page outside the
// hours keeps it until the next end. A computer that slept past the end and woke
// up inside the next hours stays on.
function watch(daily, idle) {
  let key = '', end = 0;
  return (used, now = Date.now()) => {
    const s = status(daily);
    if (!s.on) { key = ''; return now - used > (idle || s.wait * 6e4); }
    if (!s.hours) { key = ''; return false; }
    const k = s.hours.from + s.hours.to; if (k !== key) { key = k; end = endOf(s.hours, now); }
    if (now < end) return false;
    if (!inHours(s.hours, now)) return true;
    end = endOf(s.hours, now); return false;
  };
}

// Without sure, it only says what would be created.
function setHours({ home, daily, core, exec, machine }, h, sure) {
  daily.check();
  const opts = { home, ...machine, kind: 'page', keep: !!daily.settings().collectAt }, had = status(daily).hours;
  if (!h) { if (raw(daily).hours) { schedule.turnOff(opts, exec); set(daily, { hours: undefined, dir: undefined, path: undefined }); } return status(daily); }
  const v = { from: schedule.parse(h.from).text, to: schedule.parse(h.to).text };
  if (v.from === v.to) throw new Error('Pick two different times.');
  if (!sure) return { creates: schedule.job(v.from, opts).where, ...v };
  // Made again each time, so saving also repairs a job that was deleted by hand.
  try { schedule.turnOn(v.from, opts, exec); } catch (e) {
    if (!had) throw e;
    try { schedule.turnOn(had.from, opts, exec); } catch { set(daily, { hours: undefined, dir: undefined, path: undefined }); throw new Error(`${e.message} The hours you had are off now too.`); }
    throw new Error(`${e.message} The hours you had are still set.`);
  }
  // The computer's scheduler doesn't pass on the person's own PATH, which Git and Claude Code are found with.
  set(daily, { hours: v, dir: path.resolve(core.dir) === path.join(os.homedir(), '.claude') ? undefined : core.dir, path: process.platform === 'win32' ? undefined : process.env.PATH });
  return status(daily);
}

// What the computer's scheduler runs. It can come late, when the computer was
// off, so it looks at the clock first.
async function byClock({ home, daily, dir }, page = require('./page'), now = Date.now()) {
  const s = status(daily), l = raw(daily);
  if (!s.on || !s.hours || !inHours(s.hours, now)) return false;
  if (await page.awake(home)) { await page.keep(home); return false; }
  if (typeof l.path === 'string' && process.platform !== 'win32') process.env.PATH = [process.env.PATH, l.path].filter(Boolean).join(':');
  await page.start({ home, dir: dir || (typeof l.dir === 'string' ? l.dir : undefined), open: false });
  return true;
}

// How it stops, in words that follow "It stops".
const span = n => n % 60 ? `${n} minute${n === 1 ? '' : 's'}` : n === 60 ? 'an hour' : `${n / 60} hours`;
const stops = s => !s.on ? `by itself, ${span(s.wait)} after it was last used` : s.hours ? `when you close the page or stop it, or at ${s.hours.to}` : 'when you close the page or stop it';

module.exports = { status, set, isWait, inHours, endOf, watch, setHours, byClock, stops };
