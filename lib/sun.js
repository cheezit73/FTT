// Sun times (NOAA algorithm, accurate to about a minute) for splitting flight time into day and night.
// FAR 1.1 night = end of evening civil twilight to beginning of morning civil twilight (sun 6° below the horizon).

const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

/** UTC ms of the moment the sun crosses `altitude` degrees on the given UTC day, rising (am) or setting (pm). */
function crossing(dayMs, lat, lon, altitude, setting) {
  const jd = dayMs / 86400000 + 2440587.5; const n = Math.round(jd - 2451545.0 - 0.0009 + lon / 360);
  const jStar = 2451545.0 + 0.0009 - lon / 360 + n;            // mean solar noon (lon east-positive)
  const M = (357.5291 + 0.98560028 * (jStar - 2451545)) % 360;
  const C = 1.9148 * Math.sin(rad(M)) + 0.02 * Math.sin(rad(2 * M)) + 0.0003 * Math.sin(rad(3 * M));
  const L = (M + C + 180 + 102.9372) % 360;
  const jTransit = jStar + 0.0053 * Math.sin(rad(M)) - 0.0069 * Math.sin(rad(2 * L));
  const dec = Math.asin(Math.sin(rad(L)) * Math.sin(rad(23.4397)));
  const cosH = (Math.sin(rad(altitude)) - Math.sin(rad(lat)) * Math.sin(dec)) / (Math.cos(rad(lat)) * Math.cos(dec));
  if (cosH < -1 || cosH > 1) return null;
  const H = deg(Math.acos(cosH));
  const j = jTransit + (setting ? H : -H) / 360;
  return (j - 2440587.5) * 86400000;
}

/** Night intervals [start, end] (UTC ms) that overlap the window, for a place. rule: 'civil' (FAR 1.1) or 'sunset'. */
export function nightIntervals(t0, t1, lat, lon, rule = 'civil') {
  const alt = rule === 'sunset' ? -0.833 : -6;
  const out = [];
  for (let d = Math.floor(t0 / 86400000) - 1; d <= Math.floor(t1 / 86400000) + 1; d++) {
    const dusk = crossing(d * 86400000 + 43200000, lat, lon, alt, true);
    const dawn = crossing((d + 1) * 86400000 + 43200000, lat, lon, alt, false);
    if (dusk && dawn) out.push([dusk, dawn]);
  }
  return out;
}

/** Milliseconds of [a, b] that fall at night. */
export function nightMs(a, b, lat, lon, rule = 'civil') {
  let n = 0;
  for (const [s, e] of nightIntervals(a, b, lat, lon, rule)) n += Math.max(0, Math.min(b, e) - Math.max(a, s));
  return Math.min(n, b - a);
}

/** Local clock time of sunset / end of civil twilight, for display. */
export function sunTimes(t, lat, lon) {
  const day = Math.floor(t / 86400000) * 86400000 + 43200000;
  return { sunset: crossing(day, lat, lon, -0.833, true), civilDusk: crossing(day, lat, lon, -6, true) };
}
