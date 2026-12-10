// G1000 data, part 3: the IFR route actually flown, in the instructor's words —
// "You intercepted the V392 to ROZZY where you held", "proceeded direct to ROZZY then via the V392 to SAC".
// Fix passages come from the track and the active waypoint; airways from the FAA NASR airway list (lib/nasr.js);
// holds are repeated passes over one fix (matched to the published hold there when there is one).
import { NAV } from './approaches.js';
import { AIRWAYS, HOLDS } from './nasr.js';
import { distNM, vorOnFreq } from './gps.js';
import { fin, wrap, median } from './g1000.js';

const fmtT = t => new Date(t).toTimeString().slice(0, 5);
const AWY_FIX = new Set(Object.values(AIRWAYS).flat()), HOLD_FIX = new Set(HOLDS.map(h => h[0]));
const routeFix = id => AWY_FIX.has(id) || HOLD_FIX.has(id) || !!NAV[id + ' VOR'];
const coords = id => NAV[id] ? { lat: NAV[id][1], lon: NAV[id][2] } : NAV[id + ' VOR'] ? { lat: NAV[id + ' VOR'][1], lon: NAV[id + ' VOR'][2] } : null;
const label = id => NAV[id] ? id : NAV[id + ' VOR'] ? `the ${id} VOR` : id;
const plain = id => NAV[id + ' VOR'] && !NAV[id] ? `${id} VOR` : id;
const bare = id => id.replace(/ VOR$| NDB$/, '');

/** Cross-track distance (NM) of p from the line a→b (flat earth, fine at these distances). */
function xtrack(p, a, b) {
  const k = Math.cos(a.lat * Math.PI / 180), ax = 0, ay = 0, bx = (b.lon - a.lon) * 60 * k, by = (b.lat - a.lat) * 60, px = (p.lon - a.lon) * 60 * k, py = (p.lat - a.lat) * 60;
  const L = Math.hypot(bx, by) || 1; return Math.abs((px - ax) * by - (py - ay) * bx) / L;
}

