// Closing paragraph, recommendation, phase hours block and signature, in the instructor's style
// (project doc "Closing Paragraph Style").
// Built only from: logged entries, grades, notes tagged strength/work, and toggles.
import { buildBody, clean } from './narrative.js';

const list = a => a.length <= 1 ? (a[0] || '') : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')}, and ${a[a.length - 1]}`;
const lc = s => s ? s[0].toLowerCase() + s.slice(1) : s;
const noDot = s => String(s).trim().replace(/[.!]+$/, '');

function allEntries(f) { return f.sorties.flatMap(s => s.entries); }

/** What the flight was about, from what was logged. */
export function focusOf(f) {
  const E = allEntries(f); const n = t => E.filter(e => e.type === t).length;
  const parts = [];
  const appr = n('approach'), eps = n('ep') + E.filter(e => e.type === 'scenario').length;
  if (E.some(e => /patrol|call|pursuit/i.test(JSON.stringify(e)))) parts.push('patrol operations');
  if (appr >= 2) parts.push(E.some(e => e.type === 'approach' && /hand|raw|partial/i.test(e.mode || '')) ? 'instrument approaches with and without automation' : 'instrument approach procedures');
  else if (appr === 1 && n('hold')) parts.push('instrument procedures');
  if (eps >= 2) parts.push('emergency procedures');
  if (n('maneuvers')) parts.push('air work maneuvers');
  if (n('pattern')) parts.push('specialty take offs and landings');
  return parts.slice(0, 3);
}

/** Overall verdict from the grades. */
export function verdictOf(f) {
  const g = Object.values(f.grades || {}).filter(x => x && x !== 'NR' && x !== 'D');
  if (g.some(x => x === 'NI' || x === '1' || x === '2')) return 'rough';
  if (g.length && g.filter(x => x === 'E' || x === '5' || x === '4').length >= Math.max(2, g.length / 2)) return 'great';
  return 'good';
}

function notesOf(f, kind) {
  return allEntries(f).flatMap(e => (e.notes || []).filter(n => n.kind === kind).map(n => n.text))
    .concat((f.closing?.[kind === 'strength' ? 'strengths' : 'workItems'] || []));
}

function workSentence(t) {
  const s = clean(t);
  return /^(remember|continue|make sure|review|going forward|on your next|keep|you need|i would like|study|be sure|focus)/i.test(s) ? s : 'Continue to work on ' + lc(s);
}

/** Checklist usage. Every checklist is a flow backed up by the checklist, except Before Take-Off, a read-do.
 * Flow only (no time for the backup) is acceptable and not counted against the pilot. Missed, or Before Take-Off
 * done from memory, counts against. EP follow-ups count too. the instructor's rating wins over the suggestion. */
export function checklistSummary(f) {
  const how = m => m.how || (m.ok === false ? 'miss' : 'both');
  const marks = (f.checklist?.marks || []).map(m => ({ name: m.name, how: how(m) }));
  for (const e of f.sorties.flatMap(s => s.entries)) if (e.type === 'ep' && e.cl) marks.push({ name: `${String(e.name).replace(/^(an?|the) /, '')} emergency`, how: e.cl === 'yes' ? 'both' : 'epNo' });
  const bad = marks.filter(m => ['miss', 'notReadDo', 'epNo'].includes(m.how));
  const good = marks.length - bad.length;
  const r = good / (marks.length || 1);
  const auto = !marks.length ? null : !bad.length ? 'diligent' : r >= 0.85 ? 'good' : r >= 0.6 ? 'inconsistent' : 'poor';
  const uniq = k => [...new Set(bad.filter(m => m.how === k).map(m => m.name.toLowerCase()))];
  return { both: marks.filter(m => m.how === 'both').length, flowOnly: marks.filter(m => m.how === 'flow').length, used: good,
    missedCount: bad.length, missed: [...new Set(bad.map(m => m.name))], flows: uniq('miss'), readDo: uniq('notReadDo').length > 0, eps: uniq('epNo'),
    auto, rating: f.checklist?.rating || auto };
}
export function checklistLine(f) {
  const c = checklistSummary(f); if (!c.rating) return '';
  const parts = [];
  if (c.flows.length) parts.push(`the ${list(c.flows)} flow${c.flows.length > 1 ? 's' : ''} and checklist${c.flows.length > 1 ? 's' : ''}`);
  if (c.eps.length) parts.push(`the checklist follow-up on the ${list(c.eps.map(x => x.replace(/ emergency$/, '')))}`);
  const readDo = c.readDo ? 'the before take-off checklist was run from memory instead of as a read-do' : '';
  const miss = [parts.length ? `you missed ${list(parts)}` : '', readDo].filter(Boolean).join(', and ');
  const fwd = 'make sure every flow check is backed up with the checklist and the before take-off checklist is run as a read-do.';
  return {
    diligent: 'Your flow checks and checklist usage were diligent throughout the flight.',
    good: `Your flow checks and checklist usage were good overall${miss ? `, but ${miss}` : ''}. Going forward ${fwd}`,
    inconsistent: `Your flow checks and checklist usage were inconsistent today${miss ? `; ${miss}` : ''}. Checklist use is a critical safety item, so ${fwd}`,
    poor: `Your flow checks and checklist usage need significant improvement${miss ? `; ${miss}` : ''}. Checklist discipline is a critical safety item and I expect every flow check to be backed up with the checklist and the before take-off checklist to be run as a read-do.`,
  }[c.rating] || '';
}

