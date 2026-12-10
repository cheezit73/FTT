// IFR navigation detectors: radial tracking, DME arcs, holds, low approach / go-around. G1000 data; geometry also works on ADS-B.
import { NAV } from '../../lib/approaches.js';
import { distNM, bearing } from '../../lib/gps.js';
import { clock as hhmmss } from './clock.mjs';
const VORS = Object.entries(NAV).filter(([, v]) => v[0] === 'V').map(([k, v]) => ({ id: k.replace(' VOR', ''), lat: v[1], lon: v[2] }));
// VOR frequencies seen in test logs. Unknown frequencies fall back to geometry (the VOR whose radial stays constant).
// TODO: take every VOR frequency from the CIFP in tools/build_approaches.py.
const FREQ = { '115.20': 'SAC', '109.20': 'MCC' };
const MAGVAR = 13; // degrees east (Northern California); radials are reported to the nearest degree
const radial = (vor, p) => Math.round((bearing(vor, p) - MAGVAR + 720) % 360);
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const P = r => ({ lat: r.Latitude, lon: r.Longitude });
const nearVors = (p, n = 6, max = 45) => VORS.map(v => ({ v, d: distNM(v, P(p)) })).filter(x => x.d < max).sort((a, b) => a.d - b.d).slice(0, n).map(x => x.v);

