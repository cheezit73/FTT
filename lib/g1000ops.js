// G1000 data, part 2: engine and airframe limits, block time and fuel, autopilot and approach limitations,
// coordination and G, fuel balance, generator failures, crosswind, density altitude, GPS integrity,
// and the speeds flown on normal and emergency procedures (lib/limits.js).
// Like lib/g1000.js this only suggests; the instructor accepts or skips each item in the review sheet.
import { measure, smooth, median, fin, wrap } from './g1000.js';
import { APPROACH_DB } from './approaches.js';
import { RWYENDS } from './nasr.js';
import { vorOnFreq } from './gps.js';
import { CARAVAN_APPROACH_SOP, touchdownGrade } from './limits.js';

const LB_PER_GAL = 6.7;   // Jet A
const fmtT = t => new Date(t).toTimeString().slice(0, 5);
const rnd = (x, n = 0) => Math.round(x * 10 ** n) / 10 ** n;
const comma = x => Math.round(x).toLocaleString('en-US');

/** Runs where test(i) holds, as [i0, i1] index pairs (gaps up to `gap` samples are bridged). */
function runs(lo, hi, test, gap = 0) {
  const out = []; let a = null, miss = 0;
  for (let i = lo; i <= hi + 1; i++) {
    const ok = i <= hi && test(i);
    if (ok) { if (a == null) a = i; miss = 0; } else if (a != null) { miss++; if (miss > gap || i > hi) { out.push([a, i - miss]); a = null; miss = 0; } }
  }
  return out;
}

