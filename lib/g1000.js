// Garmin G1000 / G1000 NXi flight data logs (the CSV files on the MFD's top SD card).
// Reads the logs, finds what was flown (takeoffs, landings, approaches, steep turns, slow flight, stalls, holds,
// simulated power losses, autopilot failures) and measures each maneuver against the ACS (lib/acs.js).
// Everything here only suggests; the review sheet in app.js lets the instructor accept or skip each item.
import { APPROACH_DB } from './approaches.js';
import { nearestAirports, distNM, placeFor, runwayFor } from './gps.js';
import { ACS, rate, worst } from './acs.js';

const STR = new Set(['Lcl Date', 'Lcl Time', 'UTCOfst', 'AtvWpt', 'HSIS', 'RollM', 'PitchM', 'GPSfix']);

/** Parse one log file's text. Returns null when it isn't a G1000 log. */
export function parseLog(text, name = '') {
  const lines = text.split(/\r?\n/);
  if (!/^#airframe_info/.test(lines[0] || '')) return null;
  const meta = {}; for (const m of lines[0].matchAll(/(\w+)="([^"]*)"/g)) meta[m[1]] = m[2];
  const hi = lines.findIndex((l, i) => i > 0 && !l.startsWith('#') && /Lcl Date/.test(l));
  if (hi < 0) return null;
  const hdr = lines[hi].split(',').map(s => s.trim());
  const ur = (lines[hi - 1] || '').startsWith('#') ? lines[hi - 1].replace(/^#/, '').split(',').map(s => s.trim()) : [];
  const units = Object.fromEntries(hdr.map((h, j) => [h, ur[j] || '']));
  const cols = {}; for (const h of hdr) cols[h] = [];
  const t = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const p = lines[i].split(','); if (p.length < hdr.length - 2) continue;
    const d = p[0].trim(), tm = p[1].trim(), off = p[2].trim();
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || !/^\d\d:\d\d:\d\d$/.test(tm)) continue;
    const [y, mo, da] = d.split('-').map(Number), [hh, mm, ss] = tm.split(':').map(Number);
    const om = /^([+-])(\d\d):(\d\d)$/.exec(off); const offMin = om ? (om[1] === '-' ? -1 : 1) * (Number(om[2]) * 60 + Number(om[3])) : 0;
    t.push(Date.UTC(y, mo - 1, da, hh, mm, ss) - offMin * 60000);
    for (let j = 0; j < hdr.length; j++) {
      const raw = (p[j] ?? '').trim();
      cols[hdr[j]].push(STR.has(hdr[j]) ? raw : raw === '' ? NaN : Number(raw));
    }
  }
  if (!t.length) return null;
  return { name, airframe: meta.airframe_name || '', systemId: meta.system_id || '', t, cols, units };
}

/** Join several logs (one per power-up) into one series, in time order. */
export function joinLogs(logs) {
  logs = logs.filter(Boolean).sort((a, b) => a.t[0] - b.t[0]);
  const keys = [...new Set(logs.flatMap(l => Object.keys(l.cols)))];
  const out = { names: logs.map(l => l.name), airframe: logs[0]?.airframe || '', units: Object.assign({}, ...logs.map(l => l.units || {})), t: [], cols: Object.fromEntries(keys.map(k => [k, []])) };
  for (const l of logs) {
    const n = l.t.length; out.t.push(...l.t);
    for (const k of keys) { const c = l.cols[k]; for (let i = 0; i < n; i++) out.cols[k].push(c ? c[i] : (STR.has(k) ? '' : NaN)); }
  }
  return out;
}

