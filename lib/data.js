// Reference data for the in-flight screens.

// The instructor profile, roster, fleet and organization wording are NOT in the code: they come from the private app-data file
// ("FTT App Data.json" in the instructor's Drive), loaded once per device and kept on the device. See lib/appdata.js.
export const INSTRUCTOR = { first: '', initials: '', sig: '' };
export const ROSTER = [];
// Organization wording, filled from the app-data file. Neutral defaults keep the app usable without it.
export const ORG = { policy: 'the training manual', policyShort: 'policy', sendTo: '', sendToAnnual: '' };

// The fleet (unit, tail, type, model, home base) also comes from the private app-data file; type picks the EP card.
export const AIRCRAFT = [];

export const PLACES = ['KAUN', 'KMCC', 'KMHR', 'KSAC', 'KSMF', 'KLHM', 'KMYV', 'KOVE', 'KTRK', 'Folsom Lake', 'Sutter Buttes', 'Donner Pass'];

// Ground topics, ordered by how often they appear on the instructor's past forms (325 forms, 2014-2026).
// `f` = short phrase joined into one "We reviewed A, B, and C." sentence; `s` = the instructor's full standard sentence.
// top: shown up front; the rest sit under "More topics".
export const GROUND_TOPICS = [
  { label: 'Phase expectations', top: true, s: n => `We reviewed Phase${n ? ' ' + n : ''} expectations, tasks, and standards as listed in the phase training Annex of ${ORG.policy}.` },
  { label: 'Night flying', top: true, s: () => `We discussed night flying procedures to include FARs, ${ORG.policyShort}, aircraft and airport lighting, human physiology/factors, and best practices.` },
  { label: 'Avionics setup', top: true, f: 'instrument departure/approach avionics setup' },
  { label: 'Approach procedures', top: true, f: 'instrument approach procedures' },
  { label: 'Holding procedures', top: true, f: 'holding procedures' },
  { label: 'DME arcs', f: 'DME arcs' },
  { label: 'Air work & specialty T/O & LDG', top: true, s: () => 'We reviewed the procedures for air work maneuvers and specialty takeoffs and landings.' },
  { label: 'Emergency procedures', top: true, f: 'emergency procedures' },
  { label: 'Density altitude / mountain', top: true, s: () => 'We discussed high density altitude operations to include aircraft performance, oxygen use, airport procedures, and overall flight and mission considerations.' },
  { label: 'IFR planning & filing', f: 'IFR flight planning and filing using Foreflight' },
  { label: 'Preflight, flows & checklists', s: () => 'We reviewed preflight procedures, flow checks, and checklist usage.' },
  { label: 'Systems, speeds & limitations', s: () => 'We reviewed the aircraft systems, V speeds, and limitations.' },
  { label: 'Compass & timed turns', f: 'compass and timed turns' },
  { label: 'Maneuvers under the hood', f: 'maneuvers under the hood' },
  { label: 'IIMC & unusual attitudes', s: () => `We reviewed Inadvertent IMC procedures to include the departmental 4 C's Control, Climb, Course, Communicate, and unusual attitude recoveries.` },
  { label: 'Crew coordination & patrol', f: 'crew coordination and patrol techniques' },
  { label: 'Crosswind techniques', f: 'crosswind takeoff and landing techniques' },
  { label: 'Flight briefing & FRAT', s: () => 'We briefed the plan for the training flight, reviewed the weather and NOTAMs, and you completed a FRAT.' },
  { label: 'Caravan preflight & fueling', s: () => "We reviewed preflight procedures, aircraft fueling utilizing the single point system, the aircraft's V speeds and limitations, and flight maneuver profiles." },
  { label: 'Off airport operations', s: () => 'We discussed off airport operations to include policy in Chapters 2, 4, and 5.' },
];
const _list = a => a.length <= 1 ? (a[0] || '') : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')}, and ${a[a.length - 1]}`;
/** Picked topic labels (+ optional own words) -> the GROUND paragraph. */
export function groundParagraph(labels, own, phase) {
  const picked = GROUND_TOPICS.filter(t => labels.includes(t.label));
  const out = []; const frags = picked.filter(t => t.f).map(t => t.f);
  const sents = picked.filter(t => t.s);
  if (sents[0]?.label === 'Phase expectations') out.push(sents.shift().s(phase));
  if (frags.length) out.push(`We reviewed ${_list(frags)}.`);
  out.push(...sents.map(t => t.s(phase)));
  if (own && own.trim()) out.push(own.trim());
  return out.join(' ');
}

