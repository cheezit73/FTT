// Private app data: instructor profile, roster, fleet, organization wording and the blank official form. Kept out of the public code;
// loaded once per device from "FTT App Data.json" and stored on the device (IndexedDB) so the app works offline.
import { ROSTER, INSTRUCTOR, AIRCRAFT, UNIT_HOME, ORG } from './data.js';
export const PACK_KIND = 'ftt-appdata';
const DB = 'ftt', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
export async function idbGet(k) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
export async function idbSet(k, v) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }

export let PACK = null;
function apply(p) {
  PACK = p; ROSTER.splice(0, ROSTER.length, ...(p.roster || [])); Object.assign(INSTRUCTOR, p.instructor || {});
  AIRCRAFT.splice(0, AIRCRAFT.length, ...(p.aircraft || [])); Object.assign(UNIT_HOME, p.unitHome || {}); Object.assign(ORG, p.org || {});
}
export async function loadPack() { try { const p = await idbGet('pack'); if (p && p.kind === PACK_KIND) apply(p); } catch { /* private mode etc. */ } return PACK; }
export async function installPack(p) { if (p?.kind !== PACK_KIND || !Array.isArray(p.roster)) throw new Error('Not an app data file'); apply(p); await idbSet('pack', p); return p; }
export function packAssets() {
  if (!PACK?.assets) return null; const a = PACK.assets;
  const bin = atob(a.template); const tpl = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) tpl[i] = bin.charCodeAt(i);
  return { blankP1: a.blankP1, blankP2: a.blankP2, fieldmap: a.fieldmap, widths: a.widths, skeleton: a.skeleton, meta: a.meta, template: tpl, contHeader: PACK.org?.contHeader, sigImage: PACK.instructor?.sigImage,
    checks: new Set(a.fieldmap.filter(x => x.ui === 'checkButton').map(x => x.name)) };
}