export function analyzeOps(S, r, L) {
  const C = S.cols, T = S.t, { lo, hi, air, agl } = r;
  const airborne = i => air.some(([a, b]) => i >= a && i <= b);
  const ops = { engines: [], limits: [], ap: [], prop: [], landings: [], takeoffs: [], gen: [], fuel: null, gps: [], maneuvers: [] };
  if (!L) return ops;
  const engKeys = [...new Set(Object.keys(C).map(k => /^(E\d) /.exec(k)?.[1]).filter(Boolean))];

  // ---------- engines: starts, shutdowns, peaks, exceedances ----------
  for (const E of engKeys) {
    const ng = C[`${E} NG`] || [], itt = C[`${E} ITT`] || [], np = C[`${E} NP`] || [], ff = C[`${E} FFlow`] || [];
    let tq = C[`${E} Torq`] || [];
    // King Air torque limits are in %; convert a log in ft-lb
    if (L.torque.unit === '%' && Math.max(...tq.filter(fin).slice(0, 5000), 0) > 200) tq = tq.map(x => fin(x) ? x / L.torque.ftlb100 * 100 : x);
    const eng = { id: E, starts: [], shutdowns: [], fuelGal: 0 };
    // starts: Ng from under 15% to idle (over 50%) within 90 s
    for (let i = lo + 1; i <= hi; i++) {
      if (!(ng[i] >= 12 && ng[i - 1] < 12)) continue;
      let j = i; while (j < hi && j - i < 120 && !(ng[j] >= 50)) j++;
      if (!(ng[j] >= 50)) continue;
      let k = j; while (k < hi && k - j < 60 && Math.abs(ng[k + 1] - ng[k]) > 0.3) k++;
      let pk = i; for (let m = i; m <= Math.min(hi, j + 30); m++) if (itt[m] > (itt[pk] || 0)) pk = m;
      const over = runs(i, Math.min(hi, j + 30), m => itt[m] > L.itt.start[0]);
      eng.starts.push({ t: T[i], i, toIdle: rnd((T[j] - T[i]) / 1000), peakItt: Math.round(itt[pk]), overStart: over.map(([a, b]) => ({ s: b - a + 1, max: Math.round(Math.max(...itt.slice(a, b + 1))) })) });
      i = j;
    }
    for (let i = lo + 1; i <= hi; i++) if (ng[i] < 20 && ng[i - 1] >= 20) eng.shutdowns.push({ t: T[i], i });
    for (let i = lo; i <= hi; i++) if (fin(ff[i]) && ng[i] > 40) eng.fuelGal += ff[i] / 3600;   // gph, one sample a second
    if (S.units?.[`${E} FFlow`] && /pph|lb/i.test(S.units[`${E} FFlow`])) eng.fuelGal /= LB_PER_GAL;
    // peaks while airborne
    const inAir = []; for (const [a, b] of air) for (let i = a; i <= b; i++) inAir.push(i);
    const peak = arr => { let v = -Infinity, at = null; for (const i of inAir) if (arr[i] > v) { v = arr[i]; at = i; } return at == null ? null : { v, t: T[at] }; };
    eng.peaks = { torque: peak(tq), itt: peak(itt), ng: peak(ng), np: peak(np) };
    // limit checks: above max → within its transient allowance or an exceedance; ITT timed bands
    const startWin = i => eng.starts.some(s => i >= s.i && i <= s.i + 120);
    const check = (what, arr, max, trans, unit) => {
      if (max == null) return;
      for (const [a, b] of runs(lo, hi, i => arr[i] > max && !startWin(i), 1)) {
        const s = b - a + 1, top = Math.max(...arr.slice(a, b + 1).filter(fin));
        const ok = trans && top <= trans[0] && s <= trans[1];
        ops.limits.push({ eng: E, what, t0: T[a], s, top: rnd(top, unit === '%' ? 1 : 0), limit: max, unit, ok, allow: trans });
      }
    };
    check('torque', tq, L.torque.max, L.torque.transient, L.torque.unit);
    check('ITT', itt, L.itt.takeoff, L.itt.transient, '°C');
    check('Ng', ng, L.ng.max, L.ng.transient, '%');
    check('prop', np, L.np.max + (L.key === 'C208EX' ? 40 : 0), L.np.transient ? [L.np.transient, 20] : null, 'rpm');
    if (L.itt.takeoffTimed) for (const [a, b] of runs(lo, hi, i => itt[i] > L.itt.takeoffTimed[0] && !startWin(i), 2))
      if (b - a + 1 > L.itt.takeoffTimed[1]) ops.limits.push({ eng: E, what: 'ITT', t0: T[a], s: b - a + 1, top: Math.round(Math.max(...itt.slice(a, b + 1))), limit: L.itt.takeoffTimed[0], unit: '°C', ok: false, timed: true });
    for (const s of eng.starts) for (const o of s.overStart) ops.limits.push({ eng: E, what: 'start ITT', t0: s.t, s: o.s, top: o.max, limit: L.itt.start[0], unit: '°C', ok: o.s <= L.itt.start[1] });
    eng.tq = tq;
    ops.engines.push(eng);
  }
  const allStarts = ops.engines.flatMap(e => e.starts.map(s => s.t)), allStops = ops.engines.flatMap(e => e.shutdowns.map(s => s.t));
  // the engine display only starts logging once the avionics are on after the start, so the first running sample stands in for the start
  const run = ops.engines.map(e => { const ng = C[`${e.id} NG`] || []; let a = -1, b = -1; for (let i = lo; i <= hi; i++) if (ng[i] >= 45) { if (a < 0) a = i; b = i; } return a < 0 ? null : [T[a], T[b]]; }).filter(Boolean);
  ops.block = run.length ? { start: allStarts.length ? Math.min(...allStarts) : Math.min(...run.map(x => x[0])), stop: allStops.length ? Math.max(...allStops) : Math.max(...run.map(x => x[1])),
    startSeen: allStarts.length > 0, stopSeen: allStops.length > 0 } : null;
  ops.fuelGal = ops.engines.reduce((a, e) => a + e.fuelGal, 0);

  // ---------- G load ----------
  const nz = C.NormAc || [];   // logged as G minus 1
  for (const [a, b] of runs(lo, hi, i => nz[i] + 1 > L.g.flaps && airborne(i))) {
    const top = Math.max(...nz.slice(a, b + 1)) + 1;
    ops.limits.push({ what: 'G', t0: T[a], s: b - a + 1, top: rnd(top, 2), limit: top > L.g.up ? L.g.up : L.g.flaps, unit: 'G', ok: top <= L.g.up, flapsNote: top <= L.g.up });
  }

  // ---------- takeoffs and landings: density altitude, altimeter, crosswind, touchdown G, final approach speed ----------
  const ias = C.IAS, alt = C.AltInd, oat = C.OAT || [], baro = C.BaroA || [], ws = C.WndSpd || [], wd = C.WndDr || [], trk = C.TRK, hdg = C.HDG;
  const aptOf = i => { const n = r.nearApt(i); return n && n.d < 2 ? n.id : null; };
  const rwyHdg = (apt, track) => { const e = (RWYENDS[apt] || []).map(x => ({ x, d: Math.abs(wrap(track - x[1])) })).sort((p, q) => p.d - q.d)[0]; return e && e.d < 30 ? e.x[1] : track; };
  const windAt = (i0, i1) => { const s = [], d = []; for (let k = i0; k <= i1; k++) if (fin(ws[k]) && fin(wd[k])) { s.push(ws[k]); d.push(wd[k]); } return s.length >= 5 ? { spd: median(s), dir: (median(d) + 360) % 360 } : null; };
  const comp = (w, rh) => { if (!w) return null; const rel = wrap(w.dir - rh) * Math.PI / 180; return { head: rnd(w.spd * Math.cos(rel)), cross: rnd(Math.abs(w.spd * Math.sin(rel))), from: Math.sin(rel) < 0 ? 'left' : 'right', spd: Math.round(w.spd), dir: Math.round(w.dir) }; };
  for (const leg of r.legs) {
    const a = leg.i0, b = leg.i1, apt0 = aptOf(a), apt1 = aptOf(b);
    // takeoff: density altitude and altimeter on the roll
    if (apt0) {
      const el = APPROACH_DB.airports[apt0]?.elev, roll0 = Math.max(lo, a - 20);
      const indErr = fin(el) ? median(alt.slice(roll0, a)) - el : NaN;
      const pa = fin(el) && fin(baro[a]) ? el + (29.92 - baro[a]) * 1000 : NaN;
      const isa = fin(pa) ? 15 - 2 * pa / 1000 : NaN;
      const da = fin(pa) && fin(oat[a]) ? pa + 120 * (oat[a] - isa) : NaN;
      const tk = median(trk.slice(a, a + 8)), w = comp(windAt(a, Math.min(hi, a + 90)), rwyHdg(apt0, tk));
      // climb speed: 1,000 to 3,000 ft AGL in the first 5 minutes
      const cl = []; for (let k = a; k <= Math.min(b, a + 300); k++) if (agl(k) > 1000 && agl(k) < 3000 && C.VSpd?.[k] > 300) cl.push(ias[k]);
      ops.takeoffs.push({ t: leg.t0, apt: apt0, rwy: leg.fromRwy, elev: el, altErr: fin(indErr) ? Math.round(indErr) : null, baro: baro[a], oat: oat[a], da: fin(da) ? Math.round(da / 10) * 10 : null, wind: w, climbIas: cl.length > 20 ? Math.round(median(cl)) : null });
    }
    if (apt1) {
      // final approach speed from 300 to 50 ft AGL, touchdown G in the 4 s either side of touchdown
      let f0 = null, f1 = null; for (let k = Math.max(lo, b - 240); k <= b; k++) { const h = agl(k); if (f0 == null && h < 300) f0 = k; if (h < 50) { f1 = k; break; } }
      const fin_ = f0 != null && f1 != null && f1 - f0 >= 5 ? Math.round(median(ias.slice(f0, f1 + 1))) : null;
      let td = -Infinity; for (let k = Math.max(lo, b - 25); k <= Math.min(hi, b + 4); k++) if (nz[k] > td) td = nz[k];
      const tk = median(trk.slice(Math.max(lo, b - 20), b)), w = comp(windAt(Math.max(lo, b - 150), b), rwyHdg(apt1, tk));
      // a go-around isn't a landing: these legs end on the ground (IAS under 40 kt)
      ops.landings.push({ t: leg.t1, apt: apt1, rwy: leg.toRwy, finalIas: fin_, tdG: fin(td) ? rnd(td + 1, 2) : null, wind: w });
    }
  }

  // ---------- autopilot limits, raw-data ILS, prop on approaches ----------
  const afcs = C.AfcsOn || [], np1 = ops.engines[0] ? C[`${ops.engines[0].id} NP`] : [];
  const appr = r.found.filter(x => x.kind === 'approach');
  const inAppr = i => appr.some(x => i >= x.i0 - 30 && i <= x.low + 30);
  // height above the runway: the logged altitude can be off by tens of feet (altimeter setting), so near a takeoff or landing
  // it is corrected by what the altimeter read on that runway
  const gndRead = air.map(([a0, b0]) => ({ a0, b0, off0: median(alt.slice(Math.max(lo, a0 - 20), a0)) - (APPROACH_DB.airports[aptOf(a0)]?.elev ?? NaN),
    off1: median(alt.slice(b0 + 5, Math.min(hi, b0 + 40))) - (APPROACH_DB.airports[aptOf(b0)]?.elev ?? NaN) }));
  const hgt = i => { const g = gndRead.find(x => i >= x.a0 && i <= x.b0); if (!g) return agl(i); const off = i - g.a0 < g.b0 - i ? g.off0 : g.off1; return agl(i) - (fin(off) && Math.abs(off) < 300 ? off : 0); };
  for (const [a, b] of runs(lo, hi, i => afcs[i] === 1 && airborne(i) && hgt(i) < (inAppr(i) ? L.ap.approachMinAgl : L.ap.otherMinAgl) && hgt(i) > -50, 2)) {
    if (b - a < 2) continue;
    let low = a; for (let k = a; k <= b; k++) if (hgt(k) < hgt(low)) low = k;
    const dep = air.some(([a0]) => a > a0 && a - a0 < 300 && hgt(b) > hgt(a));   // climbing out after a takeoff: engaged too early
    ops.ap.push({ t0: T[a], s: b - a + 1, agl: Math.max(0, Math.round(hgt(dep ? a : low) / 10) * 10), limit: inAppr(a) ? L.ap.approachMinAgl : L.ap.otherMinAgl, approach: inAppr(a), departure: dep && !inAppr(a) });
  }
  for (const x of appr) {
    if (L.ap.rawIlsMinAgl && x.ils && x.apOff != null && !x.fdAfter && x.lowAgl < L.ap.rawIlsMinAgl)
      ops.ap.push({ t0: x.t1, rawIls: true, agl: x.lowAgl, limit: L.ap.rawIlsMinAgl, name: x.name });
    const seg = np1.slice(x.f0, x.low + 1).filter(fin);
    if (L.np.approach && seg.length > 10) { const m = median(seg); if (m < L.np.approach - 40) ops.prop.push({ t0: x.t0, apt: x.apt, np: Math.round(m), need: L.np.approach }); }
    if (L.np.coupledIlsAvoid && x.ils && x.coupled && seg.length > 10) { const m = median(seg); if (m >= L.np.coupledIlsAvoid[0] && m <= L.np.coupledIlsAvoid[1]) ops.prop.push({ t0: x.t0, apt: x.apt, np: Math.round(m), avoid: L.np.coupledIlsAvoid }); }
    // Caravan SOP: approach flaps, prop 1900 and ~1,200–1,300 ft-lb for 120 KIAS on the intermediate segment (2 min before the final descent)
    if (/^C208/.test(L.key)) {
      const s0 = Math.max(lo, x.f0 - 150), s1 = Math.max(s0, x.f0 - 15);
      const q = ops.engines[0]?.tq || [], iasM = median(ias.slice(s0, s1)), npM = median(np1.slice(s0, s1)), tqM = median(q.slice(s0, s1));
      // when the prop first went to 1900 (and stayed) before the final descent, and how far out that was
      let cfg = null; for (let k = x.f0; k > Math.max(lo, x.f0 - 900); k--) { if (np1[k] >= 1860) cfg = k; else break; }
      let nm = 0; if (cfg != null) for (let k = cfg + 1; k <= x.f0; k++) nm += (C.GndSpd[k] || 0) / 3600;
      x.sop = { ias: Math.round(iasM), np: Math.round(npM), torque: Math.round(tqM), cfgNm: cfg != null ? rnd(nm, 1) : null, cfgMin: cfg != null ? rnd((T[x.f0] - T[cfg]) / 60000, 1) : null };
    }
    // flight director following while hand flown on the FD
    if (x.apOff != null && x.fdAfter && C.RollC) { const d = []; for (let k = x.apOff; k <= x.low; k++) if (fin(C.RollC[k]) && fin(C.Roll[k])) d.push(Math.abs(C.Roll[k] - C.RollC[k])); if (d.length > 20) x.fdFollow = rnd(median(d), 1); }
    // which navaid was tuned (VOR approaches)
    if (x.nav === 'VOR' && C.NAV1) { const v = vorOnFreq(median(C.NAV1.slice(x.f0, x.low + 1)), { lat: C.Latitude[x.low], lon: C.Longitude[x.low] }); if (v && v.d < 40) x.navaid = v.id; }
    // GPS approach: LPV available (vertical alert limit set) and integrity before the FAF
    if (x.nav === 'GPS') { const val = (C.VAL || []).slice(x.f0, x.low).filter(fin); x.lpvAvail = val.length > 5; const bad = runs(x.f0, x.low, k => fin(C.HPLwas?.[k]) && fin(C.HAL?.[k]) && C.HPLwas[k] > C.HAL[k]); if (bad.length) x.integrity = 'lost'; }
  }

  // ---------- coordination (the ball) and G in maneuvers ----------
  const lat = C.LatAc || [];
  for (const x of r.found.filter(y => /steepTurn|slowFlight|stall|powerLoss/.test(y.kind))) {
    const m = measure(S, x.i0, x.i1, k => smooth(lat, k, 2), 0.05);
    let g = 0; for (let k = x.i0; k <= x.i1; k++) if (fin(nz[k])) g = Math.max(g, nz[k] + 1);
    x.ball = { max: rnd(m.max, 2), out: m.out, longest: m.longest }; x.gMax = rnd(g, 2);
    if (x.kind === 'steepTurn' && fin(ias[x.i0]) && ias[x.i0] > L.va) x.overVa = Math.round(ias[x.i0]);
  }

  // ---------- fuel balance (wings level, 1-minute median) ----------
  const fl = C.FQtyL, fr = C.FQtyR;
  if (fl && fr) {
    const lbPer = /lb/i.test(S.units?.FQtyL || '') ? 1 : LB_PER_GAL;
    const lvl = i => airborne(i) && Math.abs(C.Roll[i]) < 5 && Math.abs(lat[i] || 0) < 0.03;
    const imb = []; for (let i = lo; i <= hi; i += 10) { const w = []; for (let k = Math.max(lo, i - 30); k <= Math.min(hi, i + 30); k++) if (lvl(k) && fin(fl[k]) && fin(fr[k])) w.push((fl[k] - fr[k]) * lbPer); imb.push({ i, v: w.length > 30 ? median(w) : NaN }); }
    const over = []; let cur = null;
    for (const p of imb) { if (fin(p.v) && Math.abs(p.v) > L.fuelImbalanceLb) { if (!cur) { cur = { i0: p.i, i1: p.i, max: 0, heavy: p.v > 0 ? 'left' : 'right' }; over.push(cur); } cur.i1 = p.i; cur.max = Math.max(cur.max, Math.abs(p.v)); } else if (fin(p.v)) cur = null; }
    ops.fuel = { over: over.filter(o => o.i1 - o.i0 >= 300).map(o => ({ t0: T[o.i0], t1: T[o.i1], min: Math.round((o.i1 - o.i0) / 60), max: Math.round(o.max), heavy: o.heavy, fixed: imb.some(p => p.i > o.i1 && fin(p.v) && Math.abs(p.v) < L.fuelImbalanceLb * 0.5) })),
      startGal: fin(fl[lo]) ? Math.round(fl[lo] + fr[lo]) : null, endGal: fin(fl[hi]) ? Math.round(fl[hi] + fr[hi]) : null };
  }

  // ---------- generator failures: battery discharging in flight with bus volts down ----------
  const amp = C.amp1 || [], volt = C.volt1 || [];
  for (const [a, b] of runs(lo, hi, i => airborne(i) && amp[i] < -5 && volt[i] < 26.5, 3)) if (b - a >= 15) ops.gen.push({ t0: T[a], t1: T[b], s: b - a + 1, minVolt: rnd(Math.min(...volt.slice(a, b + 1).filter(fin)), 1) });

  // ---------- GPS ----------
  for (const [a, b] of runs(lo, hi, i => airborne(i) && /NoSoln/i.test(C.GPSfix?.[i] || ''), 3)) if (b - a >= 10) ops.gps.push({ t0: T[a], s: b - a + 1 });
  return ops;
}

