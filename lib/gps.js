// Phase 4 — GPS location and altitude. Turns a position fix (lat, lon, GPS altitude MSL, ground speed, track) into
// the instructor's location wording: "On the ground at KAUN", "At KAUN" (pattern), "Over Folsom Lake", "South of KLHM".
// Altitude is only used to decide the wording (GPS altitude is good to roughly 30–100 ft); it is never quoted.
import { APPROACH_DB, NAV } from './approaches.js';

// Local landmarks the instructor uses (approximate centers) and how close counts as "over" them, in NM.
export const LANDMARKS = [
  { name: 'Folsom Lake', lat: 38.72, lon: -121.13, r: 4 }, { name: 'Sutter Buttes', lat: 39.205, lon: -121.82, r: 5 },
  { name: 'Donner Pass', lat: 39.316, lon: -120.329, r: 3 }, { name: 'Lake Tahoe', lat: 39.09, lon: -120.03, r: 10 },
  { name: 'Lake Oroville', lat: 39.56, lon: -121.45, r: 5 }, { name: 'Camp Far West Reservoir', lat: 39.05, lon: -121.29, r: 2.5 },
  { name: 'Englebright Lake', lat: 39.24, lon: -121.27, r: 2.5 }, { name: 'Rollins Lake', lat: 39.13, lon: -120.95, r: 2.5 },
  { name: 'Rancho Seco', lat: 38.345, lon: -121.12, r: 2.5 }, { name: 'downtown Sacramento', lat: 38.58, lon: -121.49, r: 2.5 },
];

// Cities and towns for patrol work (approximate centers). Crossroads and addresses are typed in.
export const CITIES = [
  ['Sacramento', 38.5816, -121.4944], ['West Sacramento', 38.5805, -121.5302], ['Natomas', 38.65, -121.52], ['North Highlands', 38.686, -121.372],
  ['Antelope', 38.708, -121.33], ['Arden-Arcade', 38.602, -121.38], ['Florin', 38.496, -121.408], ['Elk Grove', 38.4088, -121.3716],
  ['Rancho Cordova', 38.5891, -121.3027], ['Citrus Heights', 38.7071, -121.2811], ['Carmichael', 38.6171, -121.3283], ['Fair Oaks', 38.6446, -121.2722],
  ['Orangevale', 38.6785, -121.2258], ['Folsom', 38.678, -121.1761], ['El Dorado Hills', 38.6857, -121.0822], ['Cameron Park', 38.6688, -120.9872],
  ['Shingle Springs', 38.665, -120.926], ['Placerville', 38.7296, -120.7985], ['Pollock Pines', 38.761, -120.586], ['Georgetown', 38.907, -120.838],
  ['Cool', 38.887, -121.015], ['Roseville', 38.7521, -121.288], ['Rocklin', 38.7907, -121.2358], ['Granite Bay', 38.7632, -121.1638],
  ['Loomis', 38.8213, -121.193], ['Lincoln', 38.8916, -121.293], ['Auburn', 38.8966, -121.0769], ['Meadow Vista', 39.0, -121.02],
  ['Colfax', 39.1007, -120.9533], ['Grass Valley', 39.2191, -121.0611], ['Nevada City', 39.2616, -121.0161], ['Penn Valley', 39.196, -121.19],
  ['Wheatland', 39.0099, -121.423], ['Olivehurst', 39.095, -121.552], ['Marysville', 39.1457, -121.5914], ['Yuba City', 39.1404, -121.6169],
  ['Live Oak', 39.2757, -121.6597], ['Oroville', 39.5138, -121.5564], ['Chico', 39.7285, -121.8375], ['Woodland', 38.6785, -121.7733],
  ['Davis', 38.5449, -121.7405], ['Dixon', 38.4455, -121.8233], ['Vacaville', 38.3566, -121.9877], ['Fairfield', 38.2494, -122.04],
  ['Wilton', 38.41, -121.27], ['Galt', 38.2546, -121.2999], ['Lodi', 38.1302, -121.2724], ['Stockton', 37.9577, -121.2908],
  ['Ione', 38.3527, -120.9327], ['Jackson', 38.3488, -120.7741], ['Plymouth', 38.48, -120.845], ['Truckee', 39.328, -120.1833],
  ['South Lake Tahoe', 38.9399, -119.9772], ['Redding', 40.5865, -122.3917], ['Anderson', 40.448, -122.297], ['Red Bluff', 40.1785, -122.2358],
  ['Napa', 38.2975, -122.2869], ['Vallejo', 38.1041, -122.2566], ['Santa Rosa', 38.4404, -122.7141], ['Fresno', 36.7378, -119.7871],
  ['Clovis', 36.8252, -119.7029], ['Paso Robles', 35.6266, -120.691], ['Atascadero', 35.4894, -120.6707], ['San Luis Obispo', 35.2828, -120.6596],
  ['Fullerton', 33.8704, -117.9242], ['Anaheim', 33.8366, -117.9143], ['Santa Ana', 33.7455, -117.8677], ['Apple Valley', 34.5008, -117.1859],
  ['Victorville', 34.5362, -117.2928], ['Hesperia', 34.4264, -117.3009], ['Indio', 33.7206, -116.2156], ['Palm Springs', 33.8303, -116.5453],
].map(([name, lat, lon]) => ({ name, lat, lon }));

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
  return CITIES.map(c => ({ name: c.name, d: distNM(pos, c) })).sort((a, b) => a.d - b.d).slice(0, n);
}

