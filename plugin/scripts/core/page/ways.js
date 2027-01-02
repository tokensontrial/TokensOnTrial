'use strict';
// How the counts of online chats get here: what is connected, and the other ways to choose from.
const WAYS = {
  github: { name: 'GitHub', kind: 'online', field: [['repo', 'Address of the repository', 'https://github.com/you/name']], about: 'A private repository of yours. Nothing secret goes into the cloud environment.', steps: ['Make a new, empty, private repository at https://github.com/new, just for this.', 'Paste its address here.'], after: 'Add the repository to your project in the Claude app, under Project settings.' },
  onedrive: { name: 'OneDrive', kind: 'online', field: [['client', 'Application (client) ID', '']], about: 'A folder of its own in your OneDrive, under Apps. Nothing else there can be read.', steps: ['At https://entra.microsoft.com open App registrations and press New registration. Microsoft may ask you to set up a free account for it first.', 'Name it Tokens On Trial counts. Allow accounts in any organization and personal Microsoft accounts.', 'As the redirect address pick “Public client/native” and type http://localhost', 'Copy the Application (client) ID and paste it here.'], hosts: ['login.microsoftonline.com', 'graph.microsoft.com'], limit: 'Microsoft ends a sign-in after 90 days, so you copy new settings about four times a year.' },
  googledrive: { name: 'Google Drive', kind: 'online', field: [['client', 'Client ID', ''], ['secret', 'Client secret', '', true]], about: 'A folder of its own in your Google Drive. Only files that this app made can be read.', steps: ['At https://console.cloud.google.com make a project and turn on the Google Drive API for it.', 'Under Google Auth Platform fill in the branding, and pick External as the audience. Then press Publish app. While it stays in testing, Google ends the sign-in after 7 days.', 'Under Clients make one of the type Desktop app. Paste its ID and secret here.'], hosts: ['oauth2.googleapis.com', 'www.googleapis.com'] },
  dropbox: { name: 'Dropbox', kind: 'online', field: [['client', 'App key', '']], about: 'A folder of its own in your Dropbox, under Apps. Nothing else there can be read.', steps: ['At https://www.dropbox.com/developers/apps press Create app. Pick Scoped access, then App folder.', 'Under Permissions tick files.metadata.read, files.content.read and files.content.write, and press Submit.', 'Copy the App key from the Settings tab and paste it here.'], hosts: ['api.dropboxapi.com', 'content.dropboxapi.com'] },
  cloudflare: { name: 'Cloudflare Tunnel', kind: 'direct', field: [['address', 'Address of the tunnel', 'https://counts.example.com']], about: 'Straight to this computer, with no online storage. You need a domain that Cloudflare manages.', steps: ['In the Cloudflare dashboard, under Networking, Tunnels, make a tunnel, and install its connector on this computer as it shows you.', 'Add a published application to it, with a name on your domain. As the service type http://127.0.0.1:47823', 'Paste the address here, with https:// in front.'] },
  tailscale: { name: 'Tailscale', kind: 'direct', field: [['address', 'Address of this computer', 'https://my-pc.example.ts.net']], about: 'Straight to this computer, with no online storage. It uses Tailscale Funnel, and you don’t need a domain.', steps: ['Install Tailscale from https://tailscale.com/download on this computer and sign in.', 'In a terminal, type: tailscale funnel --bg 47823  The first time, it asks you to allow Funnel in your browser.', 'Paste the address that it shows here.'] },
};
const hostOf = s => s.address ? new URL(s.address).hostname : '', textWith = t => t.split(/(https:\/\/[\w./-]+[\w/])/).map((x, i) => { if (i % 2 === 0) return x; const a = make('a', '', x.replace('https://', '')); a.href = x; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; });
const listOf = l => { const o = make('ol', 'steps', ...l.map(x => make('li', '', ...[x].flat()))); return o; };
const typed = {}; let wayShown = '', wayDrawn = ''; const toDo = new Set();
$('way').replaceChildren(...[['online', 'Online storage'], ['direct', 'Straight to this computer']].map(([k, label]) => { const g = make('optgroup', ''); g.label = label; for (const [id, w] of Object.entries(WAYS)) if (w.kind === k) { const o = make('option', '', w.name); o.value = id; g.append(o); } return g; }));

