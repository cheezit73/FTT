// Flight files (iPad/iPhone <-> Mac), the wording edit log, and reading the final comments back out of an
// official form that was edited in Adobe. Everything is plain JSON so it can later sync through Google Drive.

export const FLIGHT_KIND = 'ftt-flight', LOG_KIND = 'ftt-edit-log';
export const KINDS = { flight: [FLIGHT_KIND], log: [LOG_KIND] };

export function flightFile(flight, editLog) {
  return JSON.stringify({ kind: FLIGHT_KIND, v: 1, saved: new Date().toISOString(), flight,
    edits: (editLog || []).filter(e => e.flightId === flight.id) }, null, 1);
}
export function logFile(editLog) {
  return JSON.stringify({ kind: LOG_KIND, v: 1, saved: new Date().toISOString(), edits: editLog || [] }, null, 1);
}

/** Add or replace the edit entry for this flight + source. Returns true if something was logged. */
export function logEdit(editLog, { flight, generated, final, source }) {
  const g = (generated || '').trim(), fz = (final || '').trim();
  const i = editLog.findIndex(e => e.flightId === flight.id && e.source === source);
  if (!fz || g === fz) { if (i >= 0) editLog.splice(i, 1); return false; }
  const entry = { flightId: flight.id, at: new Date().toISOString(), source, date: flight.date,
    trainee: flight.trainee ? `${flight.trainee.last}, ${flight.trainee.goesBy || flight.trainee.first}` : '',
    evalType: flight.evalType?.phase ? `Phase ${flight.evalType.phase}` : flight.evalType?.remedial ? 'Remedial' : 'Quarterly',
    other: flight.evalType?.other || '', generated: g, final: fz };
  if (i >= 0) editLog[i] = entry; else editLog.push(entry);
  return true;
}

/** Merge edit entries (newest wins per flight + source). */
export function mergeEdits(editLog, incoming) {
  for (const e of incoming || []) {
    const i = editLog.findIndex(x => x.flightId === e.flightId && x.source === e.source);
    if (i < 0) editLog.push(e); else if ((e.at || '') > (editLog[i].at || '')) editLog[i] = e;
  }
}

const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}

