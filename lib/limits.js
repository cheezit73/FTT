// Aircraft limits and target speeds used to check G1000 data, from the FAA-approved flight manuals.
//   C208   Cessna 208 Caravan (675 SHP, PT6A-114A), POH/AFM 208PHBUS Section 2 & 4; EP speeds from the operator's one-page checklist
//   C208EX Cessna 208B Grand Caravan EX (867 SHP, PT6A-140), POH/AFM 208BPHCUS Sections 2, 3, 4
//   KA200  Beech A200 (King Air 200) with Blackhawk PT6A-52 (STC SA10824SC, AFMS 200708M supersedes the engine limits), A200 AFM Sections I–III
// Weight-dependent speeds are taken at 80% of maximum takeoff weight (instructor's choice, 2026-12-09).
// Limits are [value, seconds allowed above it] where a manual time-limits a band; null = no time allowance.
// Department SOP for both Caravans (instructor, 2026-12-09): about 5 NM from the IAF, or on a 5 NM base leg on vectors,
// configure with approach flaps, prop 1900 and about 1,200–1,300 ft-lb for 120 KIAS on the intermediate segments.
// Touchdown smoothness from the peak G the G1000 logs (1 sample a second, so it reads lower than a real accelerometer peak).
// Bands set by the instructor from the fleet's own landings (2026-12-10); not a manufacturer hard-landing limit.
export const TOUCHDOWN_SCALE = {
  caravan: [1.10, 1.17, 1.26, 1.38, 1.55],   // spring-steel gear
  kingair: [1.08, 1.14, 1.22, 1.32, 1.45],   // oleo struts
};
export const TOUCHDOWN_GRADES = [
  { name: 'Butter', icon: '🧈', say: 'a butter-smooth touchdown' },
  { name: 'Smooth', icon: '✨', say: 'a smooth touchdown' },
  { name: 'Firm', icon: '👍', say: 'a firm touchdown' },
  { name: 'Arrival', icon: '📦', say: 'a firm arrival; work on the flare to soften the touchdown' },
  { name: 'Debrief', icon: '😬', say: 'a hard touchdown; work on the flare and arresting the sink rate before touchdown' },
  { name: 'Maintenance', icon: '🔧', say: 'a hard landing that should be reported to maintenance for an inspection decision' },
];
export function touchdownGrade(g, L) {
  const b = TOUCHDOWN_SCALE[L?.twin ? 'kingair' : 'caravan']; let k = 0; while (k < b.length && g > b[k]) k++;
  return TOUCHDOWN_GRADES[k];
}
export const CARAVAN_APPROACH_SOP = { ias: 120, torque: [1200, 1300], np: 1900 };
export const LIMITS = {
  C208: {
    name: 'C-208 (675 SHP)', mtow: 8000, w: 6400,
    torque: { unit: 'ft-lb', max: 1865, transient: [2400, 20] },
    itt: { start: [1090, 2], takeoff: 805, takeoffTimed: [765, 300], climb: 765, cruise: 740, idle: 685, transient: [850, 2] },
    ng: { max: 101.6, transient: [102.6, 2] },
    np: { max: 1900, transient: 2090, approach: 1900 },
    fuelImbalanceLb: 200, g: { up: 3.8, flaps: 2.4 }, crosswind: 20,
    vmo: 175, va: 135, vfe: { '10': 175, '20': 150, full: 125 },
    ap: { approachMinAgl: 200, otherMinAgl: 800, rawIlsMinAgl: 400, maxIas: 175, minIas: 80 },
    speeds: {
      rotate: [70, 75], takeoffClimb: [85, 95], cruiseClimb: [115, 125], vy: 107, vx: 90,
      approachUp: [95, 110], approachFull: [75, 85], shortField: 78, balked: 77,
      glide: 89, epInitial: 95, efato: [85, 95], forcedLandingUp: 95, forcedLandingFull: 80, precautionary: [80, 85],
    },
  },
  C208EX: {
    name: '208B EX (867 SHP)', mtow: 8807, w: 7046,
    torque: { unit: 'ft-lb', max: 2397, transient: [2600, 20] },
    itt: { start: [1090, 2], takeoff: 850, takeoffTimed: [825, 300], climb: 825, cruise: 805, idle: 700, transient: [905, 20] },
    ng: { max: 103.7, transient: [105.4, 20] },
    np: { max: 1900, transient: 1940, approach: 1900 },
    fuelImbalanceLb: 200, g: { up: 3.8, flaps: 2.4 }, crosswind: 20,
    vmo: 175, va: 132, vfe: { toapr: 150, land: 125 },
    ap: { approachMinAgl: 200, otherMinAgl: 800, rawIlsMinAgl: 400, maxIas: 175, minIas: 80 },
    speeds: {
      takeoffClimb: [90, 100], cruiseClimb: [110, 120], vy: 108, vx: 78,
      approachUp: [100, 115], approachFull: [75, 85], shortField: 78, balked: 80,
      glide: 84, epInitial: 95, efato: [90, 100], forcedLandingUp: 100, forcedLandingFull: 80, precautionary: [80, 85],
    },
  },
  KA200: {
    name: 'King Air 200 (PT6A-52)', mtow: 12500, w: 10000, twin: true,
    // torque in % (100% = 2,230 ft-lb); logs in ft-lb are converted
    torque: { unit: '%', ftlb100: 2230, max: 100, transient: [123, 5] },
    itt: { start: [1000, 5], takeoff: 820, climb: 775, cruise: 820, idle: 750, transient: [850, 20] },
    ng: { max: 104, transient: null },
    np: { max: 2000, transient: 2200, coupledIlsAvoid: [1750, 1850] },
    fuelImbalanceLb: 1000, g: { up: 3.17, flaps: 2.0 }, crosswind: 25,
    vmo: 260, va: 181, vfe: { approach: 199, full: 146 }, vle: 181, vloRetract: 163,
    ap: { approachMinAgl: 200, otherMinAgl: 200, rawIlsMinAgl: null, maxIas: 260 },
    speeds: { vmca: 86, vsse: 104, vxse: 115, vyse: 121, vx: 100, vy: 125, approach: 103, balked: 100 },
  },
};

/** The limits for an aircraft type from the private aircraft list ('C208', 'C208EX', or a King Air by model). */
export function limitsFor(a) {
  if (!a) return null;
  if (LIMITS[a.type]) return { key: a.type, ...LIMITS[a.type] };
  if (/KA-?200/i.test(a.model || '')) return { key: 'KA200', ...LIMITS.KA200 };
  return null;
}
