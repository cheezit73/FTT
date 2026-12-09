// Google Drive sync. Signs in with Google (redirect, which works in an iPhone/iPad Home Screen app) for the
// drive.file scope only: FTT can see and change only the files it creates itself, nothing else in the Drive.
// Files go to an "FTT" folder: Drafts (flights still to finish), Final (print PDFs), Official forms,
// Flight files (flights that are finished) and Edit log. Uploads wait in an outbox on the device until there is
// a connection and a valid sign-in, so nothing is lost in flight.
import { idbGet, idbSet } from './appdata.js';

const CLIENT_ID = '83509559087-hm5gmj3qqfpom6uuf12dfemc6opqlpbr.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDERS = ['Drafts', 'Final', 'Official forms', 'Flight files', 'Edit log'];
const K = 'ftt.drive';
const API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';

let st = (() => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch { return {}; } })();
st.files ??= {}; st.folders ??= {};
const keep = () => { try { localStorage.setItem(K, JSON.stringify(st)); } catch { /* ignore */ } };
let outbox = [], busy = false, onChange = () => {}, lastError = '';

export function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

/** Call first thing on boot: picks up the sign-in coming back from Google. */
export function handleRedirect() {
  if (!location.hash.includes('access_token=') && !location.hash.includes('error=')) return;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  if (h.get('error')) {
    // A quick (silent) sign-in that Google couldn't finish on its own: ask normally instead.
    if (st.silent && /interaction_required|login_required|consent_required|account_selection_required/.test(h.get('error'))) { st.silent = false; keep(); return signIn(); }
    st.silent = false; keep(); lastError = `Google sign-in: ${h.get('error')}`; return;
  }
  if (h.get('state') !== st.state) { lastError = 'Sign-in did not match; try again'; return; }
  st.token = h.get('access_token'); st.exp = Date.now() + (Number(h.get('expires_in')) || 3600) * 1000 - 60000;
  st.connected = true; st.silent = false; delete st.state; keep();
}

/** silent: when already connected, Google normally hands back a new sign-in without showing anything. */
export function signIn({ silent = false } = {}) {
  st.state = Math.random().toString(36).slice(2) + Date.now().toString(36); st.silent = silent; keep();
  const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE,
    include_granted_scopes: 'true', state: st.state, ...(silent ? { prompt: 'none' } : {}) });
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}
/** Files are waiting and the sign-in ran out: renew it now (quietly when possible). Returns true if it left the page. */
export function renewIfNeeded() {
  if (st.connected && outbox.length && navigator.onLine && !tokenOk()) { signIn({ silent: true }); return true; }
  return false;
}
export function disconnect() { st = { files: {}, folders: {} }; keep(); onChange(); }

const tokenOk = () => st.token && Date.now() < st.exp;
export function status() {
  return { connected: !!st.connected, signedIn: tokenOk(), pending: outbox.length, busy, error: lastError, last: st.last || null };
}

export async function init(cb) {
  onChange = cb || onChange;
  try { outbox = (await idbGet('outbox')) || []; } catch { outbox = []; }
  addEventListener('online', () => flush());
  flush();
}

/** Queue a file. key: one Drive file per key (re-queuing replaces it). folder: 'Drafts' | 'Final' | 'Edit log'. */
export async function queue(key, folder, name, data, mime) {
  if (!st.connected) return;
  outbox = outbox.filter(x => x.key !== key);
  outbox.push({ key, folder, name, mime, data: typeof data === 'string' ? new TextEncoder().encode(data) : data, at: Date.now() });
  try { await idbSet('outbox', outbox); } catch { /* still in memory */ }
  onChange(); flush();
}

/** Move a file (by key) from one FTT folder to another, e.g. a finished flight out of Drafts. */
export async function move(target, from, to) {
  if (!st.connected) return;
  outbox = outbox.filter(x => x.key !== 'move:' + target);
  outbox.push({ op: 'move', key: 'move:' + target, target, from, to });
  try { await idbSet('outbox', outbox); } catch { /* still in memory */ }
  onChange(); flush();
}

