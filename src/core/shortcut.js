'use strict';
// A shortcut that opens the stats page without Claude Code: an icon on the
// Windows desktop, a small app on a Mac, an entry in the apps menu on Linux.
// Nothing runs until it's opened. It starts a copy of the script kept beside the
// history, because the plugin's own folder moves when the plugin is updated.
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process'), { pathToFileURL } = require('url');
const { remove: wipe } = require('./remove');
const { writeFile, ownFolder, copyFolder } = require('./history'), { system } = require('./program'), page = require('./page'), { later, versionIn } = require('./version'), { lockCopies } = require('./lock');
const NAME = 'Tokens On Trial', ABOUT = 'Opens the Tokens On Trial stats page';
const WHERE = { win32: 'on your desktop', darwin: 'in the Applications folder inside your home folder', linux: 'in your apps menu' };
const FIND = { win32: 'Double-click it.', darwin: 'Press Command and Space, type “Tokens On Trial” and press Return. You can also drag it to the Dock.', linux: 'Search for “Tokens On Trial”.' };
const xml = s => String(s).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`), sh = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
const folder = home => path.join(home, 'shortcut'), opener = home => path.join(folder(home), 'open.js');
const inside = (f, dir) => { const r = path.relative(dir, f); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };
const here = home => inside(__dirname, folder(home));

// Paths go to PowerShell as variables, so nothing in them is ever read as a command.
const PS = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$file = $env:TOT_FILE
if (-not $file) { $file = Join-Path ([Environment]::GetFolderPath('Desktop')) ($env:TOT_NAME + '.lnk') }
if ((Test-Path -LiteralPath $file) -and -not $env:TOT_FILE) { [Console]::Out.Write('there|' + $file); exit 0 }
$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($file)
$s.TargetPath = $env:TOT_NODE
$s.Arguments = $env:TOT_ARGS
$s.WorkingDirectory = $env:TOT_DIR
$s.IconLocation = $env:TOT_ICON + ',0'
$s.Description = $env:TOT_ABOUT
$s.WindowStyle = 7
$s.Save()
$r = $shell.CreateShortcut($file)
if ($r.Arguments -ne $env:TOT_ARGS -or -not (Test-Path -LiteralPath $r.TargetPath)) { Remove-Item -LiteralPath $file; throw 'Windows could not store the path of the script.' }
[Console]::Out.Write('made|' + $file)`;
const run = (cmd, args, env) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 30e3, env: { ...process.env, ...env } });

// One of ours holds the address of the script it starts. Anything else with the
// same name belongs to the person, so it's never replaced or deleted.
function ours(file, home) {
  try {
    const b = fs.readFileSync(fs.statSync(file).isDirectory() ? path.join(file, 'Contents', 'Resources', 'opens.txt') : file), f = opener(home);
    return [f, quote(f)].some(t => b.includes(Buffer.from(t, 'utf8')) || b.includes(Buffer.from(t, 'utf16le')));
  } catch { return false; }
}