// Evaluation type "Other" quick picks, most used on past forms first. IIMC is added automatically when flown.
export const OTHER_PICKS = ['Annual Night', 'Annual Mountain', 'C-208 Caravan Transition', 'Pinch Hit', 'Crosswind Restriction Removal', 'DA Restriction Removal', '12.5 Altitude Restriction Removal', 'Formation'];

// Roster unit -> aircraft home base, where they differ (from the app-data file).
export const UNIT_HOME = {};

// Quick tab: the instructor's most-used events (editable later)
export const QUICK = [
  { label: 'Short field T/O', e: { type: 'depart', how: 'short field takeoff' } },
  { label: 'VFR departure', e: { type: 'depart', how: 'VFR departure' } },
  { label: 'Slow flight', e: { type: 'maneuvers', items: ['slow flight'] } },
  { label: 'Steep turns', e: { type: 'maneuvers', items: ['steep turns'] } },
  { label: 'Power off stall', e: { type: 'maneuvers', items: ['power off stalls'] } },
  { label: 'Power on stall', e: { type: 'maneuvers', items: ['power on stalls'] } },
  { label: 'Unusual attitudes', e: { type: 'scenario', name: 'an unusual attitude' } },
  { label: 'IIMC', e: { type: 'iimc' } },
  { label: 'Short field landing', e: { type: 'pattern', items: ['a short field landing'] } },
  { label: 'No flap T/O', e: { type: 'pattern', items: ['a no flap takeoff'] } },
  { label: 'No flap landing', e: { type: 'pattern', items: ['a no flap landing'] } },
  { label: 'Go-around', e: { type: 'pattern', items: ['a go-around'] } },
  { label: 'Full stop', e: { type: 'landing', kind: 'full stop landing' } },
  { label: 'Patrol call…', sheet: 'patrol' },
  { label: 'PA demo', e: { type: 'demo', what: ['the PA system'] } },
];

export const MANEUVERS = {
  'Air work': ['IIMC', 'slow flight', 'power off stalls', 'power on stalls', 'steep turns', 'chandelles', 'turns around a point', 'S-turns', 'spin awareness', 'diverted attention maneuvers', 'emergency descent'],
  'Pattern': ['a normal takeoff', 'a short field takeoff', 'a soft field takeoff', 'a no flap takeoff', 'a crosswind takeoff', 'a normal landing', 'a short field landing',
    'a soft field landing', 'a no flap landing', 'a power off 180 precision landing', 'a go-around', 'an aborted takeoff'],
  'Under the hood': ['timed turns', 'compass turns', 'constant airspeed climbs and descents', 'constant rate climbs and descents', 'tracking and intercepting radials', 'DME arcs'],
  'Mission': ['density altitude operations', 'mountain search techniques', 'off airport site selection', 'high and low recons', 'formation flight'],
};