/* ---------------------------- speeds flown on emergency procedures ---------------------------- */
const EP_TARGET = [
  [/immediately after takeoff/i, L => L.speeds.efato ? { range: L.speeds.efato, say: `${L.speeds.efato[0]}–${L.speeds.efato[1]} KIAS` } : null],
  [/engine failure|flameout|idle roll ?back|without engine power/i, L => L.twin ? { min: L.speeds.vsse, target: L.speeds.vyse, say: `blue line (${L.speeds.vyse} KIAS)`, vmca: L.speeds.vmca }
    : { twoPhase: true, initial: L.speeds.epInitial, target: L.speeds.glide, say: `best glide (${L.speeds.glide} KIAS at ${comma(L.w)} lb)` }],
  [/precautionary/i, L => L.speeds.precautionary ? { range: L.speeds.precautionary, say: `${L.speeds.precautionary[0]}–${L.speeds.precautionary[1]} KIAS` } : null],
];
export function epTarget(name, L) { for (const [rx, f] of EP_TARGET) if (rx.test(name || '')) return f(L); return null; }

/** How the speed was flown from i0 to i1 against a target (±5 kt) or a range. */
export function speedFlown(S, i0, i1, tg) {
  const ias = S.cols.IAS; const lo = tg.range ? tg.range[0] : tg.target - 5, hi = tg.range ? tg.range[1] : tg.target + 5;
  let cap = null, inn = 0, n = 0; const v = [];
  for (let k = i0; k <= i1; k++) { const s = smooth(ias, k, 2); if (!fin(s)) continue; n++; v.push(s); const ok = s >= lo && s <= hi; if (ok) inn++;
    if (cap == null && ok) { let st = 0; for (let m = k; m <= Math.min(i1, k + 5); m++) if (smooth(ias, m, 2) >= lo - 1 && smooth(ias, m, 2) <= hi + 1) st++; if (st >= 5) cap = k; } }
  if (n < 10) return null;
  const est = cap == null ? v : v.slice(cap - i0);
  return { capS: cap == null ? null : cap - i0, med: Math.round(median(est)), pct: Math.round(inn / n * 100), min: Math.round(Math.min(...v)), max: Math.round(Math.max(...v)), lo, hi };
}

