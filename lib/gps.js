// Phase 4 — GPS location and altitude. Turns a position fix (lat, lon, GPS altitude MSL, ground speed, track) into
// the instructor's location wording: "On the ground at KAUN", "At KAUN" (pattern), "Over Folsom Lake", "South of KLHM".
// Altitude is only used to decide the wording (GPS altitude is good to roughly 30–100 ft); it is never quoted.
import { APPROACH_DB, NAV } from './approaches.js';
import { RWYENDS, NAVFREQ, HOLDS } from './nasr.js';
import { LAKES, TOWNS, PEAKS } from './places.js';

// Map references come from lib/places.js (USGS lakes with outlines, Census towns, GNIS ranges), refreshed by the
// weekly data job. A few local references that are not lakes or towns are kept here by hand.
export const LANDMARKS = [
  { name: 'Rancho Seco', lat: 38.345, lon: -121.12, r: 1.5 }, { name: 'Donner Pass', lat: 39.316, lon: -120.329, r: 2 },
];
const inRing = (p, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
  const [ya, xa] = ring[i], [yb, xb] = ring[j]; if ((ya > p.lat) !== (yb > p.lat) && p.lon < (xb - xa) * (p.lat - ya) / (yb - ya) + xa) c = !c; } return c; };
const lakeEdge = (pos, L) => { let d = Infinity; for (const r of L.rings) for (const [lat, lon] of r) d = Math.min(d, distNM(pos, { lat, lon })); return d; };
/** Over a lake, range, landmark or town → its name; else the most useful reference within 10 NM → "Northeast of X". */
export function mapReference(pos) {
  for (const L of LAKES) if (distNM(pos, L) < 25 && L.rings.some(r => inRing(pos, r))) return { name: L.n, over: true };
  const pts = [...PEAKS.map(p => ({ name: p.n, lat: p.lat, lon: p.lon, r: p.r, w: 1 })), ...LANDMARKS.map(l => ({ ...l, w: 1 })),
    ...TOWNS.map(t => ({ name: t.n, lat: t.lat, lon: t.lon, r: t.r, w: t.sqmi >= 5 ? 1 : 0, town: true }))];
  for (const p of pts) if (distNM(pos, p) <= p.r) return { name: p.name, over: true };
  // "direction of": bigger lakes and towns only, nearest edge wins
  const c = [];
  // lakes are the instructor's usual reference, so a big lake wins over a nearer town (up to 4 NM for the biggest)
  for (const L of LAKES) if (L.km2 >= 2 && distNM(pos, L) < 40) { const d = lakeEdge(pos, L); c.push({ name: L.n, lat: L.lat, lon: L.lon, d, s: d - Math.min(4, Math.log2(L.km2)) }); }
  for (const p of pts) if (p.w) { const d = Math.max(0, distNM(pos, p) - p.r); c.push({ name: p.name, lat: p.lat, lon: p.lon, d, s: d + (p.town ? 1 : 0) }); }
  c.sort((a, b) => a.s - b.s);
  const best = c.find(x => x.d <= 10);
  return best ? { name: best.name, over: false, from: best } : null;
}
const R_NM = 3440.065, rad = d => d * Math.PI / 180;
export function distNM(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(h));
}
export function bearing(from, to) {
  const y = Math.sin(rad(to.lon - from.lon)) * Math.cos(rad(to.lat));
  const x = Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) - Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(rad(to.lon - from.lon));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
const DIRS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
const dir8 = b => DIRS[Math.round(b / 45) % 8];

/** Airports sorted by distance from a position: [{ id, d }]. */
export function nearestAirports(pos, filter = () => true, n = 10) {
  const A = APPROACH_DB.airports;
  return Object.keys(A).filter(k => A[k].lat != null && filter(A[k])).map(k => ({ id: k, d: distNM(pos, A[k]) })).sort((a, b) => a.d - b.d).slice(0, n);
}

/** Nearest navaids / enroute intersections: [{ id, type: 'V'|'N'|'F', d, name }]. kinds e.g. 'V' for VORs only. */
export function nearestNav(pos, kinds = 'VNF', n = 8) {
  return Object.entries(NAV).filter(([, v]) => kinds.includes(v[0])).map(([id, v]) => ({ id, type: v[0], name: v[3], d: distNM(pos, { lat: v[1], lon: v[2] }) }))
    .sort((a, b) => a.d - b.d).slice(0, n);
}
export function nearestCities(pos, n = 8) {
  return TOWNS.map(c => ({ name: c.n, d: Math.max(0, distNM(pos, c) - c.r) })).sort((a, b) => a.d - b.d).slice(0, n);
}

/** The runway best matching a ground track (degrees true). Uses the FAA runway ends (true headings and positions) when
 *  they are known, so parallel runways are told apart by which centerline the aircraft is on. */
export function runwayFor(apt, track, maxDiff = 35, pos = null) {
  const ends = (RWYENDS[apt] || []).filter(e => /^\d/.test(e[0]));
  if (ends.length) {
    let best = null, bs = Infinity;
    for (const [id, hdg, lat, lon] of ends) {
      const diff = Math.abs(((track - hdg + 540) % 360) - 180); if (diff >= maxDiff) continue;
      let off = 0;
      if (pos) { const dy = (pos.lat - lat) * 60, dx = (pos.lon - lon) * 60 * Math.cos(rad(lat)), h = rad(hdg); off = Math.abs(dx * Math.cos(h) - dy * Math.sin(h)); }
      const score = off * 60 + diff;   // 0.1 NM off a centerline weighs like 6° of heading
      if (score < bs) { bs = score; best = id; }
    }
    return best;
  }
  const rw = APPROACH_DB.airports[apt]?.rwys || []; let best = null, bd = maxDiff;
  for (const r of rw) { const hdg = parseInt(r, 10) * 10; const diff = Math.abs(((track - hdg + 540) % 360) - 180); if (diff < bd) { bd = diff; best = r; } }
  return best;
}

