'use strict';
const fs = require('fs'), path = require('path'), { writeFile } = require('./history');
// The version of this copy. It's here because the copy that the shortcut starts
// has no plugin file beside it. A test keeps it the same as in package.json.
const VERSION = '0.9.52';
const parts = v => /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null;
// Whether a is a later version than b. One that isn't known, from before 0.9.51, is never later.
function later(a, b = VERSION) { const x = parts(a), y = parts(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; }
// The version of a copy somewhere else, such as the one the shortcut starts.
function versionIn(dir) { try { return /VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(dir, 'version.js'), 'utf8'))[1]; } catch { return undefined; } }
// The newest copy of the plugin that a session started with, so a page that's
// still running from before an update can say so. One that's gone doesn't count.
const noteFile = home => path.join(home, 'installed.json');
function installed(home) { try { if (fs.statSync(noteFile(home)).size > 5000) return null; const n = JSON.parse(fs.readFileSync(noteFile(home), 'utf8')); return parts(n.version) && versionIn(n.dir) === n.version ? n : null; } catch { return null; } }
function noteInstalled(home, dir = __dirname) {
  // The copies kept beside the history aren't what's installed.
  const real = p => { try { return fs.realpathSync(p); } catch { return p; } }, r = path.relative(real(home), real(dir)); if (!r.startsWith('..') && !path.isAbsolute(r)) return;
  const was = installed(home), version = versionIn(dir); if (!version || was && (was.dir === dir || !later(version, was.version))) return;
  writeFile(noteFile(home), JSON.stringify({ version, dir }));
}
const newer = home => { const n = installed(home); return n && later(n.version) ? n.version : null; };
module.exports = { VERSION, later, versionIn, noteInstalled, newer };