const wrap = d => ((d + 540) % 360) - 180;
const fin = x => typeof x === 'number' && !isNaN(x);
function median(a) { const b = a.filter(fin).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; }
/** 3-sample running median: takes out one-second sensor spikes before anything is measured. */
function smooth(a, i, w = 1) { const v = []; for (let k = i - w; k <= i + w; k++) if (fin(a[k])) v.push(a[k]); v.sort((x, y) => x - y); return v.length ? v[v.length >> 1] : NaN; }
const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`; };

/** Measure one parameter over i0..i1: deviation from ref (or a function), max and seconds outside tol. */
function measure(L, i0, i1, f, tol) {
  // longest: longest stretch outside tol; longestBig: longest stretch more than 50% beyond it
  let max = 0, out = 0, run = 0, longest = 0, runB = 0, longestBig = 0;
  for (let i = i0; i <= i1; i++) {
    const d = f(i); if (!fin(d)) continue;
    const a = Math.abs(d); if (a > max) max = a;
    if (a > tol) { out++; run++; longest = Math.max(longest, run); } else run = 0;
    if (a > tol * 1.5) { runB++; longestBig = Math.max(longestBig, runB); } else runB = 0;
  }
  return { max, out, longest, longestBig };
}

function grade(kind, m) {
  const P = ACS[kind].params; const res = {};
  for (const [k, v] of Object.entries(m)) if (P[k] && v) res[k] = { ...v, tol: P[k].tol, r: rate(v, P[k].tol) };
  return { params: res, result: worst(Object.values(res).map(x => x.r)) };
}

/** Find everything in the joined series. ctx.window = [t0, t1] limits the search to the flight. */
export function analyze(S, { window } = {}) {
  const C = S.cols, T = S.t, N = T.length;
  const lo = window ? Math.max(0, T.findIndex(x => x >= window[0])) : 0;
  let hi = window ? T.findIndex(x => x > window[1]) : -1; if (hi < 0) hi = N - 1;
  const lat = C.Latitude, lon = C.Longitude, alt = C.AltInd, ias = C.IAS, gs = C.GndSpd, roll = C.Roll, pitch = C.Pitch, hdg = C.HDG, trk = C.TRK;
  const pos = i => ({ lat: lat[i], lon: lon[i], alt: fin(C.AltMSL?.[i]) ? C.AltMSL[i] / 3.28084 : null, spd: fin(gs[i]) ? gs[i] / 1.94384 : null, trk: trk[i] });
  const ok = i => fin(lat[i]) && fin(lon[i]);
  // field elevation of the nearest airport, cached per ~5 NM cell
  const elevCache = new Map();
  const elev = i => { if (!ok(i)) return NaN; const key = `${lat[i].toFixed(1)},${lon[i].toFixed(1)}`; if (!elevCache.has(key)) { const n = nearestAirports({ lat: lat[i], lon: lon[i] }, a => a.elev != null, 1)[0]; elevCache.set(key, n ? APPROACH_DB.airports[n.id].elev : NaN); } return elevCache.get(key); };
  const agl = i => alt[i] - elev(i);
  const nearApt = i => ok(i) ? nearestAirports({ lat: lat[i], lon: lon[i] }, () => true, 1)[0] : null;
  const where = (i, kind) => ok(i) ? (placeFor(pos(i), kind)?.loc || null) : null;

  // ---- airborne periods (takeoff = IAS and ground speed through 55/45 kt for 10 s; landing = IAS below 40 kt for 5 s)
  const air = []; let state = false, run = 0, start = null;
  for (let i = lo; i <= hi; i++) {
    if (!state) { run = (ias[i] >= 55 && gs[i] >= 45) ? run + 1 : 0; if (run >= 10) { state = true; start = i - 9; run = 0; } }
    else { run = (fin(ias[i]) && ias[i] < 40) ? run + 1 : 0; if (run >= 5) { state = false; air.push([start, i - 4]); run = 0; } }
  }
  if (state) air.push([start, hi]);
  const airborne = i => air.some(([a, b]) => i >= a && i <= b);
  const legs = air.map(([a, b]) => {
    const ta = nearApt(a), la = nearApt(b);
    // runway from the track in the last seconds on the ground / first seconds after landing
    const toTrk = median(trk.slice(Math.max(lo, a - 5), a + 5)), ldTrk = median(trk.slice(b, b + 8));
    return { i0: a, i1: b, t0: T[a], t1: T[b], hours: (T[b] - T[a]) / 3600000,
      from: ta && ta.d < 2 ? ta.id : null, fromRwy: ta && ta.d < 2 ? runwayFor(ta.id, toTrk) : null,
      to: la && la.d < 2 ? la.id : null, toRwy: la && la.d < 2 ? runwayFor(la.id, ldTrk) : null };
  });

  const found = [];

  // ---- steep turns: bank ≥ 35° (allowing 3 s gaps) for ≥ 15 s, ≥ 270° of turn, above 1,000 ft AGL
  for (let i = lo; i <= hi; i++) {
    if (!(Math.abs(roll[i]) >= 35) || !airborne(i)) continue;
    let j = i, gap = 0; const dir = Math.sign(roll[i]);
    while (j + 1 <= hi && gap <= 3) { j++; if (Math.abs(roll[j]) >= 35 && Math.sign(roll[j]) === dir) gap = 0; else gap++; }
    j -= gap;
    let turn = 0; for (let k = i + 1; k <= j; k++) if (fin(hdg[k]) && fin(hdg[k - 1])) turn += wrap(hdg[k] - hdg[k - 1]);
    if (j - i >= 15 && Math.abs(turn) >= 270 && agl(i) > 1000) {
      // entry = where the roll-in started (bank through 10°); roll-out = bank back under 10°
      let e = i; while (e > lo && Math.abs(roll[e]) > 10 && i - e < 15) e--;
      let r = j; while (r < hi && Math.abs(roll[r]) > 10 && r - j < 15) r++;
      const eAlt = alt[e], eIas = ias[e], eHdg = hdg[e];
      turn = 0; for (let k = e + 1; k <= r; k++) if (fin(hdg[k]) && fin(hdg[k - 1])) turn += wrap(hdg[k] - hdg[k - 1]);
      const s0 = Math.min(i + 3, j), s1 = Math.max(j - 3, s0);
      const banks = []; for (let k = s0; k <= s1; k++) banks.push(Math.abs(smooth(roll, k)));
      const m = {
        alt: measure(S, e, r, k => smooth(alt, k) - eAlt, ACS.steepTurn.params.alt.tol),
        bank: measure(S, s0, s1, k => Math.abs(smooth(roll, k)) - 50, ACS.steepTurn.params.bank.tol),
        ias: measure(S, e, r, k => smooth(ias, k) - eIas, ACS.steepTurn.params.ias.tol),
        // a full 360 (or 720) should roll out on the entry heading
        rollout: (Math.abs(turn) >= 345 && Math.abs(turn) <= 380) || Math.abs(turn) >= 705 ? { max: Math.abs(wrap(hdg[r] - eHdg)), out: 0, longest: 0 } : null,
      };
      found.push({ kind: 'steepTurn', i0: e, i1: r, t0: T[e], t1: T[r], dir: dir < 0 ? 'left' : 'right', turn: Math.round(Math.abs(turn)),
        avgBank: Math.round(median(banks)), entryAlt: Math.round(eAlt), loc: where(e, 'airwork'), ...grade('steepTurn', m) });
      i = r;
    }
  }

  // ---- slow flight: ≥ 30 s below 85 KIAS, above 1,500 ft AGL, away from airports, not descending to land
  for (let i = lo; i <= hi; i++) {
    if (!(ias[i] < 85) || !airborne(i) || !(agl(i) > 1500) || (nearApt(i)?.d ?? 99) < 3) continue;
    let j = i; while (j + 1 <= hi && ias[j + 1] < 88 && airborne(j + 1)) j++;
    if (j - i >= 30) {
      const s0 = i + 5, s1 = j - 5;
      const refAlt = median(alt.slice(s0, s1)), refIas = median(ias.slice(s0, s1));
      // heading only judged on straight stretches (bank under 5°), against that stretch's own heading
      const straight = []; let a = null;
      for (let k = s0; k <= s1 + 1; k++) { const st = k <= s1 && Math.abs(roll[k]) < 5; if (st && a == null) a = k; if (!st && a != null) { if (k - a >= 10) straight.push([a, k - 1]); a = null; } }
      let hdgM = null;
      for (const [a0, a1] of straight) { const ref = hdg[a0 + 2]; const mm = measure(S, a0 + 2, a1, k => wrap(hdg[k] - ref), ACS.slowFlight.params.hdg.tol); if (!hdgM || mm.max > hdgM.max) hdgM = mm; }
      const minIas = Math.min(...ias.slice(s0, s1 + 1).filter(fin));
      // a stall is a slow-flight period that ends in a nose-down recovery (IAS rising ≥ 15 kt within 15 s, altitude lost)
      const after = Math.min(hi, j + 15); const stalled = fin(ias[after]) && ias[after] - ias[j] >= 15 && alt[j] - Math.min(...alt.slice(j, after + 1)) > 50;
      const m = { alt: measure(S, s0, s1, k => smooth(alt, k) - refAlt, ACS.slowFlight.params.alt.tol),
        hdg: hdgM, ias: measure(S, s0, s1, k => smooth(ias, k) - refIas, ACS.slowFlight.params.ias.tol) };
      found.push({ kind: 'slowFlight', i0: i, i1: j, t0: T[i], t1: T[j], minIas: Math.round(minIas), refIas: Math.round(refIas), loc: where(i, 'airwork'), ...grade('slowFlight', m) });
      if (stalled) {
        const lost = Math.round(alt[j] - Math.min(...alt.slice(j, after + 1)));
        const e = Math.max(i, j - 10); const ref = hdg[e];
        const hm = Math.abs(roll[j]) < 10 ? measure(S, e, after, k => wrap(hdg[k] - ref), ACS.stall.params.hdg.tol) : null;
        found.push({ kind: 'stall', i0: e, i1: after, t0: T[e], t1: T[after], altLost: lost, loc: where(e, 'airwork'), ...grade('stall', { hdg: hm }) });
      }
      i = j;
    }
  }

  // ---- approaches: final segment flown on a localizer / GPS approach course toward a runway
  const APPR_ROLL = /^(LOC|LOCa|GPSa|VAPP|BC|BCa|VORa)$/, APPR_PITCH = /^(GS|GP|GSa)$/;
  for (let i = lo; i <= hi; i++) {
    // modes, or (hand flown without the FD) descending toward the runway waypoint on the approach course with the CDI near center
    const onApp = k => APPR_ROLL.test(C.RollM?.[k] || '') || APPR_PITCH.test(C.PitchM?.[k] || '')
      || (/^RW/.test(C.AtvWpt?.[k] || '') && fin(C.HCDI?.[k]) && Math.abs(C.HCDI[k]) < 1 && C.VSpd?.[k] < -200 && fin(C.CRS?.[k]) && Math.abs(wrap(trk[k] - C.CRS[k])) < 30);
    if (!onApp(i) || !airborne(i)) continue;
    let j = i, gap = 0; while (j + 1 <= hi && gap <= 30 && airborne(j + 1)) { j++; gap = onApp(j) ? 0 : gap + 1; }
    j -= gap;
    if (j - i < 45) { i = j; continue; }
    // lowest point = minimums / missed approach point; anything after is the missed or the landing
    let low = i; for (let k = i; k <= j + 30 && k <= hi; k++) if (alt[k] < alt[low]) low = k;
    if (!(agl(low) < 1000)) { i = j; continue; }   // never got down to minimums: an enroute descent, not an approach
    const apt = nearApt(low); const landed = air.some(([, b]) => b >= low && b - low < 120);
    // the final approach segment: from glidepath/descent start (≤ 6 NM) to the lowest point
    let f0 = i; while (f0 < low && !(APPR_PITCH.test(C.PitchM?.[f0] || '') || (C.VSpd?.[f0] < -300 && (C.AtvWpt?.[f0] || '').startsWith('RW')))) f0++;
    if (low - f0 < 20) f0 = Math.max(i, low - 120);
    const precise = APPR_PITCH.test(C.PitchM?.slice(f0, low).find(x => /^(GS|GP)$/.test(x)) || '') || (C.VCDI || []).slice(f0, low).some(fin);
    const ils = (C.RollM || []).slice(i, low).some(x => /^LOC/.test(x)), gp = (C.PitchM || []).slice(f0, low).some(x => /^(GS|GP)$/.test(x));
    // who flew it: autopilot (AfcsOn 1), flight director without AP (FD modes active), or raw data (no modes)
    let apOff = null; for (let k = f0; k <= low; k++) if (C.AfcsOn?.[k] !== 1) { apOff = k; break; }
    const fdAfter = apOff != null && (C.RollM || []).slice(apOff + 5, low).filter(x => x && x !== 'NONE').length > (low - apOff - 5) / 2;
    const offAgl = apOff != null ? Math.round(agl(apOff) / 10) * 10 : null;
    const mode = apOff == null ? 'autopilot coupled' : apOff - f0 < 10 ? (fdAfter ? 'flight director guided' : 'hand flown raw data')
      : `autopilot coupled to ${offAgl} ft AGL, then hand flew it ${fdAfter ? 'on the flight director' : 'with raw data'}`;
    // graded only while hand flown: the AP's tracking isn't the pilot's
    // and only down to minimums (200 ft AGL at the lowest): below that the pilot is landing or going around
    let gEnd = low; for (let k = f0; k <= low; k++) if (agl(k) < 200) { gEnd = k; break; }
    const g0 = apOff != null && apOff < gEnd ? apOff : null;
    // airspeed: on an approach to a landing the pilot slows for landing once visual, so airspeed is held to ±10 kt only
    // down to 500 ft AGL, against the speed the pilot was holding while hand flying
    let sEnd = gEnd; if (landed && g0 != null) for (let k = g0; k <= gEnd; k++) if (agl(k) < 500) { sEnd = k; break; }
    const refIas = g0 != null && sEnd - g0 >= 15 ? median(ias.slice(g0, sEnd)) : NaN;
    const m = g0 == null ? {} : {
      lat: measure(S, g0, gEnd, k => C.HCDI?.[k], ACS.approach.params.lat.tol),
      vert: gp ? measure(S, g0, gEnd, k => C.VCDI?.[k], ACS.approach.params.vert.tol) : null,
      ias: fin(refIas) ? measure(S, g0, sEnd, k => smooth(ias, k) - refIas, ACS.approach.params.ias.tol) : null,
    };
    const crs = C.CRS?.[low];
    found.push({ kind: 'approach', i0: i, i1: j, t0: T[i], t1: T[low], apt: apt && apt.d < 12 ? apt.id : null, rwy: apt && apt.d < 12 ? runwayFor(apt.id, fin(crs) ? crs : trk[low]) : null,
      nav: ils ? (gp ? 'ILS' : 'LOC') : /GPS/.test(C.HSIS?.[low] || '') ? 'GPS' : 'VOR', precise: gp, lowAgl: Math.round(agl(low)), landed, mode,
      wpt: (C.AtvWpt || []).slice(Math.max(lo, i - 300), i).filter(x => x && !/^RW/.test(x)).at(-1) || null,
      coupled: apOff == null || apOff >= gEnd, f0, low, apOff, fdAfter, ils, loc: where(i, 'airport'), ...(g0 == null ? { params: {}, result: null } : grade('approach', m)) });
    i = j;
  }

  // ---- simulated power loss: torque under 25% of cruise torque for ≥ 25 s, airborne, > 1,000 ft AGL, no landing within 3 min
  const torqKeys = Object.keys(C).filter(k => /^E\d Torq$/.test(k));
  for (const tk of torqKeys) {
    const q = C[tk]; const cruise = median(q.slice(lo, hi).filter((x, k) => fin(x) && airborne(lo + k))) || 0;
    for (let i = lo; i <= hi; i++) {
      if (!(q[i] < cruise * 0.25) || !airborne(i) || !(agl(i) > 1000)) continue;
      let j = i; while (j + 1 <= hi && q[j + 1] < cruise * 0.3) j++;
      const lands = air.some(([, b]) => b > i && T[b] - T[i] < 180000);
      if (j - i >= 25 && !lands && alt[i] - Math.min(...alt.slice(i, j + 1)) >= 300) {
        const tw = torqKeys.length > 1 ? torqKeys.filter(o => o !== tk).some(o => C[o][i] > cruise * 0.5) : false;
        if (torqKeys.length > 1 && !tw) { i = j; continue; }   // twin: both engines back is a descent, not an engine failure
        found.push({ kind: 'powerLoss', i0: i, i1: j, t0: T[i], t1: T[j], engine: torqKeys.length > 1 ? tk.slice(0, 2) : null, oneEngine: tw,
          lost: Math.round(alt[i] - Math.min(...alt.slice(i, j + 1))), loc: where(i, 'ep'), nearest: nearApt(i)?.id || null });
        i = j + 60;
      }
    }
  }

  // ---- autopilot failure: a disconnect (AfcsOn 5) with power up, off ≥ 15 s, back on within 2 min
  for (let i = lo; i <= hi; i++) {
    if (C.AfcsOn?.[i] !== 5 || !airborne(i)) continue;
    let j = i; while (j + 1 <= hi && C.AfcsOn[j + 1] !== 1 && j - i < 150) j++;
    const inEp = found.some(x => x.kind === 'powerLoss' && T[i] >= x.t0 - 30000 && T[i] <= x.t1 + 30000);
    if (j - i >= 15 && j - i < 150 && !inEp) found.push({ kind: 'apFail', i0: i, i1: j, t0: T[i], t1: T[j + 1] ?? T[j], loc: where(i, 'ep') });
    i = j;
  }

  return { legs, hours: legs.reduce((a, l) => a + l.hours, 0), found: found.sort((a, b) => a.t0 - b.t0), span: [T[lo], T[hi]], air, lo, hi, agl, nearApt, where };
}

/** A hold the instructor logged: measure altitude and airspeed from the tap until the next entry (8 min at most). */
export function measureHold(S, tFrom, tTo) {
  const T = S.t, C = S.cols; const i0 = T.findIndex(x => x >= tFrom - 60000); let i1 = T.findIndex(x => x > Math.min(tTo, tFrom + 480000));
  if (i0 < 0) return null; if (i1 < 0) i1 = T.length - 1;
  // stop at a climb or descent out of the hold (300 ft away from the hold altitude for 20 s)
  const ref = median(C.AltInd.slice(i0, Math.min(i1, i0 + 120))); let k = i0, away = 0;
  for (; k <= i1; k++) { away = Math.abs(C.AltInd[k] - ref) > 300 ? away + 1 : 0; if (away >= 20) { k -= 20; break; } }
  i1 = Math.min(i1, k); if (i1 - i0 < 60) return null;
  const refIas = median(C.IAS.slice(i0, i1));
  const m = { alt: measure(S, i0, i1, j => smooth(C.AltInd, j) - ref, ACS.hold.params.alt.tol), ias: measure(S, i0, i1, j => smooth(C.IAS, j) - refIas, ACS.hold.params.ias.tol) };
  return { kind: 'hold', t0: T[i0], t1: T[i1], ...grade('hold', m) };
}

/** Plain-language summary of a graded maneuver's numbers, for the review sheet and notes. */
export function describe(x) {
  const P = ACS[x.kind]?.params || {};
  return Object.entries(x.params || {}).map(([k, v]) => {
    const p = P[k]; const n = p.pct ? `${Math.round(v.max * 100) / 100}` : Math.round(v.max);
    const lim = p.pct ? `${p.tol}` : p.tol;
    return `${p.say} ±${n}${p.pct ? '' : ' ' + p.unit} (std ±${lim}${p.pct ? ' scale' : ' ' + p.unit})${v.longest > 10 ? `, out ${v.longest} s` : ''}`;
  }).join('; ');
}
export { hhmm, measure, smooth, median, fin, wrap };

/* ===================== Suggestions for a flight ===================== */
/** Insert a new entry at time t into the right sortie of flight ff. */
export function addEntry(ff, t, entry) {
  const ent = { ...entry, t, section: sectionAt(ff, t), src: 'g1000' };
  let si = ff.sorties.findIndex((s, k) => { const nx = ff.sorties[k + 1]; const st = s.entries[0]?.t ?? s.start ?? 0; const nst = nx ? (nx.entries[0]?.t ?? nx.start ?? Infinity) : Infinity; return t >= st - 600000 && t < nst - 600000; });
  if (si < 0) si = ff.sorties.length - 1;
  const es = ff.sorties[si].entries; let k = es.findIndex(x => x.t > t); if (k < 0) k = es.length; es.splice(k, 0, ent); return ent;
}
const PHASE_MAP = { E: '4', M: '3', 'M+': '3', NI: '2' }, REC_MAP = { E: 'E', M: 'M', 'M+': 'M', NI: 'NI' };
const NAME = { steepTurn: 'steep turns', slowFlight: 'slow flight', stall: 'stalls', hold: 'the hold', approach: 'the approach' };
const RESULT = { E: 'Exceeds', M: 'Meets', 'M+': 'Meets — needs improvement', NI: 'Needs improvement (NI)' };
export { RESULT };

export const allEntries = f => f.sorties.flatMap((s, si) => s.entries.map((e, ei) => ({ e, si, ei })));
const sectionAt = (f, t) => { let sec = 'VFR'; for (const x of f.segLog || []) if (x.t <= t && (x.seg === 'VFR' || x.seg === 'IFR')) sec = x.seg; return sec; };
const cap = x => x ? x[0].toUpperCase() + x.slice(1) : x;
const fmtT = t => new Date(t).toTimeString().slice(0, 5);

/** What went wrong, in the instructor's narrative voice. */
function perfText(kind, groups) {
  const P = ACS[kind].params; const bad = {};
  for (const g of groups) for (const [k, v] of Object.entries(g.params || {})) if (v.r === 'M+' || v.r === 'NI') bad[k] = Math.max(bad[k] || 0, v.max);
  return Object.entries(bad).map(([k, max]) => {
    const p = P[k];
    if (k === 'bank') return `your bank varied up to ${Math.round(max)}° from 50°`;
    if (p.pct) return `your ${k === 'lat' ? 'course' : 'glidepath'} deviation reached ${Math.round(max * 100)}% of full scale`;
    if (k === 'rollout') return `you rolled out ${Math.round(max)}° from the entry heading`;
    return `your ${p.say} varied up to ${Math.round(max)} ${p.unit === 'kt' ? 'knots' : p.unit === 'ft' ? 'feet' : p.unit}`;
  });
}
function stdText(kind, groups) {
  const P = ACS[kind].params; const ks = new Set();
  for (const g of groups) for (const [k, v] of Object.entries(g.params || {})) if (v.r === 'M+' || v.r === 'NI') ks.add(k);
  return [...ks].map(k => k === 'bank' ? '50° ±5° bank' : P[k].pct ? '¾-scale deflection' : `±${P[k].tol} ${P[k].unit === 'kt' ? 'knots' : P[k].unit === 'ft' ? 'feet' : P[k].unit}`).join(', ');
}
const joinList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

/** The note a graded maneuver adds to the narrative (none for a plain Meets). */
export function noteFor(kind, groups, result) {
  const what = NAME[kind];
  if (result === 'E') return { kind: 'strength', text: `precise ${what === 'the approach' ? 'approach flying' : what.replace(/^the /, '')}, well within the ACS standards` };
  if (result === 'M+') return { kind: 'detail', text: `During ${what} ${joinList(perfText(kind, groups))}, outside the ACS standard (${stdText(kind, groups)}). This needs to improve by our next training flight.` };
  if (result === 'NI') return { kind: 'detail', text: `${what[0].toUpperCase() + what.slice(1)} did not meet the ACS standard: ${joinList(perfText(kind, groups))} (standard ${stdText(kind, groups)}).` };
  return null;
}

/**
 * Turn the analysis into reviewable suggestions for flight f.
 * Each: { id, group: 'log'|'new'|'acs'|'hours', label, detail, on, apply(f) }.
 */
export function suggest(r, S, f) {
  const out = []; const E = allEntries(f); const phase = !!(f.evalType?.phase || f.evalType?.remedial);
  const gmap = phase ? PHASE_MAP : REC_MAP;
  const near = (t, sec) => Math.abs(t) <= sec * 1000;
  let n = 0; const id = () => `g${n++}`;

  // --- runways on departures and landings
  for (const leg of r.legs) {
    const d = E.find(x => x.e.type === 'depart' && near(x.e.t - leg.t0, 300));
    if (d && leg.fromRwy && d.e.rwy !== leg.fromRwy) out.push({ id: id(), group: 'log', on: true, label: `Departure ${leg.from || d.e.apt}: RWY ${leg.fromRwy}`, detail: `wheels up ${fmtT(leg.t0)}`,
      apply: ff => { ff.sorties[d.si].entries[d.ei].rwy = leg.fromRwy; } });
    const l = E.find(x => (x.e.type === 'pattern' || x.e.type === 'landing') && near(x.e.t - leg.t1, 300));
    if (l && leg.toRwy && l.e.rwy !== leg.toRwy) out.push({ id: id(), group: 'log', on: true, label: `Landing ${leg.to || l.e.apt}: RWY ${leg.toRwy}`, detail: `touchdown ${fmtT(leg.t1)}`,
      apply: ff => { ff.sorties[l.si].entries[l.ei].rwy = leg.toRwy; } });
  }

  // --- simulated power losses: where they really started (the tap usually comes a minute or two later)
  for (const x of r.found.filter(y => y.kind === 'powerLoss')) {
    const ep = E.filter(y => y.e.type === 'ep' && y.e.t >= x.t0 - 30000 && y.e.t - x.t0 <= 240000).sort((a, b) => a.e.t - b.e.t)[0];
    if (ep && x.loc && ep.e.loc !== x.loc) out.push({ id: id(), group: 'log', on: false, label: `${cap(ep.e.name.replace(/^an? /, ''))}: ${x.loc}`,
      detail: `power was reduced at ${fmtT(x.t0)} ${x.loc}, ${Math.round((ep.e.t - x.t0) / 1000)} s before your tap (${ep.e.loc || 'no place'}); ${x.lost} ft lost`,
      apply: ff => { ff.sorties[ep.si].entries[ep.ei].loc = x.loc; } });
  }

  // --- approaches: the flying mode from the data, or an approach that wasn't logged
  for (const x of r.found.filter(y => y.kind === 'approach')) {
    const ap = E.find(y => y.e.type === 'approach' && y.e.t >= x.t0 - 900000 && y.e.t <= x.t1 + 120000);
    if (ap) x.name = ap.e.name;
    const end = E.find(y => y.e.type === 'approachEnd' && y.e.t >= (ap ? ap.e.t : x.t0 - 300000) && y.e.t <= x.t1 + 600000);
    if (end && end.e.mode !== x.mode && !/partial panel/.test(end.e.mode || '')) out.push({ id: id(), group: 'log', on: true, label: `${ap?.e.name || 'Approach'}: ${x.mode}`,
      detail: `you logged "${end.e.mode || '—'}"`, apply: ff => { ff.sorties[end.si].entries[end.ei].mode = x.mode; } });
    if (!ap) {
      const name = `${x.nav === 'GPS' ? 'GPS' : x.nav} ${x.rwy || ''}${x.nav === 'GPS' && x.precise ? ' LPV' : ''}`.trim();
      out.push({ id: id(), group: 'new', on: true, label: `${name} into ${x.apt || '?'}`, detail: `${fmtT(x.t0)}, ${x.mode}${x.wpt ? `, via ${x.wpt}` : ''}, ${x.landed ? 'landed' : 'missed / went around'}`,
        apply: ff => { addEntry(ff, x.t0, { type: 'approach', name, apt: x.apt, via: x.wpt || undefined, how: x.wpt ? 'pilot nav' : undefined, open: true, loc: x.apt });
          addEntry(ff, x.t1, { type: 'approachEnd', mode: x.mode, end: x.landed ? 'full stop' : 'missed approach', loc: x.apt }); } });
    }
  }

  // --- maneuvers: steep turns / slow flight / stalls grouped when flown within 5 minutes of each other
  const RX = { steepTurn: /steep turn/i, slowFlight: /slow flight/i, stall: /\bstalls?\b/i };
  const groups = [];
  for (const kind of ['steepTurn', 'slowFlight', 'stall']) {
    let cur = null;
    for (const x of r.found.filter(y => y.kind === kind)) { if (cur && x.t0 - cur.t1 < 300000) { cur.items.push(x); cur.t1 = x.t1; } else { cur = { kind, t0: x.t0, t1: x.t1, loc: x.loc, items: [x] }; groups.push(cur); } }
  }
  // holds the instructor logged
  for (const h of E.filter(y => y.e.type === 'hold')) {
    const nx = E.filter(y => y.e.t > h.e.t).sort((a, b) => a.e.t - b.e.t)[0];
    const m = measureHold(S, h.e.t, nx ? nx.e.t : h.e.t + 480000);
    if (m) groups.push({ kind: 'hold', t0: m.t0, t1: m.t1, items: [m], entry: h });
  }
  for (const x of r.found.filter(y => y.kind === 'approach' && y.result)) groups.push({ kind: 'approach', t0: x.t0, t1: x.t1, items: [x], loc: x.loc });

  for (const g of groups) {
    const result = worst(g.items.map(x => x.result)); if (!result) continue;
    let ent = g.entry || (g.kind === 'approach'
      ? E.find(y => y.e.type === 'approachEnd' && y.e.t >= g.t0 - 300000 && y.e.t <= g.t1 + 600000)
      : E.find(y => RX[g.kind] && RX[g.kind].test(JSON.stringify(y.e.items || y.e.name || '')) && y.e.t >= g.t0 - 600000 && y.e.t <= g.t1 + 600000));
    const sec = sectionAt(f, g.t0);
    if (!ent && g.kind !== 'approach' && g.kind !== 'hold') {
      const label = NAME[g.kind];
      out.push({ id: id(), group: 'new', on: true, label: `${label[0].toUpperCase() + label.slice(1)}${g.loc ? `, ${g.loc}` : ''}`, detail: `${fmtT(g.t0)}: ${g.items.length} found in the data`, key: g,
        apply: ff => { g._new = addEntry(ff, g.t0, { type: 'maneuvers', items: [label], loc: g.loc }); } });
    }
    const field = g.kind === 'approach' ? (g.items[0].precise ? 'GRADE7BB' : 'GRADE7BA') : g.kind === 'hold' ? 'GRADE6B'
      : sec === 'IFR' ? 'GRADE5B' : g.kind === 'steepTurn' ? 'GRADE9A' : 'GRADE8A';
    const note = noteFor(g.kind, g.items, result);
    const lines = g.items.map(x => `${fmtT(x.t0)}${x.dir ? ` ${x.dir}` : ''}${x.avgBank ? ` ${x.avgBank}° avg` : ''}: ${describe(x)} → ${RESULT[x.result]}`);
    out.push({ id: id(), group: 'acs', on: true, kind: g.kind, field, result, grade: gmap[result],
      label: `${g.kind === 'approach' ? `${g.items[0].name || `${g.items[0].nav} approach`} into ${g.items[0].apt || '?'}` : cap(NAME[g.kind].replace(/^the /, ''))}: ${RESULT[result]}`,
      detail: lines.join('\n') + (note ? `\nNarrative: "${note.text}"` : ''), ref: ACS[g.kind].ref,
      apply: ff => {
        const target = ent ? ff.sorties[ent.si].entries[ent.ei] : g._new;
        if (target && note) (target.notes ??= []).push({ ...note, src: 'g1000' });
        (ff.acs ??= []).push({ kind: g.kind, t0: g.t0, result, items: g.items.map(x => ({ t0: x.t0, result: x.result, params: x.params })) });
        const cur = ff.grades?.[field]; const rank = { NI: 0, '2': 0, M: 2, '3': 2, E: 3, '4': 3, '5': 4 };
        if (cur == null || rank[gmap[result]] < (rank[cur] ?? 9)) (ff.grades ??= {})[field] = gmap[result];
      } });
  }

  // --- flight time from the data (off by default: the 92 / your log is the official time)
  if (r.legs.length) {
    const per = f.sorties.map((s, k) => { const st = s.entries[0]?.t ?? 0; const nx = f.sorties[k + 1]?.entries[0]?.t ?? Infinity;
      return Math.round(r.legs.filter(l => l.t0 >= st - 900000 && l.t0 < nx - 900000).reduce((a, l) => a + l.hours, 0) * 10) / 10; });
    if (per.some((h, k) => h && h !== Number(f.sorties[k].hours))) out.push({ id: id(), group: 'hours', on: false, label: `Flight time from the data: ${per.map(h => h.toFixed(1)).join(' + ')}`,
      detail: `wheels up to wheels down; you have ${f.sorties.map(s => Number(s.hours || 0).toFixed(1)).join(' + ')}`, apply: ff => { per.forEach((h, k) => { if (h) ff.sorties[k].hours = String(h); }); } });
  }
  return out;
}