export function analyzeRoute(S, r) {
  const C = S.cols, T = S.t, { lo, hi, air, agl } = r; const lat = C.Latitude, lon = C.Longitude;
  const airborne = i => air.some(([a, b]) => i >= a && i <= b);
  const appr = r.found.filter(x => x.kind === 'approach');
  const onAppr = i => appr.some(x => i >= x.i0 && i <= x.low + 20);
  const enroute = i => airborne(i) && fin(lat[i]) && !onAppr(i) && agl(i) > 1200;
  // candidate fixes near the track
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (let i = lo; i <= hi; i += 5) if (fin(lat[i])) { la0 = Math.min(la0, lat[i]); la1 = Math.max(la1, lat[i]); lo0 = Math.min(lo0, lon[i]); lo1 = Math.max(lo1, lon[i]); }
  const cands = Object.entries(NAV).filter(([, v]) => (v[0] === 'V' || v[0] === 'F') && v[1] > la0 - 0.05 && v[1] < la1 + 0.05 && v[2] > lo0 - 0.06 && v[2] < lo1 + 0.06)
    .map(([id, v]) => ({ id: bare(id), lat: v[1], lon: v[2] })).filter(f => routeFix(f.id));
  // passages: closest approach under 1.2 NM, a new pass only after moving 3 NM away
  const passes = [];
  for (const f of cands) {
    let near = false, best = null;
    for (let i = lo; i <= hi; i++) {
      if (!enroute(i)) continue;
      const d = distNM({ lat: lat[i], lon: lon[i] }, f);
      if (d < 1.2) { if (!best || d < best.d) best = { i, d }; near = true; }
      else if (near && d > 3) { passes.push({ id: f.id, i: best.i, t: T[best.i], d: best.d }); near = false; best = null; }
    }
    if (best) passes.push({ id: f.id, i: best.i, t: T[best.i], d: best.d });
  }
  // the active waypoint sequencing past a fix also counts (GPS turn anticipation can keep the track over 1.2 NM)
  const W = C.AtvWpt || [];
  for (let i = lo + 1; i <= hi; i++) {
    if (!W[i - 1] || W[i] === W[i - 1] || !enroute(i)) continue;
    const id = W[i - 1].trim(), c = coords(id); if (!c || !routeFix(id)) continue;
    const d = distNM({ lat: lat[i], lon: lon[i] }, c);
    if (d < 2.5 && !passes.some(p => p.id === id && Math.abs(p.i - i) < 90)) passes.push({ id, i, t: T[i], d });
  }
  passes.sort((a, b) => a.i - b.i);

  // holds: inside 6 NM of a fix, two or more crossings (closest approaches under 1.5 NM) with 300°+ of turning between them
  const holds = [];
  const holdFixes = [...new Set([...cands.map(c => c.id), ...passes.map(p => p.id)])].map(id => ({ id, ...coords(id) })).filter(f => fin(f.lat));
  for (const fx of holdFixes) {
    let i = lo;
    while (i <= hi) {
      if (!enroute(i) || distNM({ lat: lat[i], lon: lon[i] }, fx) > 6) { i++; continue; }
      let j = i; while (j + 1 <= hi && enroute(j + 1) && distNM({ lat: lat[j + 1], lon: lon[j + 1] }, fx) <= 6) j++;
      if (j - i >= 150) {
        const d = k => distNM({ lat: lat[k], lon: lon[k] }, fx);
        const cross = []; for (let k = i + 3; k <= j - 3; k++) { const v = d(k); if (v < 1.5 && v <= d(k - 3) && v <= d(k + 3) && (!cross.length || k - cross.at(-1) > 60)) cross.push(k); }
        let turn = 0; for (let k = (cross[0] ?? i); k < (cross.at(-1) ?? i); k++) if (fin(C.HDG[k + 1]) && fin(C.HDG[k])) turn += wrap(C.HDG[k + 1] - C.HDG[k]);
        if (cross.length >= 2 && Math.abs(turn) >= 180 && T[cross.at(-1)] - T[cross[0]] < 30 * 60000) {
          const pub = HOLDS.find(h => h[0] === fx.id);
          holds.push({ id: fx.id, t0: T[cross[0]], t1: T[cross.at(-1)], i0: cross[0], i1: cross.at(-1), laps: Math.max(1, Math.round(Math.abs(turn) / 360)), turn: turn > 0 ? 'right' : 'left', pub: pub ? { crs: pub[2], turn: pub[3] === 'L' ? 'left' : 'right' } : null });
        }
      }
      i = j + 1;
    }
  }
  // one hold per time: two fixes close together can both see the same racetrack; keep the one crossed closest
  holds.sort((a, b) => a.t0 - b.t0);
  for (let k = holds.length - 1; k > 0; k--) if (holds[k].t0 < holds[k - 1].t1) { const a = holds[k - 1], b = holds[k]; if (b.laps > a.laps) holds.splice(k - 1, 1); else holds.splice(k, 1); }
  // make sure each hold's fix is in the pass list
  for (const h of holds) if (!passes.some(p => p.id === h.id && p.i >= h.i0 - 60 && p.i <= h.i1 + 60)) passes.push({ id: h.id, i: h.i0, t: h.t0, d: 0 });
  passes.sort((a, b) => a.i - b.i);
  // the route: passes in order, a hold's repeats folded into one
  const seq = [];
  for (const p of passes) {
    const h = holds.find(x => x.id === p.id && p.i >= x.i0 && p.i <= x.i1);
    if (seq.length && seq.at(-1).id === p.id && (h || p.i - seq.at(-1).i < 120)) continue;
    seq.push({ ...p, hold: h || null });
  }
  // legs between consecutive fixes: on an airway (both fixes on it, close in order, track near the line) or direct
  const legs = [];
  // max cross-track from the flown track to a polyline of fixes, between samples i0 and i1
  const offLine = (i0, i1, pts) => { let xt = 0; for (let i = i0; i <= i1; i += 5) if (fin(lat[i])) { const p = { lat: lat[i], lon: lon[i] }; let m = Infinity; for (let q = 1; q < pts.length; q++) m = Math.min(m, xtrack(p, pts[q - 1], pts[q]) + Math.max(0, Math.min(distNM(p, pts[q - 1]), distNM(p, pts[q])) - distNM(pts[q - 1], pts[q]))); xt = Math.max(xt, m); } return xt; };
  for (let k = 0; k < seq.length - 1; ) {
    const a = seq[k]; let best = null;
    // the farthest later pass on the same airway that the track stayed on (passes over crossing fixes in between are skipped)
    for (let m = k + 1; m < seq.length && seq[m].t - a.t < 40 * 60000; m++) {
      const b = seq[m]; if (b.id === a.id) break;
      for (const [aid, pts] of Object.entries(AIRWAYS)) {
        const ia = pts.indexOf(a.id), ib = pts.indexOf(b.id); if (ia < 0 || ib < 0 || ia === ib || Math.abs(ia - ib) > 6) continue;
        const line = (ia < ib ? pts.slice(ia, ib + 1) : pts.slice(ib, ia + 1).reverse()).map(coords); if (line.some(x => !x)) continue;
        if (offLine(a.i, b.i, line) <= 2.5) { best = { m, aid }; break; }
      }
      if (seq[m].hold) break;   // a hold ends the stretch
    }
    if (best) { const b = seq[best.m]; legs.push({ from: a.id, to: b.id, t0: a.t, t1: b.t, awy: best.aid, holdAtTo: b.hold }); k = best.m; continue; }
    const b = seq[k + 1];
    if (b.id !== a.id && b.t - a.t < 40 * 60000 && offLine(a.i, b.i, [coords(a.id) || a, coords(b.id) || b]) <= 2.5) legs.push({ from: a.id, to: b.id, t0: a.t, t1: b.t, awy: null, holdAtTo: b.hold });
    k++;
  }
  // joining an airway between fixes: the track converged onto the airway's line before the first fix on it
  const firstOn = legs.find(l => l.awy);
  let intercept = null;
  if (firstOn) {
    const pts = AIRWAYS[firstOn.awy]; const ib = pts.indexOf(firstOn.from); const prev = seq.find(p => p.id === firstOn.from);
    const before = legs.find(l => l.to === firstOn.from && l.awy === firstOn.awy);
    if (!before && prev) {
      // the fix before firstOn.from on the airway (either direction)
      const nb = [pts[ib - 1], pts[ib + 1]].map(coords).filter(Boolean);
      let onLine = 0, n = 0;
      for (let i = Math.max(lo, prev.i - 240); i < prev.i; i += 5) { if (!enroute(i)) continue; n++; if (nb.some(c => xtrack({ lat: lat[i], lon: lon[i] }, coords(firstOn.from), c) < 1.5)) onLine++; }
      if (n >= 10 && onLine / n > 0.4 && onLine / n < 0.95) intercept = firstOn.awy;   // part of the way on the line: joined it
    }
  }
  // DME arcs: a steady distance (±1 NM) from a VOR, 5 to 25 NM out, while the bearing from it swings 30° or more
  const arcs = [];
  const vors = Object.entries(NAV).filter(([k, v]) => v[0] === 'V' && v[1] > la0 - 0.5 && v[1] < la1 + 0.5 && v[2] > lo0 - 0.6 && v[2] < lo1 + 0.6).map(([k, v]) => ({ id: k, lat: v[1], lon: v[2] }));
  for (const v of vors) {
    let i = lo;
    while (i <= hi) {
      if (!enroute(i)) { i++; continue; }
      const d0 = distNM({ lat: lat[i], lon: lon[i] }, v); if (d0 < 5 || d0 > 25) { i += 5; continue; }
      let j = i; while (j + 1 <= hi && enroute(j + 1) && Math.abs(distNM({ lat: lat[j + 1], lon: lon[j + 1] }, v) - d0) < 0.7) j++;
      if (j - i >= 60) {
        const b0 = bearingFrom(v, i), b1 = bearingFrom(v, j); let sw = 0; for (let k = i + 5; k <= j; k += 5) sw += wrap(bearingFrom(v, k) - bearingFrom(v, k - 5));
        let tt = 0; for (let k = i + 1; k <= j; k++) if (fin(C.TRK[k]) && fin(C.TRK[k - 1])) tt += wrap(C.TRK[k] - C.TRK[k - 1]);
        if (Math.abs(sw) >= 30 && Math.abs(tt) >= Math.abs(sw) * 0.6 && Math.sign(tt) === Math.sign(sw) * (Math.sign(sw) ? 1 : 1) && !holds.some(h => T[i] < h.t1 && T[j] > h.t0)) arcs.push({ vor: v.id, dme: Math.round(d0), t0: T[i], t1: T[j], i0: i, i1: j, from: Math.round(b0), to: Math.round(b1) });
      }
      i = Math.max(j + 1, i + 5);
    }
  }
  function bearingFrom(v, k) { const y = Math.sin((lon[k] - v.lon) * Math.PI / 180) * Math.cos(lat[k] * Math.PI / 180), x = Math.cos(v.lat * Math.PI / 180) * Math.sin(lat[k] * Math.PI / 180) - Math.sin(v.lat * Math.PI / 180) * Math.cos(lat[k] * Math.PI / 180) * Math.cos((lon[k] - v.lon) * Math.PI / 180); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; }
  // VOR radial tracking: the HSI on a NAV radio tuned to a VOR, CDI within half scale, for 90 s or more
  const radials = [];
  const nav = C.HSIS || [], cdi = C.HCDI || [], crs = C.CRS || [];
  for (let i = lo; i <= hi; i++) {
    const src = nav[i]; if (!/^NAV[12]$/.test(src || '') || !enroute(i) || !(Math.abs(cdi[i]) < 1)) continue;
    let j = i; while (j + 1 <= hi && nav[j + 1] === src && enroute(j + 1) && Math.abs(cdi[j + 1]) < 1.5 && Math.abs(wrap(crs[j + 1] - crs[i])) < 3) j++;
    if (j - i >= 90) {
      const f = median((C[src] || []).slice(i, j + 1));
      // the station tuned on that radio (FAA frequency list), nearest one on the frequency
      const st = vorOnFreq(f, { lat: lat[i], lon: lon[i] }); const c = st && (coords(st.id) || null);
      let best = null;
      if (c && st.d < 80) { const d0 = distNM({ lat: lat[i], lon: lon[i] }, c), d1 = distNM({ lat: lat[j], lon: lon[j] }, c); best = { id: st.id, d: Math.min(d0, d1), inbound: d1 < d0, brg: bearingFrom(c, d1 < d0 ? i : j) }; }
      if (best) radials.push({ vor: best.id, t0: T[i], t1: T[j], i0: i, i1: j, inbound: best.inbound, freq: f, brgTrue: best.brg, crs: median(crs.slice(i, j + 1)) });
    }
    i = j;
  }
  // magnetic variation from the log, for radials
  const mv = median((C.MagVar || []).filter(fin));
  const mag = t => Math.round((t - (fin(mv) ? mv : 0) + 360) % 360) || 360;
  for (const a of arcs) a.toRadial = mag(a.to);
  // the course on the HSI is magnetic: inbound on a radial means the course is the radial's reciprocal
  for (const r of radials) r.radial = fin(r.crs) ? (Math.round(r.inbound ? r.crs + 180 : r.crs) % 360) || 360 : mag(r.brgTrue);
  return { passes, seq, legs, holds, intercept, arcs, radials };
}

