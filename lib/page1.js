// Page 1 auto-fill: turns the flight log into the form's checks, grades and header,
// using the instructor's own habits (measured on his 136 saved forms) for the boxes he checks
// on every flight. the instructor's overrides (flight.grades / flight.checks) always win.
import { FORM } from './form-model.js';
import { buildComments, checklistSummary } from './closing.js';

// Companion boxes follow the instructor's habits: slow flight/stalls -> diverted attention + spin awareness (89-100%),
// simulated engine/electrical EPs -> systems malfunctions (70%).
// Checked on ~every form the instructor fills (98–100% of 133 forms)
const EVERY_FLIGHT = ['A1A', 'A1B', 'A1C', 'A1D', 'A2A', 'A2B', 'A2C', 'A2D', 'A3A', 'A3B', 'A3C', 'A4A', 'A4B', 'A5A', 'A5I',
  'A6A', 'A6B', 'A6C', 'A6D', 'A11A'];
// Companion boxes follow the instructor's habits: slow flight/stalls -> diverted attention + spin awareness (89-100%),
// simulated engine/electrical EPs -> systems malfunctions (70%).
// Checked on ~every form with an IFR segment (85–99% of 92 forms)
const ANY_IFR = ['B1A', 'B1B', 'B1C', 'B1D', 'B2A', 'B2B', 'B2C', 'B3A', 'B3B', 'B3C', 'B4A', 'B4B', 'B4BA', 'B4BB',
  'B5A', 'B5AA', 'B5B', 'B5BA', 'B5BB', 'B5D'];

const RULES = [
  // [test on the entry's text, checks]
  [/short.?field (take ?off|takeoff|departure)/i, ['A4D']], [/soft.?field (take ?off|takeoff)/i, ['A4E']], [/crosswind/i, ['A4C', 'A5B']],
  [/aborted take ?off|rejected take ?off/i, ['A4F']], [/short.?field landing/i, ['A5C']], [/soft.?field landing/i, ['A5D']],
  [/precision landing|power off 180/i, ['A5E']], [/go.?around|aborted landing/i, ['A5F']], [/emergency descent/i, ['A5G']],
  [/emergency landing|ditching|precautionary landing|forced landing|flat main tire/i, ['A5H']],
  [/engine failure|flame ?out|idle roll ?back|power reduction|turbo ?charger|overboost/i, ['A7A', 'A11B']],
  [/fire|smoke/i, ['A7B']], [/icing/i, ['A7C']],
  [/alternator|voltage|electrical|breaker|charge|28v|14v|generator/i, ['A7D', 'A11B']],
  [/chip|fuel (select|low|press)|rsvr|asymmetric flap|pitot|static|trim runaway/i, ['A11B']],
  [/slow flight/i, ['A8A', 'A8B', 'A8C', 'A8E']], [/minimum controllable/i, ['A8B']], [/diverted attention/i, ['A8C']],
  [/\bstalls?\b/i, ["A8D", "A8C", "A8E"]], [/spin/i, ['A8E']], [/steep turn/i, ['A9A']], [/turns around a point|s.?turns|ground reference|rectangular/i, ['A9B']],
  [/chandelle/i, ['A9C']], [/\bPA\b|public address/i, ['A9D']], [/mountain search/i, ['A9E']], [/density altitude/i, ['A9F']],
  [/patrol|pursuit|call\b|track(ed|ing) (a )?(high speed )?vehicle/i, ['A9G', 'A9GA', 'A9GB', 'A9GC']],
  [/off.?airport|site selection|high recon|low recon/i, ['A9H', 'A9HA', 'A9HB', 'A9HC', 'A9HD']], [/formation/i, ['A9I']],
  [/oxygen|\bO2\b/i, ['A11C']], [/flightcell/i, ['A11A']],
  [/IIMC|inadvertent/i, ['B5D']], [/unusual attitude/i, ['B8A']], [/lost comm/i, ['B3D']],
  [/timed turn/i, ['B5AB']], [/compass turn/i, ['B5AC']], [/steep turn.*hood|hood.*steep turn/i, ['B5AD']],
  [/instrument take ?off|\bITO\b/i, ['B5C']], [/standard rate turn/i, ['B5AA']], [/constant airspeed/i, ['B5BA']], [/constant rate/i, ['B5BB']],
  [/slow flight under the hood/i, ['B5E']], [/stalls? under the hood/i, ['B5F']], [/tracking and intercepting|"what":"track"/i, ['B4BA']], [/\b(dme |gps )?arcs?\b/i, ["B4A"]],
];

const PRECISION = /\b(ILS|LPV|GLS|PAR)\b/i;

function checksFor(e) {
  const out = new Set(); const txt = JSON.stringify(e);
  if (e.type === 'approach' || e.type === 'approachEnd') {
    if (e.type === 'approach') {
      const p = PRECISION.test(e.name);
      out.add(p ? 'B7B' : 'B7A'); for (const k of 'ABCDE') out.add((p ? 'B7B' : 'B7A') + k);
    }
    if (/missed/i.test(e.end || '')) out.add('B7D');
    if (/circl/i.test(e.end || '')) out.add('B7C');
    if (/partial panel/i.test(e.mode || '')) { out.add('B8B'); out.add('B8BB'); }
    return out;
  }
  if (e.type === 'hold') { out.add('B6A'); out.add('B6B'); }
  if (e.type === 'clearance') { out.add('B3A'); out.add('B3B'); out.add('B3C'); }
  if (e.type === 'failure' && e.action !== 'restore') {
    if (e.pp ?? /AHRS|attitude indicator|gyro/i.test(e.system)) { out.add('B8B'); out.add('B8BA'); } else out.add('A11B');
  }
  const scan = e.type === 'free' ? '' : txt; // free text never drives boxes
  for (const [re, ks] of RULES) if (re.test(scan)) ks.forEach(k => out.add(k));
  // maneuvers flown on the IFR side are instrument (B) items, not visual ones
  if (e.section === 'IFR' && e.type === 'maneuvers') for (const k of [...out]) if (k.startsWith('A')) out.delete(k);
  return out;
}

