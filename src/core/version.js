'use strict';
const fs = require('fs'), path = require('path');
// The version of this copy. It's here because the copy that the shortcut starts
// has no plugin file beside it. A test keeps it the same as in package.json.
const VERSION = '0.9.51';
const parts = v => /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null;
// Whether a is a later version than b. One that isn't known, from before 0.9.51, is never later.
function later(a, b = VERSION) { const x = parts(a), y = parts(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; }
// The version of a copy somewhere else, such as the one the shortcut starts.
function versionIn(dir) { try { return /VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(dir, 'version.js'), 'utf8'))[1]; } catch { return undefined; } }
module.exports = { VERSION, later, versionIn };