/** The route in the instructor's words: pieces in time order, a few to a sentence. */
export function routeText(rt, loggedHolds = []) {
  const ev = [];
  const logged = h => loggedHolds.some(x => Math.abs(x - h.t0) < 10 * 60000);
  const used = new Set();
  let i = 0;
  while (i < rt.legs.length) {
    const l = rt.legs[i];
    if (l.awy) {
      let j = i; while (j + 1 < rt.legs.length && rt.legs[j + 1].awy === l.awy && !rt.legs[j].holdAtTo) j++;
      const end = rt.legs[j]; const h = end.holdAtTo; if (h) used.add(h);
      ev.push({ t: l.t0, s: `${!ev.length && rt.intercept === l.awy ? 'intercepted' : 'proceeded via'} the ${l.awy}${!ev.length && rt.intercept === l.awy ? '' : ` from ${label(l.from)}`} to ${label(end.to)}${h && !logged(h) ? ' where you held' : ''}` });
      i = j + 1;
    } else {
      let j = i; while (j + 1 < rt.legs.length && !rt.legs[j + 1].awy && !rt.legs[j].holdAtTo && rt.legs[j + 1].from === rt.legs[j].to) j++;
      const h = rt.legs[j].holdAtTo; if (h) used.add(h);
      ev.push({ t: l.t0, s: `proceeded ${j === i ? 'direct ' : ''}to ${label(rt.legs[j].to)}${h && !logged(h) ? ' where you held' : ''}` }); i = j + 1;
    }
  }
  for (const h of rt.holds) if (!used.has(h) && !logged(h)) ev.push({ t: h.t0, s: `held at ${label(h.id)}` });
  for (const a of rt.arcs || []) ev.push({ t: a.t0, s: `flew the ${a.dme} DME arc off ${label(bare(a.vor))} to the ${String(a.toRadial).padStart(3, '0')} radial` });
  // three or more radials off one VOR within 20 minutes: tracking and intercepting practice
  const rads = [...(rt.radials || [])].sort((a, b) => a.t0 - b.t0), grouped = new Set();
  for (let k = 0; k < rads.length; k++) { const g = rads.filter(r => r.vor === rads[k].vor && r.t0 >= rads[k].t0 && r.t0 - rads[k].t0 < 20 * 60000);
    if (g.length >= 3 && !grouped.has(rads[k])) { g.forEach(r => grouped.add(r)); ev.push({ t: rads[k].t0, s: `performed tracking and intercepting of radials off ${label(bare(rads[k].vor))}` }); } }
  for (const r of (rt.radials || []).filter(r => !grouped.has(r))) ev.push({ t: r.t0, s: r.inbound ? `tracked the ${String(r.radial).padStart(3, '0')} radial inbound to ${label(bare(r.vor))}` : `tracked the ${plain(bare(r.vor))} ${String(r.radial).padStart(3, '0')} radial outbound` });
  ev.sort((a, b) => a.t - b.t);
  for (let k = ev.length - 1; k > 0; k--) if (ev[k].s.replace(/direct /, '') === ev[k - 1].s.replace(/direct /, '')) ev.splice(k, 1);
  // plain "proceeded to X" on its own says nothing the log doesn't
  if (!ev.some(e => !/^proceeded (direct )?to /.test(e.s))) return null;
  const out = [];
  for (let k = 0; k < ev.length; k += 3) out.push(`You ${k ? 'then ' : ''}${ev.slice(k, k + 3).map((e, n) => (n ? (n === Math.min(3, ev.length - k) - 1 ? 'and then ' : 'then ') : '') + e.s).join(', ').replace(/, and then/, ' and then')}.`);
  return out.join(' ');
}

