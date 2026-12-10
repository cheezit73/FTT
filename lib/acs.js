// FAA Airman Certification Standards used to check maneuvers flown, from the aircraft's own data.
// Commercial Pilot – Airplane ACS (FAA-S-ACS-7B, Nov 2023) and Instrument Rating – Airplane ACS (FAA-S-ACS-8C, Nov 2023).
// tol = allowed deviation; unit = how it reads in a note. All checks are suggestions the instructor accepts or not.

export const ACS = {
  steepTurn: { ref: 'Commercial ACS V.A (steep turns)', params: {
    alt: { tol: 100, unit: 'ft', say: 'altitude' },
    bank: { tol: 5, unit: '°', say: 'bank (50°)' },
    ias: { tol: 10, unit: 'kt', say: 'airspeed' },
    rollout: { tol: 10, unit: '°', say: 'roll-out heading' } } },
  slowFlight: { ref: 'Commercial ACS VII.A (slow flight)', params: {
    alt: { tol: 50, unit: 'ft', say: 'altitude' },
    hdg: { tol: 10, unit: '°', say: 'heading' },
    ias: { tol: 5, unit: 'kt', say: 'airspeed' } } },
  stall: { ref: 'Commercial ACS VII.B/C (stalls)', params: {
    hdg: { tol: 10, unit: '°', say: 'heading' } } },
  hold: { ref: 'Instrument ACS IV.A (holding)', params: {
    alt: { tol: 100, unit: 'ft', say: 'altitude' },
    ias: { tol: 10, unit: 'kt', say: 'airspeed' } } },
  approach: { ref: 'Instrument ACS VI.A/B (approaches)', params: {
    lat: { tol: 0.75, unit: ' scale', say: 'course (¾-scale CDI)', pct: true },
    vert: { tol: 0.75, unit: ' scale', say: 'glidepath (¾-scale)', pct: true },
    ias: { tol: 10, unit: 'kt', say: 'airspeed' } } },
};

// The instructor's grading rule (option A, 2026-12-09):
//   Exceeds — every parameter stayed within 10% of its tolerance (very tight)
//   Meets — within tolerance, or a slip no more than 50% beyond it that was corrected within 10 s
//   Meets + improvement line — more than 50% beyond the tolerance at any point, or outside it for more than 10 s
//   NI — more than 50% beyond the tolerance for more than 10 s
export const RULE = { exceeds: 0.10, big: 1.5, longOut: 10 };
export const ORDER = { E: 3, M: 2, 'M+': 1, NI: 0 };

/** One parameter measured over a maneuver: max deviation, longest stretch outside tol, longest stretch > 50% beyond tol. */
export function rate(v, tol) {
  if (!v || v.max == null || isNaN(v.max)) return null;
  if (v.max <= tol * RULE.exceeds) return 'E';
  if ((v.longestBig || 0) > RULE.longOut) return 'NI';
  if (v.max > tol * RULE.big || (v.longest || 0) > RULE.longOut) return 'M+';
  return 'M';
}
export const worst = rs => rs.filter(Boolean).reduce((a, r) => (a == null || ORDER[r] < ORDER[a] ? r : a), null);
