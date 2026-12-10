// List what the data shows in one or more G1000 data logs (one block per file), to find the training flight and its time window.
//   node tools/catchup/scan.mjs log_261027_172806_KMCC.csv [more logs...]
import { loadG1000, detect } from './detect.mjs';
import { airwork } from './maneuvers.mjs';
import { ifrNav, goArounds, setAirportLookup, locApproaches, mergeApproaches } from './ifrnav.mjs';
import { nearestAirports } from '../../lib/gps.js';
import { APPROACH_DB } from '../../lib/approaches.js';
const A = APPROACH_DB.airports;
const nearest = r => nearestAirports({ lat: r.Latitude, lon: r.Longitude }, () => true, 1)[0];
setAirportLookup(r => { const n = nearest(r); return { d: n.d, elev: A[n.id].elev }; });
for (const f of process.argv.slice(2)) {
  const rows = loadG1000(f); if (!rows.length) { console.log(`== ${f}: no data`); continue; }
  const ev = mergeApproaches([...detect(rows), ...airwork(rows), ...ifrNav(rows), ...goArounds(rows, r => A[nearest(r).id].elev), ...locApproaches(rows)].sort((a, b) => a.t - b.t));
  console.log(`== ${f.split('/').pop()}  ${rows[0]['Lcl Date']} ${rows[0]['Lcl Time']}-${rows.at(-1)['Lcl Time']}`);
  for (const e of ev) { const { t, time, type, why, conf, ...rest } = e; console.log(`  ${time} ${type} ${JSON.stringify(rest)}`); }
}
