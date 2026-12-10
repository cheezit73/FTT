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

// The instructor's grading rule (2026-12-09):
//   Exceeds — every parameter stayed within 10% of its tolerance (very tight)
//   Meets — within tolerance throughout
//   Meets + improvement line — outside tolerance but never more than 50% over (also covers being out, by any amount, for over 10 s)
//   NI — more than 50% over tolerance
export const RULE = { exceeds: 0.10, admonish: 1.5, longOut: 10 };
export const ORDER = { E: 3, M: 2, 'M+': 1, NI: 0 };

/** One parameter: {max, outSecs} against its tolerance. */
export function rate(max, tol, outSecs = 0) {
  if (max == null || isNaN(max)) return null;
  if (max <= tol * RULE.exceeds) return 'E';
  if (max <= tol) return 'M';
  if (max <= tol * RULE.admonish) return 'M+';
  return 'NI';
}
export const worst = rs => rs.filter(Boolean).reduce((a, r) => (a == null || ORDER[r] < ORDER[a] ? r : a), null);