// What is left to do in the Claude app, which only the person can do there.
function afterSteps(s) {
  const w = WAYS[s.place], hosts = w.hosts || (s.address ? [hostOf(s)] : null);
  return listOf([...(w.after ? [w.after] : []), `Press Copy settings. Paste ${w.kind === 'online' && s.place === 'github' ? 'the four lines' : 'the lines'} as environment variables into the cloud environment of your project in the Claude app.${s.place === 'github' ? '' : ` One of them holds ${w.kind === 'direct' ? 'the key to leave counts here' : 'your sign-in, which can read and delete the files in this app’s own folder'}. Every chat in that environment can see it, so don’t use one that you share with other people.`}`,
    ...(hosts ? [['In the same place, under network access, allow: ', make('code', '', hosts.join(', ')), '. Leave it if everything is allowed already.']] : []), 'Have this plugin turned on for your account in the Claude app. Chats that start after that send their counts.']);
}
function drawConnected(m) {
  return m.all.map(s => {
    const w = WAYS[s.place], late = s.until && s.until - Date.now() < 7 * 864e5, more = make('details', '', make('summary', '', 'What to do in the Claude app'), make('div', 'inner', afterSteps(s))); more.open = toDo.has(s.place); more.addEventListener('toggle', () => { if (more.isConnected) toDo[more.open ? 'add' : 'delete'](s.place); });
    return make('div', 'way-on', make('div', 'pick', make('span', '', make('b', '', w.name), make('small', '', s.error ? `The last try didn’t go through: ${s.error}` : s.fetched ? `${w.kind === 'direct' ? 'Last reached' : 'Last checked'} ${when(s.fetched)}.` : 'Not checked yet.'), make('small', '', s.repo || s.address || ''),
      ...(s.until ? [make('small', late ? 'late' : '', s.until < Date.now() ? 'The settings you copied have stopped working. Copy them again.' : `The settings you copied work until ${fullTime(s.until)}.`)] : [])),
      make('div', 'set', button('Copy settings', async b => { const i = spots().indexOf(b);
        const { text } = await ask('/online/settings', { place: s.place }); toDo.add(s.place);
        try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into the cloud environment in the Claude app, not into a chat.'); } catch { throw new Error('The browser didn’t allow copying. Click on the page and press it again.'); }
        await refresh(true); if (document.activeElement === document.body && spots()[i]) spots()[i].focus({ preventScroll: true });
      }), button('Disconnect', () => confirmed(`Disconnect ${w.name}?`, `${s.place === 'github' || w.kind === 'direct' ? 'Chats stop sending their counts there.' : 'Chats stop sending their counts there, and this page forgets the sign-in.'} What has come in stays on this page.${s.place === 'github' ? '' : ' Then take TOKENS_ON_TRIAL_ONLINE out of the cloud environment in the Claude app.'}`, 'Disconnect', async () => {
        const { done } = await ask('/online/disconnect', { place: s.place }), bad = done.find(d => d.error), late = done.find(d => d.missed); await refresh(true); land(); return bad || late ? `Disconnected${bad ? ` here, but ${bad.name} couldn’t be told: ${bad.error.replace(/\.$/, '')}` : ''}.${late ? ` The newest counts in ${late.name} couldn’t be fetched first. If they’re still there, they come in when you connect it again.` : ''}` : `${w.name} is disconnected.`;
      })))), more);
  });
}
// Nothing that was typed for it is kept once it's connected.
function joined(id, problem) { joining = ''; toDo.clear(); toDo.add(id); if (wayShown === id) wayShown = wayDrawn = ''; delete typed[id]; toast(problem ? `${WAYS[id].name} is saved, but it doesn’t work yet: ${problem}` : `${WAYS[id].name} is connected.`); }
function drawForm(force) {
  const id = $('way').value, w = WAYS[id], g = data && data.signing, mine = g && g.place === id ? g : null, mark = JSON.stringify([id, mine, !!(data && data.mailbox && data.mailbox.all.some(s => s.place === id))]); if (!force && wayDrawn === mark) return; wayDrawn = mark;
  // What was typed stays when only the message under it changes.
  if (WAYS[wayShown]) for (const i of $('wayForm').querySelectorAll('input')) (typed[wayShown] = typed[wayShown] || {})[i.name] = i.value; wayShown = id; const had = typed[id] || {}; $('wayNote').textContent = w.about;
  const fields = w.field.map(([name, label, hint, hide]) => { const i = make('input'); i.type = hide ? 'password' : 'text'; i.name = name; i.placeholder = hint; i.autocomplete = 'off'; i.spellcheck = false; i.value = had[name] || ''; return make('label', 'field', make('b', '', label), i); });
  const go = make('button', '', 'Connect'); go.type = 'submit'; const form = make('form', '', ...fields, make('div', 'row', go));
  form.addEventListener('submit', e => { e.preventDefault(); press(go, async () => {
    const v = Object.fromEntries([...form.querySelectorAll('input')].map(i => [i.name, i.value.trim()])), empty = w.field.find(([n]) => !v[n]); if (empty) throw new Error(`Fill in “${empty[1]}” first.`);
    const r = await ask('/online/connect', { place: id, ...v }); if (!r.link) joined(id, r.problem); await refresh(true); drawForm(true); watchSign(); if (!r.link) land();
  }); });
  const sign = [];
  if (mine && mine.busy && mine.link) {
    const a = make('a', 'go', `Sign in to ${w.name}`); a.href = mine.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; sign.push(make('p', '', a));
    if (mine.paste) { const i = make('input'); i.type = 'text'; i.name = 'code'; i.autocomplete = 'off'; i.spellcheck = false; const ok = make('button', '', 'Finish'); ok.type = 'submit'; const f = make('form', '', make('label', 'field', make('b', '', `Code that ${w.name} shows`), i), make('div', 'row', ok)); f.addEventListener('submit', e => { e.preventDefault(); press(ok, async () => { try { await ask('/online/code', { code: i.value.trim() }); joined(id); } finally { await refresh(true); } land(); }); }); sign.push(f); }
    else sign.push(make('p', 'soft', 'It opens in a new tab. This page goes on by itself when you’re done there.'));
    sign.push(button('Cancel', async () => { await ask('/online/cancel', {}); joining = ''; await refresh(true); }));
  } else if (mine && mine.error) sign.push(make('p', 'late', `It isn’t connected. ${mine.error}`));
  const body = [listOf(w.steps.map(textWith)), ...(w.limit ? [make('p', 'soft', w.limit)] : []), ...(sign.length && mine.busy ? sign : [...sign, form])], on = data && data.mailbox && data.mailbox.all.some(s => s.place === id);
  if (!on) return $('wayForm').replaceChildren(...body); const again = make('details', '', make('summary', '', `Connect ${w.name} again`), make('div', 'inner', ...body)); again.open = !!mine; $('wayForm').replaceChildren(again);
}
// The sign-in ends in another tab, so this one looks for it.
let signTimer, wayPicked = false, joining = '';
function watchSign() { clearTimeout(signTimer); if (!data || !data.signing || !data.signing.busy || data.signing.paste) return; signTimer = setTimeout(async () => { await refresh(); watchSign(); }, 2000); }
// The button that was pressed can be gone now. Who uses the keyboard goes on from here.
const land = () => setTimeout(() => { if (document.activeElement === document.body) $('way').focus({ preventScroll: true }); });
const spots = () => [...$('wayList').querySelectorAll('button, summary')];
$('way').addEventListener('change', () => { drawForm(true); });
function drawMailbox(m) {
  // Whichever refresh sees first that the sign-in is done.
  const g = data.signing; const at = id => m && m.all.find(s => s.place === id); if (g) { if (!g.busy) joining = ''; else if (!joining || joining.id !== g.place) joining = { id: g.place, since: (at(g.place) || {}).since }; } else if (joining) { const { id, since } = joining, now = at(id); joining = ''; if (now && now.since !== since) joined(id, now.error); }
  const direct = m && WAYS[m.place].kind === 'direct';
  $('flowNow').textContent = m ? direct ? `${WAYS[m.place].name} is connected, so chats send their counts straight to this computer.` : `${m.all.length > 1 ? 'Your storage is' : `${WAYS[m.place].name} is`} connected.` : 'Nothing is connected yet, so only the way on the left is in use. You can connect one under Settings.';
  $('mailboxNote').textContent = `Chats of a project in the Claude app run online and leave nothing on this computer. ${m ? 'Each chat sends' : 'If you connect a way for it, each chat sends'} its token counts, times, and the names of its project and task, never messages.${m && m.all.length > 1 ? ' Chats use the one whose settings they started with. Keep an earlier one connected until its chats are done, and nothing is lost or counted twice.' : ''}`;
  $('wayLabel').textContent = m ? 'Connect another way' : 'How the counts get here'; 
  // Who uses the keyboard stays on the button they were on.
  const from = spots().indexOf(document.activeElement), said = from < 0 ? '' : document.activeElement.textContent; $('wayList').replaceChildren(...(m ? drawConnected(m) : [])); const to = spots()[from]; if (to && to.textContent === said) to.focus({ preventScroll: true });
  // A page that was loaded again goes on with a sign-in that's under way.
  if (!wayPicked) { wayPicked = true; if (data.signing) { $('way').value = data.signing.place; setTimeout(watchSign); } } drawForm();
}
