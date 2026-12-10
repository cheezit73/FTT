// Catch-up: G1000 data log(s) -> proposed FTT events (takeoffs/landings, simulated power losses, AP failures, GPS-loaded approaches).
// Reuses FTT's own location rules (lib/gps.js) and FAA CIFP data (lib/approaches.js).
import fs from 'fs';
import { placeFor, nearestAirports, runwayFor, distNM } from '../../lib/gps.js';
import { APPROACH_DB } from '../../lib/approaches.js';
const A = APPROACH_DB.airports;

export function loadG1000(path) {
  const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/);
  const hdr = lines[2].split(',').map(s => s.trim());
  const num = new Set(['Latitude','Longitude','AltInd','AltMSL','IAS','GndSpd','VSpd','Pitch','Roll','HDG','TRK','AltGPS','E1 Torq','WptDst','HCDI','VCDI']);
  const out = [];
  for (const ln of lines.slice(3)) {
    const c = ln.split(','); if (c.length < 20) continue;
    const r = {}; hdr.forEach((h, i) => { const v = (c[i] ?? '').trim(); r[h] = num.has(h) ? (v === '' ? null : +v) : v; });
    if (!r['Lcl Date'] || !r['Lcl Time']) continue;
    r.t = new Date(`${r['Lcl Date']}T${r['Lcl Time']}${r['UTCOfst'] || ''}`).getTime();
    out.push(r);
  }
  setOffset(out);
  return out;
}
import { clock as hhmmss, setOffset } from './clock.mjs';
const posOf = r => ({ lat: r.Latitude, lon: r.Longitude, alt: r.AltGPS != null ? r.AltGPS / 3.28084 : null, spd: r.GndSpd != null ? r.GndSpd / 1.94384 : null, trk: r.TRK });
const airborne = r => (r.IAS ?? 0) > 55;

