// Catch-up builder: G1000 data logs + the pilot's logbook line + the instructor's answers -> an FTT flight file
// that FTT's "Open file" loads on the review screen, plus a review sheet (timeline with sources, open questions).
//
//   node tools/catchup/build.mjs <job.json>
//
// The job file and the app data file are private (keep them out of the repo). See README.md for the job format.
import fs from 'fs';
import path from 'path';
import { loadG1000, detect } from './detect.mjs';
import { airwork } from './maneuvers.mjs';
import { ifrNav, goArounds, setAirportLookup, locApproaches, mergeApproaches } from './ifrnav.mjs';
import { clock, atLocal } from './clock.mjs';
import { nearestAirports } from '../../lib/gps.js';
import { APPROACH_DB } from '../../lib/approaches.js';
import { buildComments } from '../../lib/closing.js';
import { nightMs } from '../../lib/sun.js';
// the app's own G1000 checks (ACS grading, flight-manual limits and speeds, SOP, IFR route): same code, same rules as FTT
import { parseLog, joinLogs, analyze as analyzeG1000, suggest as suggestG1000, allEntries, addEntry } from '../../lib/g1000.js';
import { analyzeOps, suggestOps } from '../../lib/g1000ops.js';
import { analyzeRoute, suggestRoute } from '../../lib/g1000ifr.js';
import { limitsFor } from '../../lib/limits.js';

const A = APPROACH_DB.airports;
const nearest = r => nearestAirports({ lat: r.Latitude, lon: r.Longitude }, () => true, 1)[0];
setAirportLookup(r => { const n = nearest(r); return { d: n.d, elev: A[n.id].elev }; });
const elevOf = r => A[nearest(r).id].elev;
const hm = t => clock(t).slice(0, 5);

/** Flying mode wording from what the data showed. */
function modeOf(det) {
  const m = det.match(/AP off [0-9:]+, (\d+) ft AGL/); const off = m ? +m[1] : null;
  if (/^autopilot coupled/.test(det) || (/^coupled/.test(det) && (off == null || off <= 1000))) return 'autopilot coupled';   // AP on to within 1,000 ft AGL
  if (/raw/.test(det)) return 'hand flown raw data';
  return 'FD guided';
}

