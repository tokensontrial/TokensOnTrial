'use strict';
const fs = require('fs'), path = require('path'), { remove: wipe } = require('./remove');
// One program at a time does something, and another one waits. A lock that was
// left behind is ignored, which is when it's older than most or its program has ended.
// patience: how long to wait for the other one, in milliseconds.
function lock(home, name = 'page.lock', patience = 0, most = 25e3) {
  const f = path.join(home, name), take = () => { try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return true; } catch { return false; } };
  const alive = () => { try { const n = Number(fs.readFileSync(f, 'utf8')); if (n === process.pid) return true; if (n > 0) process.kill(n, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  fs.mkdirSync(home, { recursive: true }); if (take()) return () => wipe(f, { force: true });
  let old = false; try { old = Date.now() - fs.statSync(f).mtimeMs > most || !alive(); } catch { /* just released */ }
  if (old) { wipe(f, { force: true }); if (take()) return () => wipe(f, { force: true }); }
  if (patience > 0) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); return lock(home, name, patience - 50, most); }
  return null;
}
// The copies that the shortcut and the scheduler start. Making an icon can take half a minute.
const lockCopies = home => lock(home, 'copies.lock', 3000, 9e4);
module.exports = { lock, lockCopies };