const fmtDate = d => { const [y, m, dd] = d.split('-'); return `${m}/${dd}/${y}`; };
const h1 = x => x === undefined || x === null || x === '' ? '0.0' : Number(x).toFixed(1);

/** Returns the full set of XFA values for both outputs, plus warnings. */
export function buildFormValues(f) {
  const v = {}; const warn = [];
  const entries = f.sorties.flatMap(s => s.entries);
  const checks = new Set(EVERY_FLIGHT);
  const ifr = entries.some(e => ['clearance', 'approach', 'approachEnd', 'hold'].includes(e.type) || e.type === 'iimc' || /IIMC/.test(e.name || ''));
  if (ifr) ANY_IFR.forEach(k => checks.add(k));
  if (f.night) ['A10A', 'A10B', 'A10C'].forEach(k => checks.add(k));
  for (const e of entries) checksFor(e).forEach(k => checks.add(k));
  for (const [k, on] of Object.entries(f.checks || {})) on ? checks.add(k) : checks.delete(k);
  for (const k of checks) v[k] = '1';
  ['C1CK', 'C2CK', 'C3CK', 'C4CK', 'C5CK'].forEach(k => v[k] = '1');

  // parents follow children
  for (const s of ['A', 'B']) for (const ev of FORM[s].events) for (const it of ev.items)
    if ((it.items || []).some(k => v[k.check] === '1')) v[it.check] = '1';

  // grades: events with any check get the default; untouched events NR; the instructor's grades win
  const phase = !!f.evalType?.phase || !!f.evalType?.remedial;
  const dflt = phase ? '3' : 'M';
  for (const s of ['A', 'B']) for (const ev of FORM[s].events) {
    const used = ev.items.some(it => v[it.check] === '1');
    v[ev.grade] = used ? dflt : 'NR';
    for (const it of ev.items) if (it.grade) v[it.grade] = v[it.check] === '1' ? dflt : 'NR';
  }
  v.GRADEC = dflt;
  Object.assign(v, f.grades || {});

  // header
  v.FLIGHTDT = fmtDate(f.date); v.PILOTNME = f.trainee.onForm || `${f.trainee.last}, ${String(f.trainee.legalFirst || f.trainee.first).toUpperCase()}`;
  v.IDNUM = f.trainee.id; v.CRAFTNUM = f.aircraft;
  const hrs = f.hours || {};
  v.TTLHRS = h1(hrs.total ?? f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0));
  v.CONHRSD = h1(hrs.contactDay); v.CONHRSN = h1(hrs.contactNight); v.HOODHRSD = h1(hrs.hoodDay); v.HOODHRSN = h1(hrs.hoodNight);
  v.MTNHRS = h1(hrs.mountain); v.GRNDHRS = h1(hrs.ground);
  const et = f.evalType || {};
  v.ANNUAL = et.annual ? '1' : '0'; v.SEMIANN = et.semiAnnual ? '1' : '0'; v.FLTREVEW = et.flightReview ? '1' : '0';
  v.QRTERLY = et.phase ? (et.quarterly ? '1' : '0') : (et.quarterly === false ? '0' : '1');   // all non-phase training counts toward quarterly
  v.REMEDIAL = et.remedial ? '1' : '0'; v.PHASE = et.phase ? '1' : '0'; v.PHASENUM = et.phase ? String(et.phase) : '';
  // IIMC flown -> added to the Other box automatically (the instructor's convention: items joined with " / ")
  const others = String(et.other || '').split(' / ').map(x => x.trim()).filter(Boolean);
  if (entries.some(e => e.type === 'iimc' || (e.type === 'scenario' && /IIMC/.test(e.name || ''))) && !others.some(x => /^IIMC$/i.test(x))) others.push('IIMC');
  v.OTHER = others.length ? '1' : '0'; v.OTHERTXT = others.join(' / ');

  const cls = checklistSummary(f);
  if (['inconsistent', 'poor'].includes(cls.rating)) warn.push(`Checklist use rated ${cls.rating}: consider the grade for A.2 Pre/Post Flight (checklist use)${v.B2A === '1' ? ' and B.2' : ''}.`);
  const bad = Object.entries(v).filter(([k, x]) => k.startsWith('GRADE') && ['NI', '1', '2'].includes(x));
  if (bad.length) warn.push(`Graded ${bad.map(([k, x]) => x).join(', ')}: an NI means no PIC until the chief pilot rates the overall performance Satisfactory.`);
  const sat = f.overall ?? (bad.length ? null : 'sat');
  v.PERSAT = sat === 'sat' ? '1' : '0'; v.PERUNSAT = sat === 'unsat' ? '1' : '0';
  if (!sat) warn.push('Overall performance not set.');
  v.CREVERSE = '1';

  const c = buildComments(f);
  v.COMMENTS = c.text; warn.push(...c.issues);
  v.RESTRICT = f.restrictions?.text ?? '';
  v.NONE = f.restrictions?.box === 'none' ? '1' : '0'; v.NOCHANGE = f.restrictions?.box === 'nochange' ? '1' : '0'; v.REVIEWED = f.restrictions?.box === 'reviewed' ? '1' : '0';
  v.TRAININI = f.instructor.initials || ''; v.PILOTINI = ''; v.SUPSINI = '';
  return { values: v, warnings: warn, closings: c.closings };
}