/** Detected events for one sortie -> FTT entries. */
function entriesFor(ev, ifrT, job) {
  const E = []; const sec = t => (t >= ifrT ? 'IFR' : 'VFR'); const apSec = ifrT === Infinity ? 'VFR' : 'IFR';   // hood: none -> approaches flown visually, on the contact side
  for (const e of ev) {
    const b = { t: e.t, section: sec(e.t), src: 'G1000' };
    switch (e.type) {
      case 'depart':
        E.push({ ...b, type: 'depart', how: job.defaults ? 'normal takeoff' : 'takeoff', apt: e.apt, loc: e.apt, rwy: e.rwy,
          ...(job.defaults ? { _default: 'normal takeoff' } : { _ask: 'Takeoff type (normal / short field / instrument takeoff)?' }) });
        break;
      case 'radial': {
        const fix = `${e.station} VOR`;
        if (E.some(x => x.type === 'navtrack' && x.what === 'track' && x.fix === fix)) break;          // one sentence per station
        if (E.some(x => x.type === 'hold' && x.fix === fix && e.t > x.t && e.t - x.t < 240000)) break; // inbound leg of a hold
        E.push({ ...b, type: 'navtrack', what: 'track', fix, nav: 'green', _det: `${e.radial} ${e.dir}` }); break;
      }
      case 'arc': E.push({ ...b, type: 'navtrack', what: 'arc', dme: e.dme, fix: `${e.station} VOR`, nav: 'green', _det: `${e.from} to ${e.to}` }); break;
      case 'hold': E.push({ ...b, type: 'hold', fix: `${e.fix} VOR`, nav: 'green', _det: `inbound course ${String(e.inboundCourse).padStart(3, '0')}` }); break;
      case 'steepTurn': {
        const it = b.section === 'IFR' ? 'steep turns under the hood' : 'steep turns'; const prev = E.at(-1);
        if (prev?.type === 'maneuvers' && prev.items.includes(it)) { prev._det += `; ${e.dir} ${e.maxBank}° ±${e.altDev} ft`; break; }
        E.push({ ...b, type: 'maneuvers', items: [it], loc: e.loc, _det: `${e.dir} ${e.maxBank}° bank, ±${e.altDev} ft, ${e.iasRange.join('-')} KIAS` }); break;
      }
      case 'slowFlight': E.push({ ...b, type: 'maneuvers', items: [b.section === 'IFR' ? 'slow flight under the hood' : 'slow flight'], loc: e.loc, _det: `${e.durS} s, min ${e.minIas} KIAS, ±${e.altDev} ft` }); break;
      case 'stall': E.push({ ...b, type: 'maneuvers', items: [e.kind === 'power-on' ? 'power on stalls' : 'power off stalls'], loc: e.loc, _det: `min ${e.minIas} KIAS, ${e.altLoss} ft lost`, _ask: 'Stall: confirm type' }); break;
      case 'engineOut': E.push({ ...b, type: 'ep', name: 'an engine failure', loc: e.loc, cl: null,
        notes: e.nearestApt ? [{ kind: 'detail', text: `You used the nearest airport function and selected ${e.nearestApt}` }] : [], _det: `${e.altLost} ft lost at ${e.glideKias} KIAS${e.nearestApt ? `, nearest airport ${e.nearestApt}` : ''}`, _ask: 'Which power-loss EP (engine failure / flameout / idle roll back)? Checklist follow-up?' }); break;
      case 'apFailure':
        E.push({ ...b, type: 'failure', system: 'autopilot disconnect', action: 'fail', pp: false, loc: e.loc });
        E.push({ ...b, t: e.t + 20000, type: 'failure', system: 'autopilot disconnect', action: 'restore', loc: e.loc }); break;
      case 'approach': case 'locApproach': {
        const name = e.type === 'locApproach' ? e.name : e.name.replace(' (LPV/LNAV-VNAV vertical)', /GP/.test(e.vertical || '') ? ' LPV' : '');
        const own = e.via || (job.ownNav || []).includes(e.apt);
        E.push({ ...b, section: apSec, type: 'approach', name, apt: e.apt, via: e.via, how: own ? 'pilot nav' : 'vectors', open: true, closed: true, loc: e.startLoc || e.apt,
          _det: `${e.flown}${e.apDiscAt ? `, AP off ${e.apDiscAt}` : ''}; ${e.end}` }); break;
      }
      case 'goAround': {
        const ap = E.findLast(x => x.type === 'approach' && !x._ended);
        if (!ap || /low approach, go-around/.test(ap._det)) break;   // a low approach is finished by the landing that follows
        ap._ended = true;
        E.push({ ...b, section: apSec, type: 'approachEnd', mode: modeOf(ap._det), end: 'a missed approach', loc: ap.apt, _ask: `Approach mode / missed: the data shows ${ap._det}` }); break;
      }
      case 'landing': {
        const ap = E.findLast(x => x.type === 'approach' && !x._ended);
        if (ap && e.t - ap.t < 1200000) {
          ap._ended = true; const circ = !ap.name.includes((e.rwy || '').replace(/[LRC]/, ''));
          const end = /low approach, go-around/.test(ap._det) ? `a low approach and go-around, then a visual pattern to a full stop on RWY ${e.rwy}`
            : circ ? `a circle to land to RWY ${e.rwy}` : `a full stop landing on RWY ${e.rwy}`;
          E.push({ ...b, section: apSec, type: 'approachEnd', mode: modeOf(ap._det), end, loc: e.apt, _ask: `Approach mode: the data shows ${ap._det}` });
        } else E.push({ ...b, type: 'pattern', items: [job.defaults ? 'a normal landing' : 'a landing'], apt: e.apt, loc: e.apt, ...(job.defaults ? {} : { _ask: 'Landing type?' }) });
        break;
      }
    }
  }
  return E;
}

/** Insert the instructor's additions (things no data source shows) into the right sortie. */
function addEntries(SORTIES, adds, date) {
  for (const x of adds || []) {
    const entry = { section: 'IFR', src: 'instructor', ...x.entry };
    const all = SORTIES.flatMap(s => s.entries);
    let anchor = null, after = false;
    if (x.at) { entry.t = atLocal(date, x.at); const so = SORTIES.find(s => s.entries.some(e => e.t > entry.t)) || SORTIES.at(-1);
      const i = so.entries.findIndex(e => e.t > entry.t); so.entries.splice(i < 0 ? so.entries.length : i, 0, entry); continue; }
    if (x.after === 'missed') { anchor = all.find(e => e.type === 'approachEnd' && /missed/.test(e.end)); after = true; }
    if (x.before?.startsWith('approach:')) anchor = all.find(e => e.type === 'approach' && e.apt === x.before.slice(9));
    if (!anchor) { console.warn('  could not place', JSON.stringify(x)); continue; }
    const so = SORTIES.find(s => s.entries.includes(anchor)); const i = so.entries.indexOf(anchor);
    entry.t = anchor.t + (after ? 1 : -1); so.entries.splice(after ? i + 1 : i, 0, entry);
  }
}