/** Files in one FTT folder (for opening drafts on another device). Needs a connection and sign-in. */
export async function list(name) {
  if (!navigator.onLine) throw new Error('No connection');
  if (!tokenOk()) throw new Error('signin');
  await folders();
  const q = `'${st.folders[name]}' in parents and trashed=false`;
  const r = await call(`${API}?q=${encodeURIComponent(q)}&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,modifiedTime,appProperties)`);
  if (!r.ok) throw new Error(`Drive list: ${r.status}`);
  return (await r.json()).files || [];
}
export async function download(id) {
  const r = await call(`${API}/${id}?alt=media`);
  if (!r.ok) throw new Error(`Drive download: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Move a flight's Drive copies (or any keys starting with prefix) to the Drive trash; waits offline like uploads. */
export async function trash(prefix) {
  if (!st.connected) return;
  outbox = outbox.filter(x => !x.key.startsWith(prefix));
  const keys = new Set([...Object.keys(st.files).filter(k => k.startsWith(prefix)), ...(prefix.endsWith(':') ? [prefix + 'print', prefix + 'form'] : [prefix])]);
  for (const key of keys) outbox.push({ op: 'trash', key: 'trash:' + key, target: key });
  try { await idbSet('outbox', outbox); } catch { /* still in memory */ }
  onChange(); flush();
}

async function call(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { Authorization: `Bearer ${st.token}`, ...(opt.headers || {}) } });
  if (r.status === 401) { st.token = null; keep(); throw new Error('signin'); }
  return r;
}
async function folder(name, parent) {
  const q = `name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false` + (parent ? ` and '${parent}' in parents` : '');
  const r = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
  const j = await r.json(); if (j.files?.[0]) return j.files[0].id;
  const c = await call(API + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }) });
  if (!c.ok) throw new Error(`Drive folder: ${c.status}`);
  return (await c.json()).id;
}
async function folders() {
  if (st.root && FOLDERS.every(f => st.folders[f])) return;
  st.root = await folder('FTT');
  for (const f of FOLDERS) st.folders[f] = await folder(f, st.root);
  keep();
}
function multipart(meta, item) {
  const b = 'ftt' + Math.random().toString(36).slice(2);
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${item.mime}\r\n\r\n`,
    item.data, `\r\n--${b}--`]);
  return { body, headers: { 'Content-Type': `multipart/related; boundary=${b}` } };
}
async function idFor(key) {
  if (st.files[key]) return st.files[key];
  const q = `appProperties has { key='fttKey' and value='${key.replace(/'/g, "\\'")}' } and trashed=false`;
  const r = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)`);
  const id = r.ok ? (await r.json()).files?.[0]?.id : null;
  if (id) { st.files[key] = id; keep(); }
  return id;
}
async function upload(item) {
  const id = await idFor(item.key);
  if (id) {
    const r = await call(`${UP}/${id}?uploadType=multipart&fields=id`, { method: 'PATCH', ...multipart({ name: item.name }, item) });
    if (r.ok) return;
    if (r.status !== 404) throw new Error(`Drive upload: ${r.status}`);
  }
  const r = await call(`${UP}?uploadType=multipart&fields=id`, { method: 'POST', ...multipart({ name: item.name, parents: [st.folders[item.folder]], appProperties: { fttKey: item.key } }, item) });
  if (!r.ok) throw new Error(`Drive upload: ${r.status}`);
  st.files[item.key] = (await r.json()).id; keep();
}

export async function flush() {
  if (busy || !outbox.length || !navigator.onLine || !tokenOk()) return;
  busy = true; lastError = ''; onChange();
  try {
    await folders();
    while (outbox.length) {
      const it = outbox[0];
      if (it.op === 'move') {
        const id = await idFor(it.target);
        if (id) {
          const r = await call(`${API}/${id}?addParents=${st.folders[it.to]}&removeParents=${st.folders[it.from]}&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          if (!r.ok && r.status !== 404) throw new Error(`Drive move: ${r.status}`);
        }
      } else if (it.op === 'trash') {
        const id = await idFor(it.target);
        if (id) {
          const r = await call(`${API}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
          if (!r.ok && r.status !== 404) throw new Error(`Drive trash: ${r.status}`);
          delete st.files[it.target]; keep();
        }
      } else await upload(it);
      outbox.shift(); await idbSet('outbox', outbox).catch(() => {});
      st.last = Date.now(); keep(); onChange();
    }
  } catch (e) {
    lastError = e.message === 'signin' ? 'Sign in again to upload' : (e.message || 'Upload failed');
    if (/folder|upload: 404/.test(lastError)) { st.root = null; st.folders = {}; keep(); }
  } finally { busy = false; onChange(); }
}
