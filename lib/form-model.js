// Training form item list, mapped 1:1 to the official XFA field names.
// grade: XFA grade field; check: XFA checkbox field for the item; kids: sub-items.

const L = (code, label, kids) => ({ code, label, kids });

const A = [
  ['Oral/Written', ['Certificates/Documents', 'Performance/Limitations', "Airspace/FAR's/AIM", 'POH']],
  ['Pre/Post Flight', ['A/C inspection', 'Flight deck prep', 'Checklist use', 'Parking']],
  ['Ground Operations', ['Engine starting', 'Taxiing', 'Airport signs/markings']],
  ['Takeoff/Departure', ['Before takeoff checks', 'Normal', 'Crosswind', 'Short-field', 'Soft-field', 'Aborted/takeoff roll']],
  ['Approach/Landing', ['Normal', 'Crosswind', 'Short-field', 'Soft-field', 'Precision', 'Aborted/go-around', 'Emergency descent', 'Emergency landing', 'After landing checks']],
  ['Traffic Patterns', ['Flight path', 'Traffic awareness', 'Communications', 'Prelanding checks']],
  ['Emergency Procedures', ['Engine failure', 'In-flight fire', 'Icing', 'Electrical']],
  ['Slow Flight/Stalls', ['Deceleration/acceleration', 'Minimum controllable airspeed', 'Diverted attention', 'Stalls/recoveries', 'Spin awareness']],
  ['Operational Maneuvers', ['Steep turns', 'Ground reference', 'Chandelle', 'Use of P.A.', 'Mountain search techniques', 'Density altitude operations',
    ['Patrol operations', ['Altitude', 'Collision avoidance', 'Noise abatement']],
    ['Off airport', ['Site selection', 'High recon/Low recon', 'Approach/Landing', 'Departure']],
    'Formation flight']],
  ['Night Operations', ['Preflight actions', 'Flight procedures', 'A/C - APT lighting']],
  ['Systems & Equipment', ['Normal operation', 'Malfunctions', 'Oxygen system']],
];

const B = [
  ['Oral/Written', ['Obtain/analyze weather', 'IFR flight planning', 'IFR systems/equipment', 'Charts/procedures']],
  ['Pre/Post Flight', ['Checklist use', 'Avionics/inst. set', 'Inst. check during taxi']],
  ['Communications', ['Copy clearance', 'Proper phraseology', 'ATC instructions', 'Lost communications']],
  ['IFR Navigation', ['Time, speed, distance', ['VOR/GPS/DME navigation', ['Intercept/tracking', 'Position']]]],
  ['Basic Maneuvers', [['Turns', ['Standard rate', 'Timed', 'Compass', 'Steep']], ['Climbs/descents', ['Constant airspeed', 'Constant rate']],
    'I.T.O. (Instrument Takeoff)', 'IMC transition', 'Slow flight', 'Stalls/recoveries']],
  ['Holding Procedures', ['Entry', 'Pattern']],
  ['Approaches', [['Non-precision', ['Timing', 'Airspeed', 'Altitude', 'Track', 'Procedures'], 'GRADE7BA'],
    ['Precision', ['Timing', 'Airspeed', 'Altitude', 'Track', 'Procedures'], 'GRADE7BB'], 'Circling approach', 'Missed approach']],
  ['Emergencies', ['Unusual attitudes', ['Partial panel', ['Basic maneuvers', 'Approaches', 'Unusual attitudes']]]],
  ['Flight Level 180 Operations', ['Planning/procedures', 'Avionics/equipment', 'Emergencies']],
];

const letters = 'abcdefghijklmnopqrstuvwxyz';
const LET = letters.toUpperCase();

function build(sec, list) {
  return list.map(([label, subs], i) => {
    const n = i + 1;
    const ev = { id: `${sec}.${n}`, label, grade: `GRADE${n}${sec}`, items: [] };
    subs.forEach((s, j) => {
      const [slabel, kids, subGrade] = Array.isArray(s) ? s : [s, null, null];
      const it = { id: `${sec}.${n}.${letters[j]}`, label: slabel, check: `${sec}${n}${LET[j]}` };
      if (subGrade) it.grade = subGrade;
      if (kids) it.items = kids.map((k, m) => ({ id: `${it.id}.${m + 1}`, label: k, check: `${it.check}${LET[m]}` }));
      ev.items.push(it);
    });
    return ev;
  });
}

export const FORM = {
  A: { title: 'VISUAL FLIGHT', events: build('A', A) },
  B: { title: 'INSTRUMENT FLIGHT', events: build('B', B) },
  C: { title: 'OVERALL EVALUATION', grade: 'GRADEC',
       items: ['Safety practices', 'Collision avoidance', 'Judgement', 'Flight skills/smoothness', 'Attitude']
         .map((label, i) => ({ id: `C.${i + 1}`, label, check: `C${i + 1}CK` })) },
};

// Header and page 2 fields
export const HEADER = {
  date: 'FLIGHTDT', pilot: 'PILOTNME', id: 'IDNUM', aircraft: 'CRAFTNUM',
  totalHrs: 'TTLHRS', contactDay: 'CONHRSD', contactNight: 'CONHRSN', hoodDay: 'HOODHRSD', hoodNight: 'HOODHRSN',
  mountainHrs: 'MTNHRS', groundHrs: 'GRNDHRS',
  annual: 'ANNUAL', semiAnnual: 'SEMIANN', flightReview: 'FLTREVEW', quarterly: 'QRTERLY', remedial: 'REMEDIAL',
  phase: 'PHASE', phaseNum: 'PHASENUM', other: 'OTHER', otherText: 'OTHERTXT',
  sat: 'PERSAT', unsat: 'PERUNSAT', seeReverse: 'CREVERSE',
  comments: 'COMMENTS', restrict: 'RESTRICT', rNone: 'NONE', rNoChange: 'NOCHANGE', rReviewed: 'REVIEWED',
  pilotInit: 'PILOTINI', supInit: 'SUPSINI', trainInit: 'TRAININI',
};

export const GRADES = {
  recurrent: ['NR', 'D', 'NI', 'M', 'E'],
  phase: ['NR', 'D', '1', '2', '3', '4', '5'],
};

// Every grade field and checkbox name, in form order.
export function allFieldNames() {
  const out = [];
  for (const s of ['A', 'B']) for (const ev of FORM[s].events) {
    out.push(ev.grade);
    for (const it of ev.items) {
      out.push(it.check); if (it.grade) out.push(it.grade);
      for (const k of it.items || []) out.push(k.check);
    }
  }
  out.push(FORM.C.grade, ...FORM.C.items.map(i => i.check));
  return out;
}