export const SCENARIOS = ['an unusual attitude', 'lost communications', 'an autopilot trim runaway', 'a medical emergency with an emergency descent', 'wake turbulence'];
export const FAILABLE = ['GPS', 'GTN 750', 'PFD', 'MFD', 'AHRS', 'attitude indicator', 'autopilot', 'flight director', 'ADC'];
// Failure buttons by avionics. `partial` = failures that put the pilot on partial panel.
// Autopilot disconnect / servo failure leave the flight director usable. The trim runaway EP pulls the breaker: AP and FD both lost.
// G1000: a PFD failure goes reversionary (not partial panel); the pilot can also select reversionary mode manually.
const G1000 = { label: 'G1000', fails: ['GPS', 'pilot PFD', 'copilot PFD', 'MFD', 'reversionary mode', 'AHRS', 'ADC', 'standby attitude indicator', 'flight director', 'autopilot disconnect', 'autopilot servo'], partial: ['AHRS', 'ADC'] };
export const AVIONICS = {
  GA8: { label: 'G500 / GTN 750 / GTN 650', fails: ['GPS', 'GTN 750', 'GTN 650', 'G500 PFD', 'G500 MFD', 'AHRS', 'ADC', 'attitude indicator', 'flight director', 'autopilot disconnect', 'autopilot servo'], partial: ['AHRS', 'ADC', 'attitude indicator', 'G500 PFD'] },
  C208: G1000, C208EX: G1000,
  NONE: { label: '', fails: ['GPS', 'PFD', 'MFD', 'AHRS', 'ADC', 'attitude indicator', 'flight director', 'autopilot disconnect', 'autopilot servo'], partial: ['AHRS', 'ADC', 'attitude indicator', 'PFD'] },
};

export const APPROACHES = ['ILS 16', 'GPS 7 LPV', 'GPS 7', 'VOR 34', 'ILS 22L Y', 'LOC 14', 'ILS 14', 'VOR 2', 'VOR A', 'GPS 15', 'GPS 33', 'GPS 5', 'GPS 22L', 'ILS 15', 'LOC 22L Z'];
export const APPROACH_AIRPORT = { 'ILS 16': 'KMCC', 'VOR 34': 'KMCC', 'GPS 7 LPV': 'KAUN', 'GPS 7': 'KAUN', 'ILS 22L Y': 'KMHR', 'LOC 22L Z': 'KMHR', 'GPS 22L': 'KMHR',
  'LOC 14': 'KMYV', 'ILS 14': 'KMYV', 'VOR 2': 'KSAC', 'GPS 15': 'KLHM', 'ILS 15': 'KLHM', 'GPS 33': 'KLHM', 'GPS 5': 'KPVF', 'VOR A': 'KOVE' };
export const FIXES = ['MOHOK', 'KUZIE', 'ROZZY', 'CITXU', 'YUBBA', 'DASHE', 'WOODO', 'HAGAN', 'BONDZ', 'COSKA', 'CULUL', 'SAC VOR', 'MCC VOR', 'MYV VOR', 'LIN VOR'];
export const MODES = ['autopilot coupled', 'FD guided', 'hand flown', 'hand flown raw data', 'hand flown partial panel', 'green needles', 'pilot nav', 'hand flown full panel without the autopilot'];
export const ENDS = ['published missed', 'alternate missed', 'full stop', 'missed approach', 'circle to land', 'published missed and hold'];

// EP names by aircraft type (steps arrive with the EP library, phase 5). Wording = narrative wording.
const CARAVAN = ['an engine failure during the takeoff roll', 'an engine failure immediately after takeoff', 'an engine failure', 'an idle roll back',
  'a chip light', 'an engine flameout', 'an emergency landing without engine power', 'a fuel select off annunciation', 'a fuel pressure low annunciation',
  'an engine fire during start', 'an engine fire', 'an electrical fire', 'a cabin fire', 'a wing fire', 'an inadvertent icing encounter', 'an asymmetric flap condition'];