// --- PDF standard security handler (RC4, revisions 2-4) — the instructor's Adobe-saved forms are encrypted with an empty user password ---
function md5(bytes) {
  const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const n = bytes.length, len = ((n + 8) >>> 6 << 4) + 16, X = new Int32Array(len);
  for (let i = 0; i < n; i++) X[i >> 2] |= bytes[i] << ((i % 4) * 8);
  X[n >> 2] |= 0x80 << ((n % 4) * 8); X[len - 2] = n * 8; X[len - 1] = Math.floor(n / 536870912);
  let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
  for (let i = 0; i < len; i += 16) {
    let A = a, B = b, C = c, D = d;
    for (let j = 0; j < 64; j++) {
      let f, g;
      if (j < 16) { f = (B & C) | (~B & D); g = j; } else if (j < 32) { f = (D & B) | (~D & C); g = (5 * j + 1) % 16; }
      else if (j < 48) { f = B ^ C ^ D; g = (3 * j + 5) % 16; } else { f = C ^ (B | ~D); g = (7 * j) % 16; }
      const t = D; D = C; C = B;
      const x = (A + f + K[j] + X[i + g]) | 0, r = S[(j >> 4) * 4 + (j % 4)];
      B = (B + ((x << r) | (x >>> (32 - r)))) | 0; A = t;
    }
    a = (a + A) | 0; b = (b + B) | 0; c = (c + C) | 0; d = (d + D) | 0;
  }
  const out = new Uint8Array(16); [a, b, c, d].forEach((v, k) => { for (let j = 0; j < 4; j++) out[k * 4 + j] = (v >>> (8 * j)) & 255; });
  return out;
}
function rc4(key, data) {
  const s = new Uint8Array(256); for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[k] = data[k] ^ s[(s[i] + s[j]) & 255]; }
  return out;
}
const cat = (...xs) => { const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
function pdfString(t, i) {   // t[i] is '(' or '<'; returns bytes
  if (t[i] === '<') { const e = t.indexOf('>', i); const h = t.slice(i + 1, e).replace(/\s/g, ''); return Uint8Array.from((h.length % 2 ? h + '0' : h).match(/../g) || [], x => parseInt(x, 16)); }
  const out = []; let depth = 0;
  for (let k = i; k < t.length; k++) {
    const ch = t[k];
    if (ch === '\\') {
      const nx = t[++k]; const map = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
      if (nx in map) out.push(map[nx]);
      else if (/[0-7]/.test(nx)) { let o = nx; while (o.length < 3 && /[0-7]/.test(t[k + 1])) o += t[++k]; out.push(parseInt(o, 8) & 255); }
      else if (nx === '\r') { if (t[k + 1] === '\n') k++; } else if (nx !== '\n') out.push(nx.charCodeAt(0));
      continue;
    }
    if (ch === '(') { if (depth++ > 0) out.push(40); continue; }
    if (ch === ')') { if (--depth === 0) break; out.push(41); continue; }
    out.push(ch.charCodeAt(0));
  }
  return Uint8Array.from(out);
}
const PAD = Uint8Array.from([0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A]);
function fileKey(t) {
  const refs = [...t.matchAll(/\/Encrypt\s+(\d+)\s+(\d+)\s+R/g)]; if (!refs.length) return null;
  const num = refs[refs.length - 1][1];
  const objs = [...t.matchAll(new RegExp(`(?:^|[\\r\\n\\s])${num}\\s+0\\s+obj`, 'g'))]; if (!objs.length) return null;
  const from = objs[objs.length - 1].index; const dict = t.slice(from, t.indexOf('endobj', from));
  const V = +(dict.match(/\/V\s+(\d+)/) || [])[1], R = +(dict.match(/\/R\s+(\d+)/) || [])[1];
  if (V > 4 || /\/AESV/.test(dict)) throw new Error('AES-encrypted PDF is not supported');
  const Ls = [...dict.matchAll(/\/Length\s+(\d+)/g)].map(x => +x[1]); const L = Ls.length ? Math.max(...Ls) : 40;
  const len = V === 4 ? 16 : L > 16 ? L / 8 : L;
  const oAt = dict.search(/\/O\s*[(<]/); const O = pdfString(dict, dict.indexOf(dict.slice(oAt).match(/[(<]/)[0], oAt)).slice(0, 32);
  const P = +(dict.match(/\/P\s+(-?\d+)/) || [])[1];
  const ids = [...t.matchAll(/\/ID\s*\[\s*<([0-9A-Fa-f]+)>/g)]; const id0 = Uint8Array.from(ids[ids.length - 1][1].match(/../g), x => parseInt(x, 16));
  const p4 = Uint8Array.from([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255]);
  let key = md5(cat(PAD, O, p4, id0, /\/EncryptMetadata\s+false/.test(dict) && R >= 4 ? Uint8Array.from([255, 255, 255, 255]) : new Uint8Array(0)));
  const n = R >= 3 ? len : 5;
  if (R >= 3) for (let i = 0; i < 50; i++) key = md5(key.subarray(0, n));
  return key.subarray(0, n);
}

/** Read the XFA data (all field values) from an official form PDF, as Adobe saved it. Returns { COMMENTS, PILOTNME, ... } or null. */
export async function readOfficialForm(bytes) {
  const text = latin1(bytes); const key = fileKey(text); const found = [];
  const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
  while ((m = re.exec(text))) {
    const sAt = text.indexOf('stream', m.index); const eAt = text.indexOf('endobj', m.index);
    if (sAt < 0 || (eAt >= 0 && sAt > eAt)) continue;
    const dict = text.slice(m.index, sAt);
    if (/\/Type\s*\/(XRef|ObjStm)/.test(dict)) continue;
    let start = sAt + 6; if (text[start] === '\r') start++; if (text[start] === '\n') start++;
    const end = text.indexOf('endstream', start); if (end < 0) break;
    const lm = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
    let body = bytes.subarray(start, lm && start + +lm[1] <= end ? start + +lm[1] : end);
    try {
      if (key) { const num = +m[1], gen = +m[2]; const ok = md5(cat(key, Uint8Array.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]))); body = rc4(ok.subarray(0, Math.min(key.length + 5, 16)), body); }
      const raw = /FlateDecode/.test(dict) ? await inflate(body) : body;
      const s = new TextDecoder().decode(raw);
      if (s.includes('xfa:datasets')) found.push(s);
    } catch { /* not a stream we can read */ }
    re.lastIndex = end;
  }
  if (!found.length) return null;
  const xml = found[found.length - 1];   // the last one written is the current data
  const doc = new DOMParser().parseFromString(xml.slice(xml.indexOf('<xfa:datasets')), 'application/xml');
  const out = {};
  for (const el of doc.getElementsByTagName('*')) if (!el.children.length && el.localName) out[el.localName] = (el.textContent || '').replace(/\r\n?/g, '\n');
  return out;
}
