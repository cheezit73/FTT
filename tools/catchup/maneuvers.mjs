// Air-work detectors (G1000): steep turns, slow flight, stalls.
import { placeFor } from '../../lib/gps.js';
import { APPROACH_DB } from '../../lib/approaches.js';
import { nearestAirports } from '../../lib/gps.js';
const A = APPROACH_DB.airports;
import { clock as hhmmss } from './clock.mjs';
const posOf = r => ({ lat: r.Latitude, lon: r.Longitude, alt: r.AltGPS != null ? r.AltGPS / 3.28084 : null, spd: r.GndSpd != null ? r.GndSpd / 1.94384 : null, trk: r.TRK });
const agl = r => { const n = nearestAirports(posOf(r), () => true, 1)[0]; return (r.AltInd ?? 0) - (A[n.id]?.elev ?? 0); };
export function airwork(rows) {
  const ev = [];
  // steep turns: |roll| >= 40 for >= 15 s, heading change >= 270
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (Math.abs(r.Roll ?? 0) < 40 || (r.IAS ?? 0) < 80) continue;
    let j = i, turn = 0; while (j + 1 < rows.length && Math.abs(rows[j + 1].Roll ?? 0) >= 30) { const d = ((rows[j + 1].HDG - rows[j].HDG + 540) % 360) - 180; turn += d; j++; }
    if ((rows[j].t - r.t) >= 15000 && Math.abs(turn) >= 270 && agl(r) > 1500) {
      const seg = rows.slice(i, j + 1), alts = seg.map(x => x.AltInd), ias = seg.map(x => x.IAS);
      ev.push({ t: r.t, time: hhmmss(r.t), type: 'steepTurn', dir: turn > 0 ? 'right' : 'left', deg: Math.round(Math.abs(turn)), maxBank: Math.round(Math.max(...seg.map(x => Math.abs(x.Roll)))),
        altDev: Math.round(Math.max(...alts) - Math.min(...alts)), iasRange: [Math.round(Math.min(...ias)), Math.round(Math.max(...ias))], loc: placeFor(posOf(r), 'airwork')?.loc });
    }
    i = j;
  }
  // slow flight: IAS <= 85 kt, airborne, > 1500 ft AGL, level-ish, >= 45 s
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (!((r.IAS ?? 0) > 50 && r.IAS <= 85 && agl(r) > 1500)) continue;
    let j = i; while (j + 1 < rows.length && (rows[j + 1].IAS ?? 0) > 50 && rows[j + 1].IAS <= 88) j++;
    if (rows[j].t - r.t >= 45000) { const seg = rows.slice(i, j + 1);
      ev.push({ t: r.t, time: hhmmss(r.t), type: 'slowFlight', durS: (rows[j].t - r.t) / 1000, minIas: Math.round(Math.min(...seg.map(x => x.IAS))), altDev: Math.round(Math.max(...seg.map(x => x.AltInd)) - Math.min(...seg.map(x => x.AltInd))), loc: placeFor(posOf(r), 'airwork')?.loc }); }
    i = j;
  }
  // stalls: IAS < 70 kt, airborne, > 1500 AGL, followed within 20 s by pitch down >= 5 deg below and IAS recovery
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (!((r.IAS ?? 0) > 35 && r.IAS < 68 && agl(r) > 1500)) continue;
    const win = rows.slice(i, i + 25); const minI = win.reduce((m, x) => (x.IAS ?? 99) < (m.IAS ?? 99) ? x : m, r);
    const nose = win.find(x => (x.Pitch ?? 0) < (r.Pitch ?? 0) - 5);
    if (nose) { const pwr = (r['E1 Torq'] ?? 0) > 800 ? 'power-on' : 'power-off';
      ev.push({ t: r.t, time: hhmmss(r.t), type: 'stall', kind: pwr, minIas: Math.round(minI.IAS), altLoss: Math.round(Math.max(...win.map(x => x.AltInd)) - Math.min(...win.map(x => x.AltInd))), loc: placeFor(posOf(r), 'airwork')?.loc });
      i += 40; }
  }
  return ev;
}