export const EPS = {
  GA8: ['an engine failure during the takeoff roll', 'an engine failure immediately after takeoff', 'an engine failure', 'an emergency landing without engine power',
    'a precautionary landing with engine power', 'a turbocharger failure', 'an engine overboost', 'an engine fire', 'an electrical fire', 'a cabin fire',
    'smoke in the cabin', 'an excessive rate of charge', 'a 14v alternator low voltage', 'a 28v mission alternator over voltage', 'a 28v field breaker popping',
    'a mission power breaker popping', 'a pitot static malfunction', 'an inadvertent icing encounter'],
  C208EX: CARAVAN, C208: CARAVAN,
  NONE: ['an engine failure', 'an engine fire', 'an electrical fire', 'a cabin fire', 'an electrical failure', 'an emergency landing without engine power', 'an inadvertent icing encounter'],
};

// ---------- In-flight pads, by segment, in the order a typical flight goes ----------
// VFR: takeoff -> air work -> pattern -> EPs -> mission (the instructor, 2026-12-08).
// IFR (all hood time): instrument takeoff / departure -> hood maneuvers & nav -> EPs -> approaches and the landing after.
// Item kinds: e = entry to log; to = takeoff (first one of a flight is the departure); sheet = open a sheet;
// 'EPS' / 'FAILS' = groups filled in by the app. only: [types] = shown for those aircraft types only.
const m = (label, item) => ({ label, e: { type: 'maneuvers', items: [item] } });
const pat = (label, item) => ({ label, e: { type: 'pattern', items: [item] } });
const sc = (label, name) => ({ label, e: { type: 'scenario', name } });
export const FLOW = {
  VFR: [
    { tab: 'Takeoff', groups: [{ g: 'Takeoff — the first one is logged as the departure', items: [
      { label: 'Normal T/O', to: 'normal' }, { label: 'Short field T/O', to: 'short field' }, { label: 'Soft field T/O', to: 'soft field' },
      { label: 'No flap T/O', to: 'no flap' }, { label: 'Crosswind T/O', to: 'crosswind' }, { label: 'VFR departure', e: { type: 'depart', how: 'VFR departure' } },
      pat('Aborted T/O', 'an aborted takeoff')] }] },
    { tab: 'Air work', groups: [{ g: 'Air work', items: [
      m('Slow flight', 'slow flight'), m('Power off stalls', 'power off stalls'), m('Power on stalls', 'power on stalls'), m('Steep turns', 'steep turns'),
      m('Chandelles', 'chandelles'), m('Turns around a point', 'turns around a point'), m('S-turns', 'S-turns'), m('Diverted attention', 'diverted attention maneuvers'),
      m('Spin awareness', 'spin awareness'), m('Emergency descent', 'emergency descent')] }] },
    { tab: 'Pattern', groups: [{ g: 'Landings', items: [
      pat('Normal landing', 'a normal landing'), pat('Short field landing', 'a short field landing'), pat('Soft field landing', 'a soft field landing'),
      pat('No flap landing', 'a no flap landing'), { ...pat('Flaps 10 landing', 'a flaps 10 landing'), only: ['C208'] }, { ...pat('Flaps 20 landing', 'a flaps 20 landing'), only: ['C208'] },
      { ...pat('TO/APR flap landing', 'a TO/APR flap landing'), only: ['C208EX'] }, pat('Crosswind landing', 'a crosswind landing'), pat('Power off 180', 'a power off 180 precision landing'),
      pat('Go-around', 'a go-around'), { label: 'Full stop', e: { type: 'landing', kind: 'full stop landing' } }] },
      { g: 'Pattern takeoffs', items: [{ label: 'Normal T/O', to: 'normal' }, { label: 'Short field T/O', to: 'short field' }, { label: 'Soft field T/O', to: 'soft field' }, { label: 'No flap T/O', to: 'no flap' }] }] },
    { tab: 'EPs', groups: [{ g: 'EPS' }, { g: 'Scenarios', items: [sc('Medical emergency + emergency descent', 'a medical emergency with an emergency descent'),
      sc('Wake turbulence', 'wake turbulence'), sc('Autopilot trim runaway', 'an autopilot trim runaway')] }] },
    { tab: 'Mission', groups: [{ g: 'Mission', items: [
      { label: 'Patrol call…', sheet: 'patrol' }, { label: 'PA demo', e: { type: 'demo', what: ['the PA system'] } },
      m('Density altitude ops', 'density altitude operations'), m('Mountain search', 'mountain search techniques'), m('Off airport site selection', 'off airport site selection'),
      m('High & low recons', 'high and low recons'), m('Formation', 'formation flight')] }] },
  ],
  IFR: [
    { tab: 'Depart', groups: [{ g: 'Departure', items: [{ label: 'Clearance…', sheet: 'clearance' }, { label: 'Departure procedure…', sheet: 'dp' }, { label: 'Instrument takeoff', to: 'instrument' },
      { label: 'Normal T/O', to: 'normal' }, { label: 'Short field T/O', to: 'short field' }] }] },
    { tab: 'Maneuvers', groups: [{ g: 'Basic maneuvers', items: [
      m('Standard rate turns', 'standard rate turns'), m('Timed turns', 'timed turns'), m('Compass turns', 'compass turns'), m('Steep turns', 'steep turns under the hood'),
      m('Constant airspeed climbs & descents', 'constant airspeed climbs and descents'), m('Constant rate climbs & descents', 'constant rate climbs and descents'),
      m('Slow flight', 'slow flight under the hood'), m('Stalls', 'stalls under the hood')] },
      { g: 'Recovery', items: [sc('Unusual attitudes', 'an unusual attitude'), { label: 'IIMC (4 C\'s)', e: { type: 'iimc' } }] }] },
    { tab: 'Nav', groups: [{ g: 'Navigation', items: [{ label: 'Hold…', sheet: 'hold' }, { label: 'Tracking & intercepting…', sheet: 'track' }, { label: 'DME arc…', sheet: 'arc' }, sc('Lost comms', 'lost communications')] }, { g: 'FAILS' }] },
    { tab: 'Approach', groups: [{ g: 'Approaches', items: [{ label: 'Start approach…', sheet: 'approach' }] }, { g: 'FAILS' },
      { g: 'After the approach', items: [{ label: 'Missed approach…', sheet: 'missed' }, { label: 'Circle to land…', sheet: 'circle' }, { label: 'Visual approach…', sheet: 'visual' }, { label: 'Full stop', e: { type: 'landing', kind: 'full stop landing' } }, pat('Normal landing', 'a normal landing'),
        pat('Short field landing', 'a short field landing'), pat('Go-around', 'a go-around')] }] },
    { tab: 'EPs', groups: [{ g: 'EPS' }, { g: 'Scenarios', items: [sc('Autopilot trim runaway', 'an autopilot trim runaway'), sc('Medical emergency + emergency descent', 'a medical emergency with an emergency descent')] }] },
  ],
};

// Normal checklists in the order they should be used (persistent strip on the flight screen), named as on the cards:
// GA8 normal checklist REV 1.1 03/2026; Caravan EX and Caravan 208 normal checklists REV 1.4 03/2026.
// The Caravan "Standby Power Check" is a first-flight check inside Before Take-Off, so it is not a separate step.
const CARAVAN_NORMAL = ['Before Starting Engine', 'Starting Engine', 'Before Take-Off', 'Entering Runway', 'Climb', 'Cruise', 'Descent', 'Approach', 'Before Landing', 'After Landing', 'Shutdown & Securing'];
export const CHECKLISTS = {
  GA8: ['Before Starting Engine', 'Starting Engine', 'Before Take-Off', 'On The Runway', 'Climb', 'Cruise', 'Descent', 'Prior to Pattern Entry', 'Before Landing', 'After Landing', 'Securing'],
  C208: CARAVAN_NORMAL, C208EX: CARAVAN_NORMAL,
  NONE: ['Before Starting Engine', 'Starting Engine', 'Before Take-Off', 'Climb', 'Cruise', 'Descent', 'Before Landing', 'After Landing', 'Shutdown'],
};