/** The VOR on a frequency (MHz) nearest a position, from the FAA NASR: { id, type, name, d } or null. */
export function vorOnFreq(mhz, pos) {
  let best = null;
  for (const [id, [type, f, lat, lon, name]] of Object.entries(NAVFREQ)) if (Math.abs(f - mhz) < 0.01) {
    const d = pos ? distNM(pos, { lat, lon }) : 0; if (!best || d < best.d) best = { id, type, name, d };
  }
  return best;
}

/** Published holds near a position: [{ fix, nav, crs (inbound), turn: 'L'|'R', leg, d }]. */
export function nearestHolds(pos, n = 6, maxNM = 25) {
  const out = [];
  for (const [fix, nav, crs, turn, leg] of HOLDS) {
    const v = NAV[fix] || NAV[fix + ' VOR'] || (NAVFREQ[fix] && ['', NAVFREQ[fix][2], NAVFREQ[fix][3]]); if (!v) continue;
    const d = distNM(pos, { lat: v[1], lon: v[2] }); if (d <= maxNM) out.push({ fix: NAV[fix] ? fix : NAV[fix + ' VOR'] ? fix + ' VOR' : fix, nav, crs, turn, leg, d });
  }
  const seen = new Set();
  return out.sort((a, b) => a.d - b.d).filter(h => !seen.has(h.fix) && seen.add(h.fix)).slice(0, n);
}

/**
 * pos = { lat, lon, alt (m MSL or null), spd (m/s or null), trk (deg or null) }
 * kind — what the location is for (the instructor's rules, 2026-12-08):
 *   'airport' pattern work, departures, approaches, density altitude ops → the airport
 *   'ep'      EPs and failures → the airport if within 5 NM, else as 'airwork'
 *   'airwork' VFR air work, most missions, hood maneuvers → a lake, range or town ("Folsom Lake", "Northeast of Folsom Lake")
 *   'patrol'  patrol calls → the nearest city (crossroads / addresses are typed)
 *   'nav'     IFR navigation outside departures and approaches → the nearest navaid or intersection
 *   'display' the location bar → like 'ep'
 * On the ground near a field it is always "On the ground at KAUN".
 * → { loc, gnd, apt, agl (ft or null), rwy }
 */
/** Airports that can be used as a reference: public-use and military fields (not private strips). */
export const isPublic = a => a.use !== 'P';   // civil public and military fields; private strips are left out

/** On a takeoff or landing roll (or just after liftoff / on short final): the runway the track lines up with. */
export function runwayDetect(pos) {
  if (!pos || pos.lat == null || pos.trk == null || pos.spd == null) return null;
  const A = APPROACH_DB.airports; const near = nearestAirports(pos, () => true, 1)[0]; if (!near || near.d > 1.5) return null;
  const kt = pos.spd * 1.94384; if (kt < 15 || kt > 140) return null;
  const agl = pos.alt != null ? pos.alt * 3.28084 - (A[near.id].elev || 0) : null; if (agl != null && agl > 300) return null;
  const rwy = runwayFor(near.id, pos.trk, 20, pos); return rwy ? { apt: near.id, rwy } : null;
}

export function placeFor(pos, kind = 'display') {
  if (!pos || pos.lat == null) return null;
  const A = APPROACH_DB.airports; const near = nearestAirports(pos, () => true, 1)[0];
  const pub = nearestAirports(pos, isPublic, 1)[0];   // references use public airports only
  const kt = pos.spd == null ? null : pos.spd * 1.94384;
  const agl = near && pos.alt != null ? Math.round(pos.alt * 3.28084 - (A[near.id].elev || 0)) : null;
  const base = { gnd: false, apt: near?.id, agl, rwy: null };
  if (near && near.d < 1.5 && (agl == null ? kt != null && kt < 25 : agl < 150) && (kt == null || kt < 45))
    return { ...base, loc: near.id, gnd: true, rwy: kt != null && kt > 15 && pos.trk != null ? runwayFor(near.id, pos.trk, 35, pos) : null };
  const airwork = () => {
    const m = mapReference(pos);
    if (m && m.over) return m.name;
    if (m && !(pub && pub.d < m.from.d - 2)) return `${dir8(bearing(m.from, pos))} of ${m.name}`;
    if (pub && pub.d < 15) return `${dir8(bearing(A[pub.id], pos))} of ${pub.id}`;
    return '';
  };
  if (kind === 'airport') return { ...base, loc: pub && pub.d < 10 ? pub.id : airwork() };
  if (kind === 'ep' || kind === 'display') return { ...base, loc: pub && pub.d <= 5 ? pub.id : airwork() };
  // IFR: only airports and IFR navaids / fixes, never VFR landmarks
  if (kind === 'ifr') { if (pub && pub.d <= 5) return { ...base, loc: pub.id }; const f = nearestNav(pos, 'VF', 1)[0]; return { ...base, loc: f ? (f.d < 2 ? f.id : `Near ${f.id}`) : (pub ? `${dir8(bearing(A[pub.id], pos))} of ${pub.id}` : '') }; }
  if (kind === 'patrol') { const c = nearestCities(pos, 1)[0]; return { ...base, loc: c && c.d < 6 ? c.name : airwork() }; }
  if (kind === 'nav') { const f = nearestNav(pos, 'VF', 1)[0]; return { ...base, loc: f ? (f.d < 2 ? f.id : `Near ${f.id}`) : airwork() }; }
  return { ...base, loc: airwork() };
}