let nearestAirportElev = null;
export function setAirportLookup(fn) { nearestAirportElev = fn; }
export function ifrNav(rows) {
  const ev = []; const air = rows.filter(r => (r.IAS ?? 0) > 60 && r.Latitude != null);
  // 1. Radial tracking: VOR/LOC lateral mode (or HSI on NAV) >= 60 s with a straight track; station = VOR whose radial stays constant
  for (let i = 0; i < air.length; i++) {
    if (!/VOR/.test(air[i].RollM || '')) continue;
    let j = i; while (j + 1 < air.length && /VOR/.test(air[j + 1].RollM || '')) j++;
    const seg = air.slice(i, j + 1); if ((seg.at(-1).t - seg[0].t) < 60000) { i = j; continue; }
    // split at station passage
    let best = null;
    const tuned = FREQ[(seg[0].HSIS === 'NAV2' ? seg[0].NAV2 : seg[0].NAV1) || ''];
    const cands = tuned ? VORS.filter(v => v.id === tuned) : nearVors(seg[0]);
    for (const v of cands) {
      const ds = seg.map(r => distNM(v, P(r))); const minD = Math.min(...ds);
      const legs = []; let k0 = 0;
      const pass = minD < 1.5 ? ds.indexOf(minD) : -1;
      for (const [a, b] of pass > 0 ? [[0, pass], [pass, seg.length - 1]] : [[0, seg.length - 1]]) {
        const s = seg.slice(a, b + 1).filter(r => distNM(v, P(r)) > 1.5); if (s.length < 30) continue;
        const rads = s.map(r => radial(v, P(r))); const mid = rads[rads.length >> 1];
        const spread = Math.max(...rads.map(x => angDiff(x, mid)));
        const dIn = distNM(v, P(s.at(-1))) < distNM(v, P(s[0]));
        legs.push({ rad: mid, spread, dir: dIn ? 'inbound' : 'outbound', t: s[0].t });
      }
      const score = legs.length ? Math.max(...legs.map(l => l.spread)) : 99;
      if (legs.length && (tuned || score < 8) && (!best || score < best.score)) best = { v, legs, score, pass: pass > 0 ? seg[pass].t : null };
    }
    if (best) for (const l of best.legs) ev.push({ t: l.t, time: hhmmss(l.t), type: 'radial', station: best.v.id, radial: `R-${String(l.rad).padStart(3, '0')}`, dir: l.dir, src: air[i].HSIS });
    i = j;
  }
  // 2. DME arcs: distance to a VOR within +/-0.7 NM while the radial sweeps >= 25 deg, >= 90 s
  for (let i = 0; i < air.length; i += 5) {
    const tunedA = FREQ[(air[i].HSIS === 'NAV2' ? air[i].NAV2 : air[i].NAV1) || ''];
    const candA = /NAV/.test(air[i].HSIS || '') && tunedA ? VORS.filter(v => v.id === tunedA) : nearVors(air[i], 4, 30);
    for (const v of candA) {
      const d0 = distNM(v, P(air[i])); if (d0 < 4) continue;
      let j = i; while (j + 1 < air.length && Math.abs(distNM(v, P(air[j + 1])) - d0) < 0.7) j++;
      const sweep = angDiff(radial(v, P(air[i])), radial(v, P(air[j])));
      const perp = air.slice(i, j + 1).filter(r => { const rb = bearing(v, P(r)); return angDiff(r.TRK, rb + 90) < 30 || angDiff(r.TRK, rb - 90) < 30; }).length / (j - i + 1);
      const trkChg = angDiff(air[i].TRK, air[j].TRK);
      const segA = air.slice(i, j + 1); const hasHsi = segA.some(r => r.HSIS);
      const onNav = !hasHsi || segA.filter(r => /NAV/.test(r.HSIS || '')).length / segA.length > 0.6;
      if (!onNav) continue;
      if ((air[j].t - air[i].t) >= 90000 && sweep >= 25 && perp > 0.7 && trkChg >= 20 && !ev.some(e => e.type === 'arc' && Math.abs(e.t - air[i].t) < 300000)) {
        ev.push({ t: air[i].t, time: hhmmss(air[i].t), type: 'arc', station: v.id, dme: Math.round(d0), from: `R-${String(radial(v, P(air[i]))).padStart(3, '0')}`, to: `R-${String(radial(v, P(air[j]))).padStart(3, '0')}` });
        i = j; break;
      }
    }
  }
  // 3. Holds: two passages within 1.2 NM of the same VOR/fix 2-8 min apart, with a course reversal (~180 deg) in between
  const fixes = [...VORS];
  for (let i = 0; i < air.length; i++) {
    const near = fixes.find(f => distNM(f, P(air[i])) < 1.2); if (!near) continue;
    if (nearestAirportElev && nearestAirportElev(air[i]).d < 3 && (air[i].AltInd - nearestAirportElev(air[i]).elev) < 1500) continue;
    const k = air.findIndex((r, x) => x > i + 60 && r.t - air[i].t < 480000 && distNM(near, P(r)) < 1.2 && distNM(near, P(air[x - 30] || r)) > 1.5);
    if (k > 0) {
      const mid = air.slice(i, k); const trks = mid.map(r => r.TRK).filter(x => x != null);
      const reversed = trks.some(a => angDiff(a, trks[0]) > 150);
      // a hold has straight legs; a patrol orbit is one continuous turn
      let run = 0, straight = 0; for (const x of mid) { run = Math.abs(x.Roll ?? 0) < 5 ? run + 1 : 0; straight = Math.max(straight, run); }
      if (straight < 30) continue;
      // with G1000 data, a hold is flown off the fix: HSI on a NAV source or the fix as the active waypoint
      if (mid.some(x => x.HSIS) && !mid.some(x => /NAV/.test(x.HSIS || '') || x.AtvWpt === near.id)) continue;
      if (reversed && !ev.some(e => e.type === 'hold' && e.fix === near.id && Math.abs(e.t - air[i].t) < 600000)) {
        const inb = /NAV/.test(air[k].HSIS || '') ? Math.round(air[k].CRS) : Math.round(air[k].TRK - MAGVAR + 360) % 360;
        ev.push({ t: air[i].t, time: hhmmss(air[i].t), type: 'hold', fix: near.id, inboundCourse: inb, laps: 1 });
      }
    }
  }
  // 4. Low approach / go-around: below 200 ft above the field near a runway, no touchdown, then a climb >= 300 ft
  return ev.sort((a, b) => a.t - b.t);
}
export function goArounds(rows, elevOf) {
  const ev = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (r.RollM === 'GA' && rows[i - 1].RollM !== 'GA') {
      const lowest = rows.slice(Math.max(0, i - 30), i + 5).reduce((m, x) => Math.min(m, x.AltInd), 1e9);
      const touched = rows.slice(Math.max(0, i - 30), i + 5).some(x => (x.IAS ?? 99) < 55);
      ev.push({ t: r.t, time: hhmmss(r.t), type: touched ? 'touchAndGo' : 'goAround', lowestAgl: elevOf ? Math.round(lowest - elevOf(r)) : null });
    }
  }
  return ev;
}

