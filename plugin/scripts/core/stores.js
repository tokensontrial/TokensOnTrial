'use strict';
// The person's own online storage, as a place where online chats leave their
// token counts: OneDrive, Google Drive and Dropbox. Each one signs in with an app
// that the person made there, and only ever asks for that app's own files, so
// nothing else in the storage can be read or changed. No chat reads a count back:
// it looks whether the mark is there, and writes a file of its own.
const crypto = require('crypto');
const MARK = 'tokens-on-trial-mailbox.json', FOLDER = 'Tokens On Trial counts', DAY = 864e5;
const b64 = v => Buffer.from(v).toString('base64url'), form = v => new URLSearchParams(Object.entries(v).filter(([, x]) => x)).toString();
const SERVICES = {
  onedrive: { name: 'OneDrive', hosts: ['login.microsoftonline.com', 'graph.microsoft.com'], auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'Files.ReadWrite.AppFolder offline_access', back: 'localhost', lasts: 90 * DAY },
  googledrive: { name: 'Google Drive', hosts: ['oauth2.googleapis.com', 'www.googleapis.com'], auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/drive.file', back: '127.0.0.1', more: { access_type: 'offline', prompt: 'consent' }, revoke: t => ['https://oauth2.googleapis.com/revoke', { body: form({ token: t }) }] },
  // Dropbox wants the exact address to come back to, so it shows a code to copy instead.
  dropbox: { name: 'Dropbox', hosts: ['api.dropboxapi.com', 'content.dropboxapi.com'], auth: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropboxapi.com/oauth2/token', back: null, more: { token_access_type: 'offline' } },
};
const read = async (r, name) => { try { return await r.json(); } catch { throw new Error(`${name} gave an answer that can’t be read. It’s tried again later.`); } };
const gone = name => Object.assign(new Error(`The sign-in to ${name} has ended. Connect it again in Settings, and copy the new settings to your cloud environment.`), { ended: true });

async function post(ask, service, body) {
  let r; try { r = await ask(service.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch { throw new Error(`${service.name} couldn’t be reached.`); }
  const v = await r.json().catch(() => ({})); if (r.ok && typeof v.access_token === 'string') return v;
  if (v.error === 'invalid_grant' && body.grant_type === 'refresh_token') throw gone(service.name);
  throw new Error(`${service.name} didn’t accept the sign-in${typeof v.error === 'string' ? ` (${v.error.slice(0, 60)})` : ''}.`);
}
// When the saved sign-in stops working, as far as the service says so.
const endOf = (service, v, now = Date.now()) => v.refresh_token_expires_in > 0 ? now + v.refresh_token_expires_in * 1000 : service.lasts ? now + service.lasts : null;

// The sign-in, with a proof that only this program has, so the answer is of no use to anyone else.
function signIn(kind, { client, secret, redirect, ask = fetch }) {
  const service = SERVICES[kind], proof = b64(crypto.randomBytes(48)), state = b64(crypto.randomBytes(18));
  const link = `${service.auth}?${form({ client_id: client, response_type: 'code', redirect_uri: redirect, scope: service.scope, state, code_challenge: crypto.createHash('sha256').update(proof).digest('base64url'), code_challenge_method: 'S256', ...service.more })}`;
  return { link, state, async finish(code) {
    const v = await post(ask, service, { grant_type: 'authorization_code', code, client_id: client, client_secret: secret, redirect_uri: redirect, code_verifier: proof });
    if (typeof v.refresh_token !== 'string') throw new Error(`${service.name} gave a sign-in that ends within hours, so it can’t be used for this. Try again.`);
    return { client, ...(secret && { secret }), token: v.refresh_token, until: endOf(service, v) };
  } };
}

// keys: what signing in gave. save: keeps a newer sign-in, which Microsoft gives each time.
class Store {
  constructor(kind, keys, { ask = fetch, save = () => {} } = {}) { this.service = SERVICES[kind]; this.keys = { ...keys }; this.ask = ask; this.save = save; this.pass = null; this.ids = new Map(); }
  async access() {
    if (this.pass && this.pass.until > Date.now()) return this.pass.token;
    const v = await post(this.ask, this.service, { grant_type: 'refresh_token', refresh_token: this.keys.token, client_id: this.keys.client, client_secret: this.keys.secret, scope: this.service.back === 'localhost' ? this.service.scope : undefined });
    this.pass = { token: v.access_token, until: Date.now() + Math.max(60, (Number(v.expires_in) || 3600) - 300) * 1000 };
    if (typeof v.refresh_token === 'string' && v.refresh_token !== this.keys.token) { this.keys.token = v.refresh_token; this.keys.until = endOf(this.service, v); this.save({ token: this.keys.token, until: this.keys.until }); }
    return this.pass.token;
  }
  // none: answers that mean the thing isn't there, which gives null.
  async call(url, { headers, none = [404], ...o } = {}) {
    for (let again = false; ; again = true) {
      const token = await this.access(); let r; try { r = await this.ask(url, { ...o, headers: { ...headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) }); } catch { throw new Error(`${this.service.name} couldn’t be reached.`); }
      if (r.ok) return r; if (r.status === 401 && !again) { this.pass = null; continue; } if (none.includes(r.status) && await this.missing(r)) return null;
      throw new Error(r.status === 401 || r.status === 403 ? `${this.service.name} refused it. The app you made there may lack a permission.` : r.status === 507 ? `${this.service.name} is full.` : `${this.service.name} didn’t do it (error ${r.status}). It’s tried again later.`);
    }
  }
  async missing() { return true; }
  async end() { if (this.service.revoke) { const [url, o] = this.service.revoke(this.keys.token); await this.ask(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, ...o, signal: AbortSignal.timeout(10000) }); } }
  async prepare() { await this.put(MARK, JSON.stringify({ made: 'tokens-on-trial', version: 1 }) + '\n'); return {}; }
}

const GRAPH = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
class OneDrive extends Store {
  async open() { return !!await this.call(`${GRAPH}:/${MARK}?$select=id`); }
  async put(name, text) { await this.call(`${GRAPH}:/${name}:/content`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text, none: [] }); }
  async remove(name) { await this.call(`${GRAPH}:/${name}`, { method: 'DELETE' }); }
  async list() {
    const all = []; let next = `${GRAPH}/children?$select=id,name,size,cTag&$top=200`;
    while (next) { const r = await this.call(next); if (!r) return []; const v = await read(r, this.service.name); for (const f of v.value || []) all.push({ key: f.id, name: f.name, size: f.size, tag: f.cTag }); next = String(v['@odata.nextLink'] || ''); if (next && !next.startsWith('https://graph.microsoft.com/')) throw new Error('OneDrive gave a list that can’t be read.'); }
    return all;
  }
  async text(f) { const r = await this.call(`${GRAPH}:/${f.name}:/content`); return r && r.text(); }
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
class GoogleDrive extends Store {
  async find(q) {
    const all = []; let page = '';
    do { const r = await this.call(`${DRIVE}?${form({ q, fields: 'nextPageToken,files(id,name,size,md5Checksum)', pageSize: '1000', pageToken: page })}`); if (!r) return []; const v = await read(r, this.service.name); all.push(...v.files || []); page = v.nextPageToken; } while (page);
    return all;
  }
  inside(name) { return this.find(`'${this.keys.folder}' in parents and trashed = false${name ? ` and name = '${name}'` : ''}`); }
  async prepare() {
    const [old] = await this.find(`name = '${FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
    this.keys.folder = old ? old.id : (await read(await this.call(DRIVE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }), none: [] }), this.service.name)).id;
    await super.prepare(); return { folder: this.keys.folder };
  }
  async open() { return (await this.inside(MARK)).length > 0; }
  // Drive can hold two files with one name, so a file that's there is written to again.
  async put(name, text) {
    if (!this.ids.has(name)) { const [f] = await this.inside(name); if (f) this.ids.set(name, f.id); }
    if (this.ids.has(name)) { if (await this.call(`${UP}/${this.ids.get(name)}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text })) return; this.ids.delete(name); }
    const edge = 'tot' + crypto.randomBytes(12).toString('hex'), part = v => `--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${v}\r\n`;
    const r = await this.call(`${UP}?uploadType=multipart`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, body: `${part(JSON.stringify({ name, parents: [this.keys.folder] }))}${part(text)}--${edge}--`, none: [] }); this.ids.set(name, (await read(r, this.service.name)).id);
  }
  async remove(name) { for (const f of await this.inside(name)) await this.call(`${DRIVE}/${f.id}`, { method: 'DELETE' }); this.ids.delete(name); }
  async list() { return (await this.inside()).map(f => ({ key: f.id, name: f.name, size: Number(f.size), tag: f.md5Checksum })); }
  async text(f) { const r = await this.call(`${DRIVE}/${f.key}?alt=media`); return r && r.text(); }
}