export function buildClosings(f) {
  const name = f.trainee.first; const T = f.closing?.toggles || {};
  const focus = focusOf(f); const v = verdictOf(f);
  const strengths = notesOf(f, 'strength').map(clean);
  // raw work items ("being faster on…") merge into one "Continue to work on …" sentence; full sentences stay as typed
  const rawW = notesOf(f, 'work');
  const verbish = /^(remember|continue|make sure|review|going forward|on your next|keep|you need|i would like|study|be sure|focus)/i;
  const plain = rawW.filter(t => !verbish.test(t.trim())).map(t => lc(noDot(t.trim())));
  const work = rawW.filter(t => verbish.test(t.trim())).map(clean);
  if (plain.length) work.unshift(`Continue to work on ${list(plain)}.`);
  const phaseN = f.evalType?.phase;
  const lead = [];
  if (T.annualNight) lead.push(`${name}, this flight satisfies your Annual Night requirement.`);
  if (T.annualMountain) lead.push(`${name}, this flight satisfies your Annual Mountain requirement.`);
  const opener = lead.length ? '' : `${name}, `;
  const verdict = { good: 'overall you did a good job today.', great: 'you flew very well today.', rough: "today's flight was a little rough." }[v];
  const enc = v === 'rough' ? 'I look forward to our next flight.' : 'Keep up the good work!';

  // situational lines (only when the instructor set the toggle)
  const sit = [];
  if (T.firstOfPhase && phaseN) sit.push(`this was our first flight together for Phase ${phaseN} and your overall performance was ${v === 'rough' ? 'a good start' : 'good'}. Phase ${phaseN} will be challenging at times and the key to success is to maintain a positive attitude, learn from each flight, and apply those lessons to improve the next!`);
  if (T.backAfterBreak) sit.push(`you flew ${v === 'rough' ? 'a little rusty' : 'well'} today after a break and knocked some rust off.`);
  if (T.realWorldIMC) sit.push(`today's flight was a real world IFR flight in IMC conditions and you demonstrated competent performance in the real world environment.`);
  if (T.finalOfPhase && phaseN) {
    const sk = { 'patrol operations': 'patrol', 'emergency procedures': 'emergency', 'instrument approach procedures': 'instrument',
      'instrument approaches with and without automation': 'instrument', 'instrument procedures': 'instrument', 'air work maneuvers': 'air work',
      'specialty take offs and landings': 'take off and landing' };
    const skills = [...new Set(focus.map(x => sk[x]).filter(Boolean))];
    sit.push(`today was your final Phase ${phaseN} flight${skills.length ? ` and you put together the ${list(skills)} skills we have worked on throughout the phase` : ''}.`);
  }
  if (T.lastBeforeCheckride && phaseN) sit.push(`you have one more training flight before your Phase ${phaseN} checkride.`);

  const head = lead.join(' ');
  const join = (...xs) => xs.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  const CLs = checklistSummary(f).rating;
  const short0 = join(head, lead.length
    ? (v === 'rough' ? '' : 'Good job!')
    : v === 'great' ? `${name} great flight today!` : v === 'rough' ? `${name}, ${verdict} ${work[0] || ''}` : `${name} you did a good job flying today keep up the good work!`);

  const short = CLs && CLs !== 'diligent' ? join(short0, checklistLine(f)) : short0;
  const firstLine = sit.length ? opener + sit[0] : opener + verdict;
  const CL = checklistLine(f);
  const standard = join(head, firstLine.replace(/^, /, ''), sit.length > 1 ? sit.slice(1).map(s => s[0].toUpperCase() + s.slice(1)).join(' ') : '',
    sit.length ? cap(verdict) : '', CL, work.slice(0, 2).join(' '), enc);

  const focusLine = focus.length ? `today's flight focused on ${list(focus)}.` : '';
  const detailed = join(head, sit.length ? firstLine : (focusLine ? opener + focusLine : firstLine),
    sit.slice(1).map(cap).join(' '), (sit.length || !focusLine) ? '' : cap(verdict), sit.length ? cap(verdict) : '',
    strengths.join(' '), CL, work.join(' '), T.appreciateAttitude ? 'I appreciate your positive attitude.' : '', enc);

  return { short: fixName(short, name), standard: fixName(standard, name), detailed: fixName(detailed, name),
    basis: { focus, verdict: v, strengths, work, toggles: T } };
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const fixName = (s, name) => s.replace(new RegExp(`^${name}, ([a-z])`), (m, c) => `${name}, ${c}`);

export function recommendation(f) {
  const r = f.recommendation; if (!r || !r.kind) return '';
  const n = f.evalType?.phase; const name = f.trainee.first;
  if (r.kind === 'endOfPhase') {
    const rem = phaseRemaining(f);
    const head = rem > 0.05 ? `Although you have ${rem.toFixed(1)} Phase ${n} hours remaining, we have covered all required items per 100.7.`
      : `${name} you have used all of your allotted flight hours for PHASE ${n} and we have covered all required items per 100.7.`;
    return `${head} You have demonstrated satisfactory performance in all areas and I have recommended to the Chief Pilot that you are ready for your Phase ${n} check ride. Good luck!`;
  }
  if (r.kind === 'restriction') {
    // r: { restriction: 'crosswind restriction', action: 'be removed completely'|'be raised to 15 knots', basis: 'your handling of a 20 knot direct crosswind for multiple take offs and landings today', caution: bool }
    let s = `Based on ${noDot(r.basis)} I am recommending to the Chief Pilot that your ${r.restriction} ${r.action}.`;
    if (r.caution) s += " Please continue to exercise sound judgment and don't feel pressured to fly beyond conditions you are comfortable with.";
    return s;
  }
  if (r.kind === 'text') return clean(r.text);
  return '';
}

export function phaseUsed(f) { return f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0); }
export function phaseRemaining(f) { return Math.round(((f.phaseHours?.starting ?? 0) - phaseUsed(f)) * 10) / 10; }

export function hoursBlock(f) {
  const n = f.evalType?.phase; if (!n) return '';
  const fmt = x => (Math.round(x * 10) / 10).toFixed(1);
  return `Phase ${n} Hours Starting:        ${fmt(f.phaseHours.starting)}\nPhase ${n} Hours Used:            ${fmt(phaseUsed(f))}\nPhase ${n} Hours Remaining:   ${fmt(phaseRemaining(f))}`;
}

/** Full COMMENTS text. choice: which closing variant, or f.closing.text if the instructor edited it. */
export function buildComments(f) {
  const body = buildBody(f);
  const closings = buildClosings(f);
  const closing = f.closing?.text || closings[f.closing?.choice || 'standard'];
  const parts = [body.text, closing, recommendation(f), hoursBlock(f)];
  if (!f.evalType?.phase) parts.push(`-${f.instructor.first}`);
  parts.push(f.instructor.sig);
  const issues = [...body.issues];
  if (f.evalType?.phase && phaseRemaining(f) < -0.05) issues.push(`Phase ${f.evalType.phase} hours would go below zero (cap exceeded)`);
  return { text: parts.filter(Boolean).join('\n\n'), closings, issues };
}
