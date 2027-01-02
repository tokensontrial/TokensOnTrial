'use strict';
const fs = require('fs'), path = require('path'), { remove: wipe } = require('./remove');
// One program at a time does something, and another one waits. A lock that was
// left behind is ignored, which is when it's older than most or its program has ended.
// One that's gone or empty was just released or is just being made, so it isn't left behind.
// patience: how long to wait for the other one, in milliseconds.
function lock(home, name = 'page.lock', patience = 0, most = 25e3) {
  const f = path.join(home, name), take = () => { try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return true; } catch { return false; } };
  const alive = () => { try { const n = Number(fs.readFileSync(f, 'utf8')); if (n === process.pid) return true; if (n > 0) process.kill(n, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  // Another one can have moved ours aside just now, and then it puts it back in a moment.
  const mine = () => { try { return Number(fs.readFileSync(f, 'utf8')) === process.pid; } catch { return null; } };
  const free = () => {
    const ours = mine(); if (ours === false) return; if (ours) try { wipe(f); return; } catch (e) { if (e.code !== 'ENOENT') return wipe(f, { force: true }); }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30); if (mine()) wipe(f, { force: true });
  };
  fs.mkdirSync(home, { recursive: true }); if (take()) return free;
  // It's moved away before it's deleted, and put back if it turns out to be someone's new one.
  let old = null; try { const at = fs.statSync(f).mtimeMs; if (Date.now() - at > most || !alive()) old = at; } catch { /* just released */ }
  if (old !== null) {
    const aside = `${f}.${process.pid}.old`; try { fs.renameSync(f, aside); if (fs.statSync(aside).mtimeMs !== old) fs.linkSync(aside, f); } catch { /* another one was first */ }
    wipe(aside, { force: true }); if (take()) return free;
  }
  if (patience > 0) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); return lock(home, name, patience - 50, most); }
  return null;
}
// The copies that the shortcut and the scheduler start. Making an icon can take half a minute.
const lockCopies = home => lock(home, 'copies.lock', 3000, 9e4);
module.exports = { lock, lockCopies };
