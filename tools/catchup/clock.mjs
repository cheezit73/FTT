// Local clock time for log timestamps. The offset comes from the data log itself (G1000 "UTCOfst" column),
// so times are right in any time zone and across daylight-saving changes.
let OFFSET_MIN = null;
export function setOffset(rows) {
  const o = rows.find(r => r.UTCOfst)?.UTCOfst; const m = o && o.match(/^([+-])(\d{1,2}):?(\d{2})/);
  OFFSET_MIN = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null;
}
export const offsetMin = () => OFFSET_MIN;
/** "HH:MM:SS" local time for a UTC ms timestamp (the log's offset if known, else this computer's). */
export function clock(t) {
  if (OFFSET_MIN == null) return new Date(t).toTimeString().slice(0, 8);
  return new Date(t + OFFSET_MIN * 60000).toISOString().slice(11, 19);
}
/** UTC ms for a local date + "HH:MM[:SS]" in the log's time zone. */
export function atLocal(date, hhmm) {
  const s = hhmm.length === 5 ? hhmm + ':00' : hhmm;
  return Date.parse(`${date}T${s}Z`) - (OFFSET_MIN ?? -new Date(`${date}T12:00:00`).getTimezoneOffset()) * 60000;
}