function build(jobPath) {
  const job = JSON.parse(fs.readFileSync(jobPath, 'utf8')); const dir = path.dirname(jobPath);
  const app = JSON.parse(fs.readFileSync(path.resolve(dir, job.appData), 'utf8'));
  const outDir = path.resolve(dir, job.out || '.'); fs.mkdirSync(outDir, { recursive: true });
  for (const F of job.flights) {
    const found = app.roster.find(p => p.last === F.trainee.toUpperCase());
    const trainee = found && F.goesBy ? { ...found, goesBy: F.goesBy } : found;   // goesBy: the name used in the narrative, when the roster's differs
    const ac = app.aircraft.find(a => a.tail === F.tail || a.unit === F.tail);
    if (!trainee || !ac) throw new Error(`${F.trainee} / ${F.tail} not found in the app data`);
    const SORTIES = [], segLog = [];
    for (const S of F.sorties) {
      const rows = S.files.flatMap(f => loadG1000(path.resolve(dir, job.logs || '.', f)))
        .filter(r => r['Lcl Time'].slice(0, 5) >= S.window[0] && r['Lcl Time'].slice(0, 5) <= S.window[1]).sort((a, b) => a.t - b.t);
      if (!rows.length) throw new Error(`no log rows for ${F.trainee} ${F.date} ${S.window}`);
      const ev = mergeApproaches([...detect(rows), ...airwork(rows), ...ifrNav(rows), ...goArounds(rows, elevOf), ...locApproaches(rows)].sort((a, b) => a.t - b.t));
      // hood: the logbook's hood share, ending at landing; unknown -> the whole flight
      const off = rows.find(r => (r.IAS ?? 0) > 55)?.t, on = rows.findLast(r => (r.IAS ?? 0) > 55)?.t;
      const ifrT = S.hood === 'none' ? Infinity : S.hoodHours != null ? on - (on - off) * Math.min(1, (S.hoodHours + 0.02) / Number(S.hours)) : off;
      let E = entriesFor(ev, ifrT, F);
      const firstAp = E.find(e => e.type === 'approach');
      const hoodT = firstAp && S.hood !== 'none' && firstAp.t < ifrT ? firstAp.t : ifrT;
      if (hoodT !== ifrT) E = entriesFor(ev, hoodT, F);
      segLog.push({ t: off, seg: hoodT <= off ? 'IFR' : 'VFR' }, ...(hoodT > off && hoodT < on ? [{ t: hoodT, seg: 'IFR' }] : []), { t: on, seg: 'END' });
      SORTIES.push({ hours: String(S.hours), entries: E });
    }
    addEntries(SORTIES, F.add, F.date);
    // night flight (Night Operations item) when more than half the airborne time is after sunset, unless the job says otherwise
    const air = segLog.reduce((a, s, i) => (s.seg !== 'END' && segLog[i + 1] ? a + segLog[i + 1].t - s.t : a), 0);
    const place = A[SORTIES[0].entries.find(e => A[e.apt])?.apt] || A.KAUN;
    const nightAir = segLog.reduce((a, s, i) => (s.seg !== 'END' && segLog[i + 1] ? a + nightMs(s.t, segLog[i + 1].t, place.lat, place.lon, 'sunset') : a), 0);
    const night = F.night ?? nightAir > air / 2;
    const flight = {
      id: `catchup-${F.trainee.toLowerCase()}-${F.date}`, trainee, aircraft: ac.unit, date: F.date, unit: trainee.unit, seat: 'L',
      evalType: { quarterly: !!F.quarterly, phase: F.phase ?? null, other: F.other || '' }, ground: F.ground || [], groundText: F.groundText || '',
      phaseHours: { starting: '' }, sorties: SORTIES, grades: {}, checks: {}, closing: { toggles: {}, choice: 'standard', text: '', workItems: [] },
      recommendation: { kind: null }, restrictions: { text: F.restrictText ?? 'On File', box: F.restrictBox ?? 'nochange' },
      hours: { ...(F.groundHours ? { ground: F.groundHours } : {}), ...(F.hours92 || {}) }, overall: null,   // hours92: the trainee's 92 governs the hours
      commentsOverride: '', instructor: app.instructor, started: null, night, segLog, checklist: { marks: [], rating: null }, done: {},
    };
    // FTT's G1000 review, run here with the default choices (what the app pre-checks); every item is listed in Review.md for Brent
    const g1k = [];
    try {
      const logs = F.sorties.flatMap(s => s.files).map(f => parseLog(fs.readFileSync(path.resolve(dir, job.logs || '.', f), 'utf8'), f)).filter(Boolean);
      // the app shows clock times in the device's zone; here, use the log's own UTC offset so Review.md matches the logbook
      const ofs = String(logs[0]?.cols?.UTCOfst?.find(Boolean) || '').match(/([+-])(\d{1,2})/);
      if (ofs && +ofs[2]) process.env.TZ = `Etc/GMT${ofs[1] === '-' ? '+' : '-'}${+ofs[2]}`;
      const Sg = joinLogs(logs), r = analyzeG1000(Sg, { window: [Math.min(...segLog.map(x => x.t)) - 900000, Math.max(...segLog.map(x => x.t)) + 900000] }), lim = limitsFor(ac), E0 = allEntries(flight);
      const hasNav = E0.some(y => y.e.type === 'navtrack' || y.e.type === 'hold');   // the catch-up already wrote the nav work as entries
      const sug = [...suggestG1000(r, Sg, flight).filter(x => x.group === 'acs'), ...suggestOps(r, Sg, flight, analyzeOps(Sg, r, lim), lim, addEntry, E0),
        ...(hasNav ? [] : suggestRoute(analyzeRoute(Sg, r), flight, E0, addEntry))];
      const off = (F.g1000Off || []).map(s => new RegExp(s, 'i'));   // items the instructor dropped, matched on the label
      for (const x of sug) { const use = x.on && !x.info && x.apply && !off.some(re => re.test(x.label || '')); if (use) x.apply(flight); g1k.push({ ...x, used: use }); }
    } catch (err) { console.warn('  FTT G1000 checks skipped:', err.message); g1k.push({ label: `FTT G1000 checks could not run: ${err.message}`, info: true }); }
    const name = `${trainee.last} FTT ${F.date.replace(/-/g, '')} Flight.json`;
    fs.writeFileSync(path.join(outDir, name), JSON.stringify({ kind: 'ftt-flight', v: 1, saved: new Date().toISOString(),
      catchup: { sources: ['G1000 data log', 'pilot logbook line', 'instructor'], logbook: F.logbook || '', files: F.sorties.flatMap(s => s.files) }, flight }, null, 1));
    // review sheet: preview text the way FTT builds it (goes-by name), timeline with sources, open questions
    const text = buildComments({ ...flight, trainee: { ...trainee, first: trainee.goesBy, legalFirst: trainee.first } }).text;
    const all = SORTIES.flatMap(s => s.entries);
    const what = e => e.type === 'navtrack' ? `${e.what === 'arc' ? `${e.dme} DME arc` : 'tracking'} ${e.fix}` : e.type === 'approach' ? `${e.name} ${e.apt}${e.via ? ' via ' + e.via : ''}`
      : e.type === 'approachEnd' ? e.end : e.type === 'maneuvers' ? e.items.join(', ') : e.type === 'hold' ? `hold at ${e.fix}` : e.type === 'failure' ? `${e.system} ${e.action}`
      : e.type === 'depart' ? `depart ${e.apt} RWY ${e.rwy}` : e.type === 'ep' ? e.name : e.type;
    const md = [`# Catch-up review: ${trainee.last} ${F.date} (${ac.unit} ${ac.tail})`, '', F.logbook ? `**Logbook:** ${F.logbook}\n` : '',
      '| Time | Side | Source | Event | Data detail |', '|---|---|---|---|---|',
      ...all.map(e => `| ${hm(e.t)} | ${e.section} | ${e.src} | ${what(e)} | ${e._det || ''} |`), '',
      '## Questions', ...all.filter(e => e._ask).map(e => `- ${hm(e.t)} ${what(e)}: ${e._ask}`), ...(F.notes || []).map(n => `- ${n}`),
      '- Not in any data: EPs given, ground topic, checklist use, grades, notes.', '',
      '## FTT G1000 checks (the app\'s rules: ACS, flight manual limits and speeds, SOP, IFR route)',
      '✓ = written into the file (FTT pre-checks these), ○ = available but off, ℹ = information only. Tell me which to change.', '',
      ...g1k.map(x => `- ${x.info ? 'ℹ' : x.used ? '✓' : '○'} ${x.label}${x.detail ? ` — ${String(x.detail).replace(/\n/g, ' · ')}` : ''}`), '',
      '## Preview', '', text].join('\n');
    fs.writeFileSync(path.join(outDir, name.replace('Flight.json', 'Review.md')), md);
    console.log(`${name}: ${all.length} entries, ${all.filter(e => e._ask).length} questions`);
  }
}

build(process.argv[2]);