/** The runway best matching a ground track (degrees true; close enough at this level of precision). */
export function runwayFor(apt, track, maxDiff = 35) {
  const rw = APPROACH_DB.airports[apt]?.rwys || []; let best = null, bd = maxDiff;
  for (const r of rw) { const hdg = parseInt(r, 10) * 10; const diff = Math.abs(((track - hdg + 540) % 360) - 180); if (diff < bd) { bd = diff; best = r; } }
  return best;
}

/**
 * pos = { lat, lon, alt (m MSL or null), spd (m/s or null), trk (deg or null) }
 * kind — what the location is for (the instructor's rules, 2026-12-08):
 *   'airport' pattern work, departures, approaches, density altitude ops → the airport
 *   'ep'      EPs and failures → the airport if within 5 NM, else as 'airwork'
 *   'airwork' VFR air work, most missions, hood maneuvers → a landmark ("Over Folsom Lake", "Northeast of Folsom Lake")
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
  const rwy = runwayFor(near.id, pos.trk, 20); return rwy ? { apt: near.id, rwy } : null;
}

export function placeFor(pos, kind = 'display') {
  if (!pos || pos.lat == null) return null;
  const A = APPROACH_DB.airports; const near = nearestAirports(pos, () => true, 1)[0];
  const pub = nearestAirports(pos, isPublic, 1)[0];   // references use public airports only
  const kt = pos.spd == null ? null : pos.spd * 1.94384;
  const agl = near && pos.alt != null ? Math.round(pos.alt * 3.28084 - (A[near.id].elev || 0)) : null;
  const base = { gnd: false, apt: near?.id, agl, rwy: null };
  if (near && near.d < 1.5 && (agl == null ? kt != null && kt < 25 : agl < 150) && (kt == null || kt < 45))
    return { ...base, loc: near.id, gnd: true, rwy: kt != null && kt > 15 && pos.trk != null ? runwayFor(near.id, pos.trk) : null };
  const airwork = () => {
    const lms = LANDMARKS.map(l => ({ l, d: distNM(pos, l) })).sort((a, b) => a.d - b.d);
    if (lms[0] && lms[0].d <= lms[0].l.r) return lms[0].l.name;
    if (lms[0] && lms[0].d <= lms[0].l.r + 10) return `${dir8(bearing(lms[0].l, pos))} of ${lms[0].l.name}`;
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
