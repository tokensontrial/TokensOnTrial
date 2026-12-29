'use strict';
// Finds the programs this plugin starts. Windows looks in the current folder
// first when it's given only a name, so a downloaded project could hold its own
// git.exe and have it run. Here only the folders in PATH are searched, and the
// program is started by its full address.
const fs = require('fs'), path = require('path');
const ENDS = { claude: ['.exe', '.cmd', '.bat'] };
const get = (env, name) => { const k = Object.keys(env).find(x => x.toLowerCase() === name); return k ? env[k] : ''; };
const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };

function program(name, { platform = process.platform, env = process.env, has = isFile } = {}) {
  if (platform !== 'win32') return name;
  for (const raw of get(env, 'path').split(';')) {
    const dir = raw.trim().replace(/^"|"$/g, '');
    // A folder without a drive depends on where the plugin was started.
    if (!/^([a-z]:[\\/]|\\\\)/i.test(dir)) continue;
    for (const end of ENDS[name] || ['.exe']) { const f = path.win32.join(dir, name + end); if (has(f)) return f; }
  }
  throw Object.assign(new Error(`${name} isn’t installed on this computer.`), { code: 'ENOENT' });
}
// Programs that are part of Windows are always in its own folder.
const system = (name, { platform = process.platform, env = process.env } = {}) => platform === 'win32' ? path.win32.join(get(env, 'systemroot') || 'C:\\Windows', 'System32', name + '.exe') : name;
// Tells the programs we start to skip the current folder too.
const safeEnv = (env = process.env, platform = process.platform) => platform === 'win32' ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : { ...env };

module.exports = { program, system, safeEnv };