// Quoted for the Exec line of a Linux menu entry: once for the line, once for the file.
function quote(s) { return '"' + String(s).replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%') + '"'; }

function place(home, { platform = process.platform, node = process.execPath, user = os.homedir(), data = process.env.XDG_DATA_HOME, icon, file, exec = run }) {
  const script = opener(home), clash = f => new Error(`There’s already something else named “${NAME}” there (${f}), so nothing was added. Rename or move it, then try again.`);
  if (platform === 'win32') {
    const r = exec(system('WindowsPowerShell\\v1.0\\powershell', { platform }), ['-NoProfile', '-NonInteractive', '-Command', PS], { TOT_FILE: file || '', TOT_NAME: NAME, TOT_NODE: node, TOT_ARGS: `"${script}"`, TOT_DIR: home, TOT_ICON: icon + '.ico', TOT_ABOUT: ABOUT });
    const m = /^(there|made)\|(.+)$/s.exec(String(r.stdout || '').trim());
    if (r.error || r.status || !m) throw new Error('Windows didn’t make the shortcut: ' + ((r.error && r.error.message) || String(r.stderr || '').trim().split('\n')[0] || 'no reason given'));
    if (m[1] === 'made') return m[2];
    if (!ours(m[2], home)) throw clash(m[2]);
    return place(home, { platform, node, icon, exec, file: m[2] });
  }
  const at = file || (platform === 'darwin' ? path.join(user, 'Applications', NAME + '.app') : path.join(data && path.isAbsolute(data) ? data : path.join(user, '.local', 'share'), 'applications', 'tokens-on-trial.desktop'));
  if (fs.existsSync(at) && !ours(at, home)) throw clash(at);
  if (platform === 'darwin') {
    // Built by the Mac's own script compiler, so it runs on every Mac processor without extra downloads.
    const go = (cmd, ...a) => { const r = exec(cmd, a); if (r.error || r.status) throw new Error('This Mac didn’t make the app: ' + ((r.error && r.error.message) || String(r.stderr || '').trim().split('\n')[0] || 'no reason given')); };
    const text = `do shell script "${`${sh(node)} ${sh(script)}`.replace(/[\\"]/g, '\\$&')}"`, inApp = path.join(at, 'Contents', 'Resources');
    fs.mkdirSync(path.dirname(at), { recursive: true }); go('/usr/bin/osacompile', '-o', at, '-e', text);
    wipe(path.join(inApp, 'Assets.car'), { force: true }); fs.copyFileSync(icon + '.icns', path.join(inApp, 'applet.icns')); fs.writeFileSync(path.join(inApp, 'opens.txt'), script);
    go('/usr/bin/codesign', '--force', '--sign', '-', at);
  } else writeFile(at, `[Desktop Entry]\nType=Application\nVersion=1.0\nName=${NAME}\nComment=${ABOUT}\nExec=${quote(node)} ${quote(script)}\nIcon=${icon.replace(/\\/g, '\\\\')}.svg\nTerminal=false\nStartupNotify=false\nCategories=Development;\n`);
  return at;
}

// The copy that the shortcut starts now.
const started = home => { try { return /"\.\/(core-[0-9a-f]+)\/shortcut"/.exec(fs.readFileSync(opener(home), 'utf8'))[1]; } catch { return undefined; } };

// Each version gets a folder of its own, so a page that's open keeps its files
// and a copy that was cut short is never used. The one before is kept for that page.
function copy(home, { dir, platform = process.platform }) {
  const to = folder(home), core = here(home) ? path.basename(__dirname) : 'core-' + page.codeNow(), at = path.join(to, core); ownFolder(home); fs.mkdirSync(to, { recursive: true });
  const before = started(home);
  // One with files missing or changed is filled up again.
  if (at !== __dirname && fs.existsSync(at) && page.codeNow(at) !== page.codeNow()) { wipe(at, { recursive: true, force: true }); }
  if (!fs.existsSync(at)) { const tmp = `${at}.${process.pid}.tmp`; copyFolder(__dirname, tmp); try { fs.renameSync(tmp, at); } catch (e) { wipe(tmp, { recursive: true, force: true }); if (!fs.existsSync(at)) throw e; } }
  // An app opened from the desktop on a Mac or Linux doesn't get the person's own PATH, which Git and Claude Code are found with.
  const keep = platform === 'win32' ? '' : process.env.PATH || '';
  writeFile(opener(home), `'use strict';\n// Opens the stats page. Made by the Tokens On Trial plugin, and replaced when it's updated.\n${keep ? `process.env.PATH = [process.env.PATH, ${JSON.stringify(keep)}].filter(Boolean).join(':');\n` : ''}require("./${core}/shortcut").open(${JSON.stringify({ home, dir })});\n`);
  if (before !== core) for (const n of fs.readdirSync(to)) if (/^core-[0-9a-f]+$/.test(n) && n !== core && n !== before) wipe(path.join(to, n), { recursive: true, force: true });
  return path.join(at, 'look', 'tot-icon');
}

const kept = (daily, all = daily.settings()) => { const s = all.shortcut; return s && typeof s.file === 'string' ? s : null; };
function status(daily, { platform = process.platform } = {}) {
  const s = kept(daily), p = WHERE[platform] ? platform : 'linux';
  return { on: !!s && fs.existsSync(s.file), where: WHERE[p], find: FIND[p] };
}

async function add(x) { const free = lockCopies(x.home); try { return await make(x); } finally { if (free) free(); } }
async function make({ home, core, daily, exec, machine = {} }) {
  const dir = process.env.CLAUDE_CONFIG_DIR || (kept(daily) || {}).dir ? core.dir : undefined, o = { ...machine, exec }, was = kept(daily), node = o.node || process.execPath;
  const icon = copy(home, { dir, ...o });
  let file; try { file = place(home, { ...o, icon, file: was && fs.existsSync(was.file) && ours(was.file, home) ? was.file : undefined }); } catch (e) { if (!was && !here(home)) wipe(folder(home), { recursive: true, force: true }); throw e; }
  daily.set({ shortcut: { file, node, dir, icon } });
  return { ...status(daily, o), file };
}

// Runs at each session start. After an update it renews the copy, and the icon
// too if it has to point somewhere new. It never brings back a deleted icon.
// Two copies of the plugin can be on one computer, such as Claude Code's and the
// Claude app's. The older one then leaves the newer one's icon alone.
function refresh({ home, daily, exec, machine = {} }) {
  if (inside(__dirname, home) || !kept(daily)) return;
  // Sessions can start at the same moment, each with a copy of its own. They take turns.
  const free = lockCopies(home); if (!free) return;
  try { renew({ home, daily, exec, machine }); } finally { free(); }
}
function renew({ home, daily, exec, machine }) {
  const s = kept(daily), o = { ...machine, exec }, node = o.node || process.execPath;
  const now = started(home); if (!s || now && later(versionIn(path.join(folder(home), now))) && fs.existsSync(s.node) && fs.existsSync(s.icon + '.svg')) return;
  const icon = copy(home, { dir: s.dir, ...o });
  if (s.node === node && s.icon === icon) return;
  if (fs.existsSync(s.file) && ours(s.file, home)) place(home, { ...o, icon, file: s.file });
  daily.set({ shortcut: { ...s, node, icon } });
}

async function remove(x) { const free = lockCopies(x.home); try { return await unmake(x); } finally { if (free) free(); } }
async function unmake({ home, daily, machine }) {
  const s = kept(daily);
  if (s && ours(s.file, home)) wipe(s.file, { recursive: true, force: true });
  daily.set({ shortcut: undefined });
  // A page that was opened with the shortcut still needs the copy, so that waits.
  if (!here(home)) await tidy({ home, daily });
  return status(daily, machine);
}
async function tidy({ home, daily }) { const s = daily.known(); if (s && !kept(daily, s) && fs.existsSync(folder(home)) && !inside(__dirname, folder(home)) && !await page.running(home)) wipe(folder(home), { recursive: true, force: true }); }

// What the shortcut starts. There's no window to print to, so a problem gets a page of its own.
async function open({ home, dir }, { start = page.start, show = page.openLink } = {}) {
  const f = path.join(folder(home), 'problem.html');
  try { await start({ home, dir, open: true }); wipe(f, { force: true }); } catch (e) {
    writeFile(f, `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${NAME}</title><body style="font:18px/1.5 system-ui;max-width:34em;margin:15vh auto;padding:0 1em"><h1>The stats page didn’t open</h1><p>${xml(e.message)}</p><p>You can also type <code>/tokens-on-trial:stats-page</code> in Claude Code.</p></body></html>`);
    show(pathToFileURL(f).href);
  }
}

// The version the icon opens.
const opens = home => { const c = started(home); return c && versionIn(path.join(folder(home), c)); };

module.exports = { opens, add, remove, refresh, tidy, status, open, place, ours, quote };