/* ------------------------------- suggestions from ops ------------------------------- */
export function suggestOps(r, S, f, ops, L, addEntry, E) {
  const out = []; let n = 0; const id = () => `o${n++}`;
  if (!L) return out;
  const C = S.cols, T = S.t;
  const idxAt = t => { let a = 0, b = T.length - 1; while (a < b) { const m = (a + b) >> 1; if (T[m] < t) a = m + 1; else b = m; } return a; };
  // notes go on the entry object itself (indices shift when new entries are inserted first)
  const noteOn = (ent, note) => () => { (ent.e.notes ??= []).push({ ...note, src: 'g1000' }); };

  // block time, fuel
  const info = [];
  if (ops.block) info.push(`Engine running ${fmtT(ops.block.start)}${ops.block.startSeen ? ' (start)' : ' (first engine data; the start itself isn\'t logged)'} → ${fmtT(ops.block.stop)}${ops.block.stopSeen ? ' (shutdown)' : ' (end of log)'}: ${rnd((ops.block.stop - ops.block.start) / 3600000, 1)} h`);
  if (ops.fuelGal) info.push(`Fuel burned ${Math.round(ops.fuelGal)} gal (${comma(ops.fuelGal * LB_PER_GAL)} lb) from fuel flow${ops.fuel?.startGal ? `; gauges ${ops.fuel.startGal} → ${ops.fuel.endGal} gal` : ''}`);
  for (const e of ops.engines) for (const s of e.starts) info.push(`${ops.engines.length > 1 ? e.id + ' ' : ''}Start ${fmtT(s.t)}: peak ITT ${s.peakItt} °C (limit ${L.itt.start[0]}), ${s.toIdle} s to idle`);
  for (const e of ops.engines) { const p = e.peaks; if (p.torque) info.push(`${ops.engines.length > 1 ? e.id + ' ' : ''}Peaks in flight: torque ${L.torque.unit === '%' ? rnd(p.torque.v, 1) + '%' : comma(p.torque.v) + ' ft-lb'}, ITT ${Math.round(p.itt?.v)} °C, Ng ${rnd(p.ng?.v, 1)}%, prop ${Math.round(p.np?.v)} rpm`); }
  for (const t of ops.takeoffs) info.push(`Takeoff ${t.apt}${t.rwy ? ` RWY ${t.rwy}` : ''} ${fmtT(t.t)}: ${t.da != null ? `density altitude ${comma(t.da)} ft (OAT ${t.oat} °C, ${t.baro}")` : ''}${t.wind ? `, wind ${String(t.wind.dir).padStart(3, '0')}° at ${t.wind.spd} kt` : ''}${t.climbIas ? `, climbed at ${t.climbIas} KIAS${L.speeds.cruiseClimb ? ` (cruise climb ${L.speeds.cruiseClimb.join('–')})` : ''}` : ''}`);
  for (const l of ops.landings) info.push(`Landing ${l.apt}${l.rwy ? ` RWY ${l.rwy}` : ''} ${fmtT(l.t)}: ${l.finalIas ? `${l.finalIas} KIAS from 300 to 50 ft` : ''}${l.tdG ? `, touchdown ${l.tdG} G ${touchdownGrade(l.tdG, L).icon} ${touchdownGrade(l.tdG, L).name}` : ''}${l.wind ? `, ${l.wind.cross} kt ${l.wind.from} crosswind` : ''}`);
  if (info.length) out.push({ id: id(), group: 'ops', info: true, label: 'Engine, fuel, takeoffs and landings', detail: info.join('\n') });

  // limits: exceedances (on) and transients within allowance (info)
  for (const x of ops.limits) {
    const eng = x.eng && ops.engines.length > 1 ? `${x.eng} ` : '';
    const val = `${x.unit === 'ft-lb' ? comma(x.top) : x.top}${x.unit === '%' || x.unit === 'G' ? x.unit === '%' ? '%' : ' G' : ' ' + x.unit}`;
    if (x.ok) continue;   // transients inside their allowance: one summary line per engine and parameter, below
    const text = x.what === 'G' ? `The airplane reached ${x.top} G at ${fmtT(x.t0)}, beyond the ${x.limit} G limit.`
      : x.timed ? `${eng}ITT stayed above ${x.limit} °C for ${Math.round(x.s / 60)} minutes (peak ${x.top} °C); the manual limits that band to ${L.itt.takeoffTimed[1] / 60} minutes.`
      : `${eng}${x.what} reached ${val} for ${x.s} seconds at ${fmtT(x.t0)}, beyond the ${x.limit} ${x.unit} limit.`;
    out.push({ id: id(), group: 'ops', on: true, label: `Exceedance: ${eng}${x.what} ${val}, ${x.s} s`, detail: `Narrative: "${text} This must be written up and reported to maintenance."`,
      apply: ff => { const t = { t: x.t0 }; const ent = E.filter(y => y.e.t <= x.t0).at(-1) || E[0]; if (ent) noteOn(ent, { kind: 'detail', text: `${text} This must be written up and reported to maintenance.` })(ff); } });
  }

  const tg = {}; for (const x of ops.limits.filter(y => y.ok)) (tg[`${x.eng || ''}|${x.what}`] ??= []).push(x);
  for (const [k, xs] of Object.entries(tg)) {
    const x0 = xs[0], eng = x0.eng && ops.engines.length > 1 ? `${x0.eng} ` : '', top = Math.max(...xs.map(x => x.top)), longest = Math.max(...xs.map(x => x.s));
    const val = v => `${x0.unit === 'ft-lb' ? comma(v) : v}${x0.unit === '%' ? '%' : x0.unit === 'G' ? ' G' : ' ' + x0.unit}`;
    out.push({ id: id(), group: 'ops', info: true, label: `${eng}${x0.what} briefly over ${x0.limit}${x0.unit === '%' ? '%' : ' ' + x0.unit}: up to ${val(top)}${xs.length > 1 ? `, ${xs.length} times` : ''}, longest ${longest} s`,
      detail: `inside the transient allowance (${x0.allow ? `${x0.allow[0]} for ${x0.allow[1]} s` : x0.flapsNote ? 'flaps-up limit' : ''}) — no exceedance; first at ${fmtT(x0.t0)}` });
  }
  // autopilot below its minimum altitude, raw-data ILS below 400 ft
  for (const a of ops.ap) {
    const text = a.rawIls ? `Below ${a.limit} ft AGL an ILS must be flown on the flight director or the autopilot; you continued on raw data.`
      : a.departure ? `You engaged the autopilot at ${a.agl} ft AGL after takeoff; it may not be engaged below ${a.limit} ft AGL.`
      : `The autopilot was still engaged at about ${a.agl} ft AGL${a.approach ? ' on the approach' : ''}; it must be off by ${a.limit} ft AGL${a.approach ? ' on approaches' : ''}.`;
    const ent = E.filter(y => y.e.t <= a.t0 + 60000).at(-1);
    out.push({ id: id(), group: 'ops', on: true, label: a.rawIls ? `ILS on raw data below ${a.limit} ft AGL (needs FD or AP)` : a.departure ? `Autopilot engaged at ${a.agl} ft AGL after takeoff` : `Autopilot on at about ${a.agl} ft AGL (${fmtT(a.t0)})`, detail: `Narrative: "${text}"`, apply: ent ? noteOn(ent, { kind: 'detail', text }) : () => {} });
  }
  for (const p of ops.prop) {
    const text = p.avoid ? `On the coupled ILS the props were at ${p.np} rpm, inside the ${p.avoid[0]}–${p.avoid[1]} rpm range the AFM says to avoid.` : `The prop was at ${p.np} rpm on the approach; it must be set to ${p.need} rpm for all instrument approaches.`;
    const ent = E.find(y => y.e.type === 'approach' && Math.abs(y.e.t - p.t0) < 900000) || E.filter(y => y.e.t <= p.t0).at(-1);
    out.push({ id: id(), group: 'ops', on: true, label: p.avoid ? `Props ${p.np} rpm on coupled ILS` : `Prop ${p.np} rpm on the approach`, detail: `Narrative: "${text}"`, apply: ent ? noteOn(ent, { kind: 'work', text: p.avoid ? 'prop RPM on coupled ILS approaches' : `setting the prop to ${p.need} rpm before every instrument approach` }) : () => {} });
  }

  // emergency procedure speeds: each EP you tapped that has a target speed
  for (const ep of E.filter(y => y.e.type === 'ep')) {
    const tg = epTarget(ep.e.name, L); if (!tg) continue;
    const pl = r.found.find(x => x.kind === 'powerLoss' && x.t0 <= ep.e.t + 30000 && ep.e.t - x.t0 < 240000);
    const i0 = pl ? pl.i0 + 5 : idxAt(ep.e.t - 60000), i1 = pl ? pl.i1 : idxAt(ep.e.t + 60000);
    if (tg.twoPhase) {
      // department procedure: 95 KIAS for the memory items (power idle, ignition on — treat it as an idle roll back),
      // then best glide once the failure is confirmed
      const ias = C.IAS; const ini = speedFlown(S, i0, Math.min(i1, i0 + 60), { target: tg.initial });
      let tr = null; for (let k = i0 + 5; k <= i1 - 15; k++) { let ok = 0; for (let m = k; m < k + 15; m++) if (Math.abs(smooth(ias, m, 2) - tg.target) <= 5) ok++; if (ok >= 13) { tr = k; break; } }
      const gl = speedFlown(S, tr ?? Math.round((i0 + i1) / 2), i1, { target: tg.target });
      if (!ini || !gl) continue;
      const iniOk = ini.capS != null && ini.capS <= 45, glOk = (tr != null && gl.pct >= 70) || Math.abs(gl.med - tg.target) <= 5;
      const secs = n => n <= 2 ? 'right away' : `within ${n} seconds`;
      const parts = [];
      parts.push(iniOk ? `You set ${tg.initial} KIAS for the memory items ${secs(ini.capS)}` : `For the memory items the speed should go to ${tg.initial} KIAS; it ${ini.capS == null ? `stayed around ${ini.med} KIAS for the first minute` : `took ${ini.capS} seconds to get there`}`);
      parts.push(glOk ? `then transitioned to best glide (${tg.target} KIAS)${tr != null ? ` about ${Math.round((T[tr] - T[i0]) / 1000)} seconds in` : ''} and held ${gl.med} KIAS` : tr == null ? `but never slowed to best glide (${tg.target} KIAS) once the failure was confirmed; you stayed around ${gl.med} KIAS` : `then slowed toward best glide (${tg.target} KIAS) but held only ${gl.pct}% of the time (${gl.med} KIAS average)`);
      const text = parts.join(iniOk ? ', ' : '. You ').replace('. You then', '. You then').replace(/\. You but /, '. You ') + '.';
      out.push({ id: id(), group: 'ops', on: true, label: `${ep.e.name.replace(/^an? /, '')}: ${ini.med} then ${gl.med} KIAS (${tg.initial} → ${tg.target})`, detail: `memory items: ${ini.capS != null ? `on ${tg.initial} after ${ini.capS} s` : `never on ${tg.initial}`}; best glide ${tr != null ? `from ${Math.round((T[tr] - T[i0]) / 1000)} s, ${gl.pct}% on speed` : 'not reached'}; range ${Math.min(ini.min, gl.min)}–${Math.max(ini.max, gl.max)} KIAS\nNarrative: "${text}"`,
        apply: noteOn(ep, { kind: 'detail', text }) });
      continue;
    }
    const m = speedFlown(S, i0, i1, tg); if (!m) continue;
    const good = m.pct >= 70 && m.med >= m.lo && m.med <= m.hi;
    const cut = pl && tg.min && fin(C.IAS[pl.i0]) && C.IAS[pl.i0] < tg.min ? Math.round(C.IAS[pl.i0]) : null;
    const belowVmc = tg.vmca && m.min < tg.vmca;
    const sayT = tg.glide ? `best glide (${L.speeds.glide} KIAS)` : tg.say;
    const off = m.med > m.hi ? 'fast' : m.med < m.lo ? 'slow' : null;
    let text = good ? `You established ${sayT} ${m.capS != null ? `within ${m.capS} seconds ` : ''}and held ${m.med} KIAS${m.pct >= 90 ? ' steadily' : ''}.`
      : off ? `Your airspeed averaged ${m.med} KIAS, ${off} for ${sayT}${m.capS == null ? ', and never settled on it' : ''}; ${off === 'fast' && tg.glide ? 'extra speed costs glide distance' : 'fly the published speed'}.`
      : `Your airspeed wandered between ${m.min} and ${m.max} KIAS instead of settling on ${sayT}; trim for the speed once it is set.`;
    if (cut) text += ` The engine was cut at ${cut} KIAS, below Vsse (${tg.min} KIAS).`;
    if (belowVmc) text += ` Airspeed dropped to ${m.min} KIAS, below Vmca (${tg.vmca} KIAS).`;
    out.push({ id: id(), group: 'ops', on: true, label: `${ep.e.name.replace(/^an? /, '')}: ${m.med} KIAS (target ${m.lo + (tg.range ? 0 : 5)}${tg.range ? '–' + m.hi : ''})`, detail: `${m.pct}% of the time on speed${m.capS != null ? `, on speed after ${m.capS} s` : ''}; range ${m.min}–${m.max} KIAS\nNarrative: "${text}"`,
      apply: noteOn(ep, { kind: good && !cut && !belowVmc ? 'detail' : 'detail', text }) });
  }

  // Caravan approach SOP on the intermediate segment
  for (const x of r.found.filter(y => y.kind === 'approach' && y.sop)) {
    const sp = x.sop, bad = [];
    if (sp.np < CARAVAN_APPROACH_SOP.np - 40) bad.push(`the prop at ${sp.np} rpm instead of 1900`);
    if (Math.abs(sp.ias - CARAVAN_APPROACH_SOP.ias) > 10) bad.push(`${sp.ias} KIAS instead of about ${CARAVAN_APPROACH_SOP.ias}`);
    const ent = E.find(y => y.e.type === 'approach' && Math.abs(y.e.t - x.t0) < 900000);
    const det = `intermediate segment (2 min before the final descent): ${sp.ias} KIAS, prop ${sp.np}, torque ${comma(sp.torque)} ft-lb (SOP ${CARAVAN_APPROACH_SOP.ias} KIAS, 1900, ${CARAVAN_APPROACH_SOP.torque.join('–')})${sp.cfgNm != null ? `; prop at 1900 from ${sp.cfgNm} NM (${sp.cfgMin} min) before the final descent` : ''}`;
    if (!bad.length) out.push({ id: id(), group: 'ops', info: true, label: `${x.name || x.nav + ' approach'} ${x.apt || ''}: configured per SOP`, detail: det });
    else { const text = `On the intermediate segment you had ${bad.join(' and ')}; configure about 5 NM from the IAF (or on a 5 NM base on vectors) with approach flaps, prop 1900 and about 1,200–1,300 ft-lb for 120 KIAS.`;
      out.push({ id: id(), group: 'ops', on: true, label: `${x.name || x.nav + ' approach'} ${x.apt || ''}: not configured per SOP`, detail: `${det}\nNarrative: "${text}"`, apply: ent ? noteOn(ent, { kind: 'detail', text }) : () => {} }); }
  }
  // normal procedure speeds: final approach by the flap setting you tapped (full flaps unless a no flap / partial flap landing was logged)
  for (const l of ops.landings.filter(x => x.finalIas)) {
    const ent = E.filter(y => (y.e.type === 'pattern' || y.e.type === 'landing') && Math.abs(y.e.t - l.t) < 300000).sort((p, q) => Math.abs(p.e.t - l.t) - Math.abs(q.e.t - l.t))[0];
    const items = JSON.stringify(ent?.e.items || ent?.e.kind || '');
    let app, cfg;
    if (/no flap/i.test(items)) { app = L.speeds.approachUp; cfg = 'flaps up'; }
    else if (/flaps (10|20)|TO\/APR flap/i.test(items)) { app = null; cfg = items.match(/flaps (10|20)|TO\/APR/i)[0]; }
    else if (/short field landing/i.test(items) && L.speeds.shortField) { app = [L.speeds.shortField - 3, L.speeds.shortField + 3]; cfg = 'short field, full flaps'; }
    else if (/power off 180/i.test(items)) { app = null; cfg = 'power off 180'; }
    else { app = L.speeds.approachFull || (L.speeds.approach ? [L.speeds.approach - 5, L.speeds.approach + 5] : null); cfg = L.twin ? 'approach speed' : 'full flaps'; }
    if (!app) { if (cfg) l.cfg = cfg; continue; }   // no published target for partial flaps: shown in the information line only
    if (!(l.finalIas > app[1] + 5 || l.finalIas < app[0] - 3)) continue;
    const text = `On short final at ${l.apt} you were at ${l.finalIas} KIAS; the target (${cfg}) is ${app[0]}–${app[1]} KIAS.`;
    out.push({ id: id(), group: 'ops', on: true, label: `Final approach ${l.apt}: ${l.finalIas} KIAS (${cfg} ${app[0]}–${app[1]})`, detail: `300 to 50 ft AGL\nNarrative: "${text}"`, apply: ent ? noteOn(ent, { kind: 'detail', text }) : () => {} });
  }
  // touchdown smoothness (optional narrative line, off by default)
  for (const l of ops.landings.filter(x => fin(x.tdG))) {
    const ent = E.filter(y => (y.e.type === 'pattern' || y.e.type === 'landing' || y.e.type === 'approachEnd') && Math.abs(y.e.t - l.t) < 300000).sort((p, q) => Math.abs(p.e.t - l.t) - Math.abs(q.e.t - l.t))[0]; if (!ent) continue;
    const g = touchdownGrade(l.tdG, L), text = `The landing at ${l.apt}${l.rwy ? ` on RWY ${l.rwy}` : ''} was ${g.say} (${l.tdG} G).`;
    out.push({ id: id(), group: 'ops', on: g.name === 'Maintenance', label: `Touchdown ${l.apt}${l.rwy ? ` RWY ${l.rwy}` : ''}: ${l.tdG} G ${g.icon} ${g.name}`, detail: `peak G at touchdown as the G1000 logs it (once a second)\nNarrative: "${text}"`, apply: noteOn(ent, { kind: 'detail', text }) });
  }
  // crosswind landings worth mentioning
  for (const l of ops.landings.filter(x => x.wind && x.wind.cross >= 8)) {
    const ent = E.find(y => (y.e.type === 'pattern' || y.e.type === 'landing') && Math.abs(y.e.t - l.t) < 300000); if (!ent) continue;
    const text = `The landing was in a ${l.wind.cross} knot ${l.wind.from} crosswind${l.wind.cross > L.crosswind ? `, above the ${L.crosswind} knot demonstrated crosswind` : ''}.`;
    out.push({ id: id(), group: 'ops', on: true, label: `Crosswind ${l.apt}${l.rwy ? ` RWY ${l.rwy}` : ''}: ${l.wind.cross} kt from the ${l.wind.from}`, detail: `wind ${String(l.wind.dir).padStart(3, '0')}° true at ${l.wind.spd} kt (G1000 computed, last 2½ min)\nNarrative: "${text}"`, apply: noteOn(ent, { kind: 'detail', text }) });
  }
  // altimeter not set on the takeoff roll
  for (const t of ops.takeoffs.filter(x => x.altErr != null && Math.abs(x.altErr) > 75)) {
    const ent = E.find(y => y.e.type === 'depart' && Math.abs(y.e.t - t.t) < 300000);
    const text = `On the takeoff roll at ${t.apt} the altimeter read ${Math.abs(t.altErr)} ft ${t.altErr > 0 ? 'high' : 'low'} (field elevation ${t.elev} ft); set and cross-check the altimeters before takeoff.`;
    out.push({ id: id(), group: 'ops', on: true, label: `Altimeter ${Math.abs(t.altErr)} ft ${t.altErr > 0 ? 'high' : 'low'} at ${t.apt} takeoff`, detail: `Narrative: "${text}"`, apply: ent ? noteOn(ent, { kind: 'detail', text }) : () => {} });
  }
  // fuel imbalance held beyond the limit
  for (const o of ops.fuel?.over || []) out.push({ id: id(), group: 'ops', on: true, label: `Fuel imbalance ${o.max} lb (${o.heavy} heavy) for ${o.min} min`, detail: `wings-level readings, 1-minute median; limit ${L.fuelImbalanceLb} lb; ${o.fixed ? 'balanced again later' : 'not corrected before the end of the log'}`,
    apply: ff => { const ent = E.filter(y => y.e.t <= o.t1).at(-1); if (ent) noteOn(ent, { kind: o.fixed ? 'detail' : 'work', text: o.fixed ? `The fuel imbalance reached ${o.max} lb (limit ${L.fuelImbalanceLb} lb) before you balanced it; monitor fuel balance in cruise.` : 'monitoring and correcting fuel imbalance' })(ff); } });
  // generator failures found in the data (simulated or real)
  for (const g of ops.gen) { const ep = E.find(y => y.e.type === 'ep' && Math.abs(y.e.t - g.t0) < 300000);
    out.push({ id: id(), group: 'ops', info: true, label: `Generator off ${fmtT(g.t0)} for ${Math.round(g.s / 60 * 10) / 10} min`, detail: `battery discharging, bus down to ${g.minVolt} V${ep ? ` (your log: ${ep.e.name})` : ' — not in your log'}` }); }
  for (const g of ops.gps) out.push({ id: id(), group: 'ops', info: true, label: `GPS lost its position ${fmtT(g.t0)} for ${g.s} s`, detail: 'no GPS solution in flight' });

  // maneuvers: coordination, G, entry above Va
  for (const x of r.found.filter(y => y.ball && /steepTurn|slowFlight|stall/.test(y.kind))) {
    const ent = E.find(y => /steep turn|slow flight|stall/i.test(JSON.stringify(y.e.items || y.e.name || '')) && Math.abs(y.e.t - x.t0) < 600000);
    const name = { steepTurn: `the ${x.dir} steep turn`, slowFlight: 'slow flight', stall: 'the stall' }[x.kind];
    const bad = x.ball.longest >= 5;
    if (bad && ent) out.push({ id: id(), group: 'ops', on: true, label: `Coordination in ${name} (${fmtT(x.t0)})`, detail: `lateral G up to ${x.ball.max} (ball out of center about ${x.ball.out} s)${x.gMax ? `; ${x.gMax} G` : ''}\nNarrative: "During ${name} the ball was out of center for ${x.ball.longest} seconds; keep the turn coordinated with rudder."`,
      apply: noteOn(ent, { kind: 'detail', text: `During ${name} the ball was out of center for ${x.ball.longest} seconds; keep the turn coordinated with rudder.` }) });
    if (x.overVa && ent) out.push({ id: id(), group: 'ops', on: true, label: `Steep turn entered at ${x.overVa} KIAS (Va ${L.va})`, detail: `Va at ${comma(L.w)} lb`, apply: noteOn(ent, { kind: 'detail', text: `You entered the ${x.dir} steep turn at ${x.overVa} KIAS, above maneuvering speed (${L.va} KIAS at this weight).` }) });
  }
  return out;
}