// 5. Localizer-based approaches (ILS / LOC) flown on green needles: LOC/LOCa lateral mode (or HSI on NAV with a ~runway course),
//    airport = the one whose runway heading matches CRS and lies ahead; name from the CIFP approach list.
import { APPROACH_DB as _DB } from '../../lib/approaches.js';
export function locApproaches(rows) {
  const ev = []; const A = _DB.airports;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (!/^LOC/.test(r.RollM || '') || /^LOC/.test(rows[i - 1].RollM || '')) continue;
    let j = i; while (j + 1 < rows.length && /^LOC|GA/.test(rows[j + 1].RollM || '') ) j++;
    const seg = rows.slice(i, j + 1); const crs = r.CRS;
    const gs = seg.some(x => x.PitchM === 'GS');
    // candidate airports within 15 NM ahead with a runway matching the course and an ILS/LOC approach
    let best = null;
    for (const [id, a] of Object.entries(A)) {
      if (!a.approaches?.length) continue; const d = distNM(a, P(r)); if (d > 15) continue;
      const brg = (bearing(P(r), a) - MAGVAR + 360) % 360; if (angDiff(brg, crs) > 30) continue;
      for (const ap of a.approaches) {
        const m = ap.name.match(/(ILS|LOC|LDA|SDF)[^0-9]*?(\d{1,2}[LRC]?)/); if (!m) continue;
        const rw = parseInt(m[2], 10) * 10; if (angDiff(rw, crs) > 20) continue;
        if (!best || d < best.d) best = { id, ap: ap.name, d };
      }
    }
    const disc = seg.find(x => x.AfcsOn === '5' || x.AfcsOn === '0');
    const coupled = seg.some(x => x.AfcsOn === '1');
    const ga = rows.slice(i, j + 60).find(x => x.RollM === 'GA');
    ev.push({ t: r.t, time: hhmmss(r.t), type: 'locApproach', apt: best?.id, name: best ? (gs ? best.ap : best.ap.replace(/^ILS( OR LOC)?/, 'LOC')) : (gs ? 'ILS' : 'LOC'), gs, crs: Math.round(crs),
      nav: 'green needles', flown: (() => { const fdOff = rows.slice(j, j + 15).some(x => x.RollM === 'NONE') || seg.some(x => x.RollM === 'NONE'); return coupled ? (disc ? `coupled, then hand flown${fdOff ? ' raw data' : ''}` : 'autopilot coupled') : `hand flown${fdOff ? ' raw data' : ''}`; })(),
      apDiscAt: disc && coupled ? `${hhmmss(disc.t)}, ${best ? Math.round(disc.AltInd - A[best.id].elev) : '?'} ft AGL` : null, end: ga ? `missed approach at ${hhmmss(ga.t)}` : 'landing / low approach' });
    i = j;
  }
  return ev;
}

/** One approach per airport per few minutes: a localizer detection merges into a GPS-loaded one (or the ILS into the LOC). */
export function mergeApproaches(ev) {
  const out = [];
  for (const e of ev) {
    if (e.type === 'locApproach') {
      const prev = out.findLast(x => (x.type === 'locApproach' || x.type === 'approach') && x.apt === e.apt && e.t - x.t < 360000);
      if (prev) { if (prev.type === 'locApproach' && e.gs) Object.assign(prev, { ...e, t: prev.t, time: prev.time }); else if (prev.type === 'approach') Object.assign(prev, { nav: 'green needles', flown: e.flown, apDiscAt: e.apDiscAt || prev.apDiscAt }); continue; }
    }
    out.push(e);
  }
  return out;
}
