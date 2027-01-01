'use strict';
// Deletes a file or a folder, with the same choices as fs.rmSync. Some versions
// of Node on Windows delete nothing, and say nothing, when a name on the way has
// a letter such as é in it, as a user's folder can. So there it's done one by one.
const fs = require('fs'), path = require('path');
const BUSY = ['EBUSY', 'ENOTEMPTY', 'EPERM', 'EACCES'];

function oneByOne(p, { recursive = false, force = false, maxRetries = 0 } = {}) {
  let st; try { st = fs.lstatSync(p); } catch (e) { if (force && e.code === 'ENOENT') return; throw e; }
  const folder = st.isDirectory();
  if (folder && !recursive) throw Object.assign(new Error(`${p} is a folder.`), { code: 'ERR_FS_EISDIR' });
  if (folder) for (const n of fs.readdirSync(p)) oneByOne(path.join(p, n), { recursive, force: true, maxRetries });
  for (let i = 0; ; i++) try { if (folder) fs.rmdirSync(p); else fs.unlinkSync(p); return; } catch (e) {
    if (e.code === 'ENOENT') return;
    // Git marks its own files as read-only, which Windows refuses to delete.
    if (!i && !folder && e.code === 'EPERM') try { fs.chmodSync(p, 0o666); } catch { /* the next try says why */ }
    if (i > maxRetries || !BUSY.includes(e.code)) throw e;
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * i);
  }
}
const remove = (p, o) => process.platform === 'win32' ? oneByOne(p, o) : fs.rmSync(p, o);
module.exports = { remove, oneByOne };