const BOX = 'https://api.dropboxapi.com/2', CONTENT = 'https://content.dropboxapi.com/2/files';
class Dropbox extends Store {
  api(where, v) { return this.call(BOX + where, { method: 'POST', ...(v !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) }), none: [409] }); }
  // Dropbox answers 409 to many things, and says which.
  async missing(r) { const v = await r.json().catch(() => ({})); return /not_found/.test(v.error_summary || ''); }
  async open() { return !!await this.api('/files/get_metadata', { path: '/' + MARK }); }
  async put(name, text) { await this.call(`${CONTENT}/upload`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path: '/' + name, mode: 'overwrite', mute: true }) }, body: text, none: [] }); }
  async remove(name) { await this.api('/files/delete_v2', { path: '/' + name }); }
  async list() {
    const all = []; let r = await this.api('/files/list_folder', { path: '', limit: 2000 });
    while (r) { const v = await read(r, this.service.name); for (const f of v.entries || []) if (f['.tag'] === 'file') all.push({ key: f.id, name: f.name, size: f.size, tag: f.content_hash }); r = v.has_more ? await this.api('/files/list_folder/continue', { cursor: v.cursor }) : null; }
    return all;
  }
  async text(f) { const r = await this.call(`${CONTENT}/download`, { method: 'POST', headers: { 'Dropbox-API-Arg': JSON.stringify({ path: '/' + f.name }) }, none: [409] }); return r && r.text(); }
  async end() { await this.api('/auth/token/revoke'); }
}
const KINDS = { onedrive: OneDrive, googledrive: GoogleDrive, dropbox: Dropbox };
const open = (kind, keys, o) => new KINDS[kind](kind, keys, o);
module.exports = { SERVICES, MARK, signIn, open };