export function detect(rows) {
  const ev = []; const add = (t, type, fields, conf, why) => ev.push({ t, time: hhmmss(t), type, ...fields, conf, why });
  // 1. Takeoffs and landings
  let air = false, lastLand = null;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!air && airborne(r) && r.GndSpd > 45) {
      air = true;
      const apt = nearestAirports(posOf(r), () => true, 1)[0]?.id;
      const touchGo = lastLand && r.t - lastLand.t < 90000;
      if (touchGo) { lastLand.tng = true; }
      add(r.t, touchGo ? 'touchAndGo' : 'depart', { apt, rwy: runwayFor(apt, r.TRK) }, 'high', `liftoff IAS ${r.IAS?.toFixed(0)} kt, track ${r.TRK?.toFixed(0)}°`);
    } else if (air && !airborne(r) && (r.GndSpd ?? 99) < 60) {
      air = false;
      const apt = nearestAirports(posOf(r), () => true, 1)[0]?.id;
      // runway: average track over the 10 s before touchdown
      const prev = rows.slice(Math.max(0, i - 10), i).map(x => x.TRK).filter(x => x != null);
      const trk = prev.length ? prev[prev.length - 1] : r.TRK;
      lastLand = { t: r.t, apt, rwy: runwayFor(apt, trk) };
      add(r.t, 'landing', { apt, rwy: lastLand.rwy }, 'high', `IAS below 55 kt on the ground, track ${trk?.toFixed(0)}°`);
    }
  }
  // 2. Simulated engine failures: power to flight idle while airborne, >1,000 ft AGL, not followed by a landing within 3 min
  const lands = ev.filter(e => e.type === 'landing');
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (!airborne(r) || r['E1 Torq'] == null || r['E1 Torq'] > 400) continue;
    let j = i; while (j < rows.length && (rows[j]['E1 Torq'] ?? 0) < 400 && airborne(rows[j])) j++;
    const dur = (rows[Math.min(j, rows.length - 1)].t - r.t) / 1000;
    const apt = nearestAirports(posOf(r), () => true, 1)[0];
    const agl = r.AltMSL != null || r.AltInd != null ? (r.AltInd ?? r.AltMSL) - (A[apt.id]?.elev ?? 0) : null;
    const landsSoon = lands.some(l => l.t >= r.t && l.t - r.t < 180000);
    const segIas = rows.slice(i, j).reduce((s, x) => s + (x.IAS ?? 0), 0) / Math.max(1, j - i);
    const apOff0 = rows.slice(Math.max(0, i - 15), i + 5).some(x => x.AfcsOn === '5');
    const lost0 = r.AltInd - Math.min(...rows.slice(i, j).map(x => x.AltInd));
    if (dur >= 25 && agl > 1000 && !landsSoon && lost0 >= 400 && (segIas <= 112 || apOff0)) {
      const seg = rows.slice(i, j); const avgIas = seg.reduce((s, x) => s + (x.IAS ?? 0), 0) / seg.length;
      const lost = (r.AltInd - Math.min(...seg.map(x => x.AltInd))) | 0;
      const apOff = rows.slice(Math.max(0, i - 15), i + 5).some(x => x.AfcsOn === '5');
      const nearestFn = (() => { const w0 = rows[Math.max(0, i - 20)].AtvWpt; const w = seg.map(x => x.AtvWpt).find(x => x && x !== w0 && A[x]); return w || null; })();
      add(r.t, 'engineOut', { end: hhmmss(rows[Math.min(j, rows.length - 1)].t), loc: placeFor(posOf(r), 'ep')?.loc, glideKias: Math.round(avgIas), altLost: lost, apDisc: apOff, nearestApt: nearestFn },
        'high', `torque < 400 ft-lb for ${dur | 0} s, ${lost} ft lost at ${Math.round(avgIas)} KIAS avg${nearestFn ? `, active waypoint changed to ${nearestFn}` : ''}`);
      i = j;
    }
  }
  // 3. Autopilot disconnect failure: AP disconnect while airborne, power normal, AP back on within 90 s
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (r.AfcsOn !== '5' || rows[i - 1].AfcsOn === '5' || !airborne(r) || (r['E1 Torq'] ?? 0) < 600) continue;
    const back = rows.slice(i + 15, i + 90).find(x => x.AfcsOn === '1');
    const nextFew = rows.slice(i, i + 20);
    if (back && nextFew.every(x => (x['E1 Torq'] ?? 0) > 600)) add(r.t, 'apFailure', { restored: hhmmss(back.t), loc: placeFor(posOf(r), 'ep')?.loc }, 'medium',
      `AP disconnect with the power up, re-engaged ${((back.t - r.t) / 1000) | 0} s later`);
  }
  // 4. Approaches: active waypoint goes to an IAF/IF of a published approach at a nearby airport, then RW waypoint / approach modes
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], w = r.AtvWpt; if (!w || w === rows[i - 1].AtvWpt || (r.IAS ?? 0) < 60) continue;
    for (const [apt, a] of Object.entries(A)) {
      if (!a.approaches?.length) continue;
      for (const ap of a.approaches) {
        if (!(ap.iafs || []).includes(w)) continue;
        // follow it: when does the RW waypoint / approach mode appear, how was it flown, where did it end
        const rest = rows.slice(i);
        const rwIdx = rest.findIndex(x => /^RW\d/.test(x.AtvWpt || '') && distNM(posOf(x), a) < 12);
        if (rwIdx < 0) continue;
        const fin = rest.slice(rwIdx, rwIdx + 900);
        const vert = fin.map(x => x.PitchM).find(m => ['GP', 'GS'].includes(m));
        const lat = fin.map(x => x.RollM).find(m => /GPSa|LOC|VOR/.test(m || ''));
        const discIdx = fin.findIndex(x => x.AfcsOn !== '1' && x.AfcsOn !== '6');
        const disc = discIdx >= 0 ? fin[discIdx] : null;
        const fdOff = fin.find(x => x.RollM === 'NONE');
        const ga = fin.findIndex(x => x.RollM === 'GA');
        const land = ev.find(e => (e.type === 'landing' || e.type === 'touchAndGo') && e.t > rest[rwIdx].t && e.t - rest[rwIdx].t < 900000);
        const apRwy = (rest[rwIdx].AtvWpt || '').replace(/^RW0?/, '');
        if (!new RegExp(`\\b${apRwy}\\b`).test(ap.name.replace(/[A-Z]$/,''))) continue;
        if (rest.slice(1, rwIdx).some(x => x.AtvWpt && x.AtvWpt !== w && (ap.iafs || []).includes(x.AtvWpt))) continue;
        const later = rest.slice(1, rwIdx).find(x => x.AtvWpt && x.AtvWpt !== w && x.AtvWpt === rows.find(()=>false)); 
        const hsi = [...new Set(fin.slice(0, 300).map(x => x.HSIS).filter(Boolean))];
        const mode = !disc ? 'autopilot coupled' : (disc && fdOff && fdOff.t - disc.t < 60000 ? 'coupled, then hand flown raw data' : 'coupled, then hand flown with the flight director');
        const leave = rest.find(x => x.AtvWpt === w && x.WptDst != null && x.WptDst < 12) || rest.find(x => x.AtvWpt && x.AtvWpt !== w) || r;
        add(leave.t, 'approach', { loadedAt: hhmmss(r.t), startLoc: placeFor(posOf(leave), 'airwork')?.loc, apt, name: ap.name + (vert === 'GP' ? ' (LPV/LNAV-VNAV vertical)' : ''), via: w, how: 'pilot nav (IAF loaded)', nav: hsi.join('/'),
          lateral: lat, vertical: vert, flown: mode, apDiscAt: disc ? `${hhmmss(disc.t)}, ${Math.round(disc.AltInd - a.elev)} ft AGL` : null,
          fdOffAt: fdOff ? `${hhmmss(fdOff.t)}, ${Math.round(fdOff.AltInd - a.elev)} ft AGL` : null,
          end: ga >= 0 ? `low approach, go-around at ${hhmmss(fin[ga].t)}${land ? `, then a visual pattern to a full stop RWY ${land.rwy}` : ''}` : land ? (land.rwy && land.rwy.replace(/[LRC]/, '') !== apRwy.replace(/[LRC]/, '') ? `circle to land RWY ${land.rwy}` : `straight-in landing RWY ${land.rwy}`) : 'missed approach / low approach?' },
          'high', `active waypoint ${w} (IAF/IF of ${apt} ${ap.name}), then ${rest[rwIdx].AtvWpt}, modes ${lat || '-'}/${vert || '-'}`);
      }
    }
  }
  // 5. Night: none of this flight is between sunset and sunrise (computed in the full version)
  return ev.sort((a, b) => a.t - b.t);
}