export function suggestRoute(rt0, f, E, addEntry) {
  let rt = rt0;
  const out = []; if (!rt) return out;
  const loggedHolds = E.filter(y => y.e.type === 'hold').map(y => y.e.t);
  // only what was flown in the IFR part of the flight
  const ifrAt = t => { let sec = 'VFR'; for (const x of f.segLog || []) if (x.t <= t && (x.seg === 'VFR' || x.seg === 'IFR')) sec = x.seg; return sec === 'IFR'; };
  rt = { ...rt, legs: rt.legs.filter(l => ifrAt(l.t0)), holds: rt.holds.filter(h => ifrAt(h.t0)), arcs: (rt.arcs || []).filter(a => ifrAt(a.t0)), radials: (rt.radials || []).filter(a => ifrAt(a.t0)) };
  const text = routeText(rt, loggedHolds); if (!text) return out;
  const t0 = Math.min(rt.legs[0]?.t0 ?? Infinity, rt.holds[0]?.t0 ?? Infinity, rt.arcs?.[0]?.t0 ?? Infinity, rt.radials?.[0]?.t0 ?? Infinity);
  const det = [...rt.legs.map(l => `${fmtT(l.t0)}–${fmtT(l.t1)} ${l.from} → ${l.to}${l.awy ? ` on ${l.awy}` : ' direct'}`),
    ...(rt.radials || []).map(r => `${fmtT(r.t0)}–${fmtT(r.t1)} ${bare(r.vor)} ${String(r.radial).padStart(3, '0')} radial ${r.inbound ? 'inbound' : 'outbound'} (${r.freq})`),
    ...(rt.arcs || []).map(a => `${fmtT(a.t0)}–${fmtT(a.t1)} ${a.dme} DME arc off ${a.vor} to the ${String(a.toRadial).padStart(3, '0')} radial`),
    ...rt.holds.map(h => `${fmtT(h.t0)} hold at ${h.id}: ${h.laps} turn${h.laps > 1 ? 's' : ''}, ${h.turn} turns${h.pub ? ` (published: ${String(h.pub.crs).padStart(3, '0')}° inbound, ${h.pub.turn} turns${h.pub.turn !== h.turn ? ' — flown the other way' : ''})` : ''}`)];
  out.push({ id: 'route0', group: 'ifr', on: true, label: text, detail: det.join('\n'), apply: ff => addEntry(ff, t0, { type: 'free', text, section: 'IFR' }) });
  // holds not in the log: add them as hold entries so the narrative and grade box pick them up
  for (const h of rt.holds) if (!loggedHolds.some(x => Math.abs(x - h.t0) < 10 * 60000))
    out.push({ id: `rh${h.t0}`, group: 'ifr', on: false, label: `Log the hold at ${plain(h.id)} (${fmtT(h.t0)})`, detail: `adds a hold entry, so B.6 is graded; leave off if the sentence above is enough`, apply: ff => addEntry(ff, h.t0, { type: 'hold', fix: plain(h.id), where: 'at', section: 'IFR' }) });
  return out;
}
