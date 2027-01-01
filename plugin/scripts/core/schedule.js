'use strict';
// Runs the daily summary at a set time, or opens the program behind the stats
// page, with the computer's own scheduler and no Claude. A copy of the script is kept beside the history, because the
// plugin's own folder moves when the plugin is updated.
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const { remove: wipe } = require('./remove');
const { writeFile, copyFolder } = require('./history'), { system } = require('./program'), { later, versionIn } = require('./version'), { lockCopies } = require('./lock');
const KINDS = {
  daily: { NAME: 'TokensOnTrial daily summary', LABEL: 'com.tokensontrial.daily', UNIT: 'tokens-on-trial-daily', TASK: 'task.xml', ABOUT: 'Saves a small daily summary of Claude Code token use on this computer.', args: ['record'] },
  page: { NAME: 'TokensOnTrial stats page', LABEL: 'com.tokensontrial.page', UNIT: 'tokens-on-trial-page', TASK: 'page-task.xml', ABOUT: 'Turns on the program behind the Tokens On Trial stats page.', args: ['page', 'scheduled'] },
};
const xml = s => String(s).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
const parse = t => { const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t || ''); if (!m) throw new Error('Give the time as 24-hour hours and minutes, such as 21:00.'); return { h: +m[1], m: +m[2], text: m[1].padStart(2, '0') + ':' + m[2] }; };

// The last time it should have run, so a missed time is caught up on later.
function lastRun(text, now = Date.now()) {
  const t = parse(text), d = new Date(now); d.setHours(t.h, t.m, 0, 0);
  // Set again after the change of day, as a time that the clock skips moves by an hour.
  if (d.getTime() > now) { d.setDate(d.getDate() - 1); d.setHours(t.h, t.m, 0, 0); }
  return d.getTime();
}

// What gets created, as { file, text, encoding } plus the commands to run.
function job(time, { kind = 'daily', home, platform = process.platform, node = process.execPath, user = os.homedir(), uid = process.getuid ? process.getuid() : 0, account = [process.env.USERDOMAIN, process.env.USERNAME].filter(Boolean).join('\\') }) {
  const { NAME, LABEL, UNIT, TASK, ABOUT, args } = KINDS[kind], t = parse(time), p = platform === 'win32' ? path.win32 : path.posix, script = p.join(home, 'collector', 'tot.js');
  if (platform === 'win32') {
    const file = p.join(home, 'collector', TASK);
    const text = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${ABOUT}</Description></RegistrationInfo>
  <Triggers><CalendarTrigger><StartBoundary>2026-01-01T${t.text}:00</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(account)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><Enabled>true</Enabled><Hidden>false</Hidden><ExecutionTimeLimit>PT10M</ExecutionTimeLimit></Settings>
  <Actions Context="Author"><Exec><Command>${xml(node)}</Command><Arguments>${xml(`"${script}" ${args.join(' ')}`)}</Arguments></Exec></Actions>
</Task>
`.replace(/\n/g, '\r\n');
    return { where: `Windows Task Scheduler, as “${NAME}”`, files: [{ file, text, encoding: 'utf16le' }], on: [['schtasks', '/Create', '/TN', NAME, '/XML', file, '/F']], off: [['schtasks', '/Delete', '/TN', NAME, '/F']], look: ['schtasks', '/Query', '/TN', NAME] };
  }
  if (platform === 'darwin') {
    const file = p.join(user, 'Library', 'LaunchAgents', LABEL + '.plist');
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string>${args.map(a => `<string>${a}</string>`).join('')}</array>${kind === 'page' ? '\n  <key>RunAtLoad</key><true/>\n  <key>AbandonProcessGroup</key><true/>' : ''}
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${t.h}</integer><key>Minute</key><integer>${t.m}</integer></dict>
</dict></plist>
`;
    return { where: file, files: [{ file, text }], on: [['launchctl', 'bootout', `gui/${uid}/${LABEL}`, '?'], ['launchctl', 'bootstrap', `gui/${uid}`, file]], off: [['launchctl', 'bootout', `gui/${uid}/${LABEL}`]], look: ['launchctl', 'print', `gui/${uid}/${LABEL}`] };
  }
  const dir = p.join(user, '.config', 'systemd', 'user'), q = s => '"' + s.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%').replace(/\$/g, '$$$$') + '"';
  return { where: p.join(dir, UNIT + '.timer'), files: [
    { file: p.join(dir, UNIT + '.service'), text: `[Unit]\nDescription=${NAME}\n\n[Service]\nType=oneshot\n${kind === 'page' ? 'KillMode=process\n' : ''}ExecStart=${q(node)} ${q(script)} ${args.join(' ')}\n` },
    { file: p.join(dir, UNIT + '.timer'), text: `[Unit]\nDescription=${NAME}\n\n[Timer]\nOnCalendar=*-*-* ${t.text}:00\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n` }],
    on: [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', UNIT + '.timer']], off: [['systemctl', '--user', 'disable', '--now', UNIT + '.timer']], look: ['systemctl', '--user', 'is-enabled', UNIT + '.timer'] };
}

// Commands that end in "?" may fail, such as stopping a job that isn't there.
function go(cmds, exec) {
  for (const c of cmds) {
    const loose = c[c.length - 1] === '?', r = exec(c[0], loose ? c.slice(1, -1) : c.slice(1));
    if (!loose && (r.error || r.status)) throw new Error(((r.error && r.error.message) || r.stderr || r.stdout || c[0] + ' failed').toString().trim());
  }
}
const run = (cmd, args) => spawnSync(cmd === 'schtasks' ? system(cmd) : cmd, args, { encoding: 'utf8', windowsHide: true });

// Copies the script, and refreshes the copy when the plugin was updated. An older
// copy of the plugin on the same computer leaves a newer one alone.
function copyScript(home) {
  const from = __dirname, to = path.join(home, 'collector'); if (path.resolve(from) === path.resolve(to, 'core')) return;
  const free = lockCopies(home); try { fill(from, to); } finally { if (free) free(); }
}
function fill(from, to) {
  if (later(versionIn(path.join(to, 'core'))) && fs.existsSync(path.join(to, 'tot.js'))) return;
  copyFolder(from, path.join(to, 'core'));
  writeFile(path.join(to, 'tot.js'), "'use strict';\nrequire('./core/cli').main(process.argv.slice(2)).catch(() => { process.exitCode = 1; });\n");
}

function turnOn(time, opts, exec = run) {
  const j = job(time, opts);
  copyScript(opts.home);
  for (const f of j.files) { fs.mkdirSync(path.dirname(f.file), { recursive: true }); fs.writeFileSync(f.file, f.encoding ? Buffer.from('\uFEFF' + f.text, f.encoding) : f.text); }
  try { go(j.on, exec); } catch (e) { clear(j, opts); throw new Error('This computer’s scheduler didn’t accept the job, so nothing was set up: ' + e.message); }
  return j;
}
// The other job uses the same copy of the script, and so does a page it started.
const clear = (j, { home, keep }) => { for (const f of j.files) wipe(f.file, { force: true }); if (!keep) tidy(home); };
function tidy(home) { const to = path.join(home, 'collector'), r = path.relative(to, __dirname); if (r.startsWith('..') || path.isAbsolute(r)) wipe(to, { recursive: true, force: true }); }

function turnOff(opts, exec = run) {
  const j = job('00:00', opts), there = exec(j.look[0], j.look.slice(1));
  if (!there.error && !there.status) go(j.off, exec);
  clear(j, opts);
}

module.exports = { job, lastRun, parse, turnOn, turnOff, copyScript, tidy };
