// Page 2 narrative engine: turns the in-flight log into the instructor's COMMENTS text.
// Rules: "Narrative Guide" + "Closing Paragraph Style" (project docs).
// Never invents: every clause comes from a logged entry, a note the instructor typed, or a
// toggle he set. Missing essentials are returned as `issues` and marked ⚑ in the text.

/* ---------- Flight log format ----------
flight = {
  trainee: { last, first, id },  date: 'YYYY-MM-DD',  aircraft,
  evalType: { phase: 1|2|3|null, quarterly: bool, annual: bool, other: 'text'|'' },
  seat: 'L',                          // always L/SEAT unless overridden
  ground: ['off airport operations', ...] | 'free text' | null,
  sorties: [ { hours: 2.0, entries: [ entry, ... ] } ],   // one sortie = no sub-headers
  grades: { GRADE1A: 'M', ... },      // XFA field names
  closing: { toggles: {firstOfPhase, backAfterBreak, lastBeforeCheckride, finalOfPhase, annualNight, annualMountain,
             realWorldIMC}, choice: 'short'|'standard'|'detailed', text: 'override' },
  recommendation: { kind: 'endOfPhase'|'restriction'|null, ... },
  phaseHours: { starting: 2.7 },      // used = sum of sortie hours
  instructor: { first: '…', sig: '…' },
}
entry = { type, section?: 'VFR'|'IFR', loc?: 'Folsom Lake'|'KMCC', notes?: [{ kind: 'remember'|'detail'|'strength'|'work', text }], ...typeFields }
types:
  depart     { apt, how: 'VFR departure'|'short field takeoff'|..., dir?: 'East', to?: 'KMCC' }
  proceed    { to }
  maneuvers  { items: ['slow flight','steep turns',...], withinStandards?: bool }
  pattern    { apt, items: ['short field take off and landing','a no flap takeoff', ...] }
  ep         { name: 'an engine failure', outcome: 'proper'|'issue' }   // issue => detail comes from notes
  demo       { what: 'the PA system' }
  scenario   { name: 'IIMC'|'an unusual attitude'|'lost communications'|..., outcome }
  failure    { system: 'GPS'|'AHRS'|'attitude indicator'|'GTN 750'|'PFD'|'autopilot', action: 'fail'|'restore', response? }
  clearance  { apt, to, route: 'RH, RV, V392, HAGAN, MOHOK, KMHR Direct' | departure: 'YUBBA 1 departure' }
  hold       { fix, where?: 'NE of', mode? }
  approach   { name: 'ILS 22L Y', apt, via?, how: 'flew'|'vectors'|'direct', mode, end: 'published missed'|'alternate missed'|'full stop'|'missed approach'|'circle to land RWY 25'|'' }
  landing    { apt?, kind: 'full stop'|'normal landing'|'short field landing', pattern?: 'right downwind' }
  iimc       { outcome? }            // IIMC task: always written near the end of the narrative
  dp         { apt, name: 'ODP'|'YUBBA 1', rwy?, trans? }   // departure procedure
  visual     { apt, rwy? }
  ep.cl      'yes'|'no'  // followed up the memory items with the checklist
  rwy?       on depart / pattern / landing
  free       { text }
  segment    { section: 'VFR'|'IFR' }   // instructor switched segment
*/

const IFR_TYPES = new Set(['clearance', 'approach', 'approachEnd', 'hold', 'dp', 'navtrack']);
const IFR_SCEN = /IIMC|unusual attitude|partial panel|lost comm/i;
const AIRPORT = /^(K[A-Z0-9]{3}|[A-Z0-9]{3})$/;

// --- dictation / typing cleanup (Narrative Guide §11, §17) ---
const FIXES = [
  [/\btrim runway\b/gi, 'trim runaway'], [/\binadvertent IMC\b/gi, 'IIMC'], [/\balternate high voltage\b/gi, 'alternator high voltage'],
  [/\bADIRS computer\b/gi, 'ADC'], [/\bflair\b/gi, 'flare'], [/\bground affect\b/gi, 'ground effect'],
  [/\btodays\b/g, "today's"], [/\bTodays\b/g, "Today's"], [/\bfeet per minute\b/gi, 'FPM'],
  [/\bKHMR\b/g, 'KMHR'], [/\bKHLM\b/g, 'KLHM'], [/\ben route\b/gi, 'enroute'], [/\b(\w+) \1\b/gi, '$1'],
  [/\bminnimum/gi, 'minimum'],
];
export function clean(s) {
  let t = String(s || '').trim().replace(/\s+/g, ' ');
  for (const [re, to] of FIXES) t = t.replace(re, to);
  if (t && !/[.!?]$/.test(t)) t += '.';
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

const list = a => a.length <= 1 ? (a[0] || '') : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')}, and ${a[a.length - 1]}`;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const isApt = s => AIRPORT.test(String(s || ''));
const where = (loc, gnd) => gnd ? `On the ground at ${loc}` : isApt(loc) ? `At ${loc}` : /^(North|South|East|West|Northeast|Northwest|Southeast|Southwest) of |^Near /.test(loc) ? loc : / VOR$| NDB$/.test(loc) ? `Over the ${loc}` : `Over ${loc}`;

function remember(t) {
  let s = clean(t);
  if (!/^(remember|make sure|be careful|be cautious|you need|continue|don't|do not|always)/i.test(s)) s = 'Remember to ' + s[0].toLowerCase() + s.slice(1);
  return s;
}

function inlineNotes(e) {
  return (e.notes || []).filter(n => n.kind === 'remember' || n.kind === 'detail')
    .map(n => n.kind === 'remember' ? remember(n.text) : clean(n.text));
}

/** Render one section's entries into sentences. */
function renderSection(entries, issues, continues = false) {
  const out = []; let prevLoc = null; let i = 0; let first = !continues; let lastType = null;
  const push = (s, e) => {
    for (const n of (e.notes || [])) {
      if (n.kind === 'detail' && /^[a-z,;]/.test(n.text.trim())) s = s.replace(/[.]$/, '') + (/^[,;]/.test(n.text.trim()) ? '' : ' ') + n.text.trim().replace(/[.]$/, '') + '.';
    }
    out.push(s);
    out.push(...(e.notes || []).filter(n => n.kind === 'remember' || (n.kind === 'detail' && !/^[a-z,;]/.test(n.text.trim())))
      .map(n => n.kind === 'remember' ? remember(n.text) : clean(n.text)));
    first = false; lastType = e.type; if (e.loc && e.type !== 'proceed') prevLoc = e.loc + (e.gnd ? '*' : '');
  };
  const seenAppr = new Set();

  while (i < entries.length) {
    const e = entries[i];
    const locKey = e.loc ? e.loc + (e.gnd ? '*' : '') : null;
    const locLead = e.loc && locKey !== prevLoc ? where(e.loc, e.gnd) + ' ' : '';
    const afterMove = ['depart', 'proceed'].includes(lastType) && !locLead;
    if (e.say) { push(clean(e.say), e); i++; continue; } // the instructor's own wording for this entry wins
    switch (e.type) {
      case 'depart': {
        let s; const rw = e.rwy ? ` RWY ${e.rwy}` : '';
        if (/departure/i.test(e.how || '')) s = `At ${e.apt} you performed a ${e.how}${e.rwy ? ` from RWY ${e.rwy}` : ''}${e.dir ? ` to the ${e.dir}` : ''}`;
        else s = `You departed ${e.apt}${rw}${e.how ? ` with ${/^[aeiou]/i.test(e.how) ? 'an' : 'a'} ${e.how}` : ''}`;
        if (e.to) s += ` and proceeded to ${e.to}`;
        const nx = entries[i + 1];
        if (nx && nx.type === 'dp' && !(e.notes || []).length) { s += ` and flew ${dpText(nx, !!e.rwy)}`; push(s + '.', nx); i += 2; continue; }
        push(s + '.', e); break;
      }
      case 'dp': push(`You ${first ? '' : 'then '}flew ${dpText(e, false)}.`, e); break;
      case 'patrol': push(`${e.place ? (e.city ? `Over ${e.place}` : `At ${e.place}`) + ' you' : 'You'} responded to a simulated patrol call.`, e); break;
      case 'navtrack': push(e.what === 'arc'
          ? `You ${first ? '' : 'then '}flew the ${e.dme ? e.dme + ' DME ' : 'DME '}arc off ${/ VOR$| NDB$/.test(e.fix) ? 'the ' : ''}${e.fix}${e.nav === 'green' ? ' on green needles' : ''}.`
          : `You ${first ? '' : 'then '}performed tracking and intercepting of ${e.radial ? `the ${String(e.radial).padStart(3, '0')} radial` : 'radials'} off the ${e.fix}${e.nav === 'green' ? ' on green needles' : ''}.`, e); break;
      case 'visual': push(`You ${first ? '' : 'then '}flew a visual approach${e.rwy ? ` to RWY ${e.rwy}` : ''}${e.apt ? ` at ${e.apt}` : ''}.`, e); break;
      case 'proceed': push(`You ${first ? '' : 'then '}proceeded to ${e.to}.`, e); break;
      case 'maneuvers': {
        // merge consecutive maneuver taps with no notes in between
        const items = [...e.items]; let within = e.withinStandards; let j = i + 1;
        while (!(e.notes || []).length && j < entries.length && entries[j].type === 'maneuvers' && (entries[j].loc || null) === (e.loc || null)) {
          items.push(...entries[j].items); within = within && entries[j].withinStandards; if ((entries[j].notes || []).length) { j++; break; } j++;
        }
        const last = entries[j - 1];
        push(`${locLead || ''}${locLead ? 'you' : 'You'} performed ${list(items)}${within ? ', all within standards' : ''}.`, last);
        i = j; continue;
      }
      case 'pattern': {
        const items = [...e.items]; let j = i + 1;
        while (!(entries[j - 1].notes || []).length && j < entries.length && entries[j].type === 'pattern' && (entries[j].apt || e.apt) === e.apt && (entries[j].rwy || '') === (e.rwy || '')) { items.push(...entries[j].items); j++; }
        const rws = [...new Set(entries.slice(i, j).map(x => x.rwy).filter(Boolean))];
        push(`${e.apt ? `At ${e.apt} you` : 'You'} performed ${list(items)}${rws.length === 1 ? ` on RWY ${rws[0]}` : ''}.`, entries[j - 1]); i = j; continue;
      }
      case 'ep': {
        // group consecutive EPs with no notes and the same outcome
        const names = [e.name]; let j = i + 1;
        while (!(entries[j - 1].notes || []).length && j < entries.length && entries[j].type === 'ep' && (entries[j].loc || null) === (e.loc || null) && entries[j].outcome !== 'issue' && e.outcome !== 'issue' && entries[j].cl === e.cl) { names.push(entries[j].name); j++; }
        const last = entries[j - 1];
        const lead = locLead ? locLead + 'I' : afterMove ? 'Enroute I' : first ? 'I' : 'I then';
        let s = `${lead} simulated ${list(names)}`;
        const many = names.length > 1 ? (names.length === 2 ? ' for both' : ' for each') : '';
        if (e.outcome !== 'issue') {
          if (e.cl === 'yes') s += `, and you performed the memory items and followed up with the checklist${many}.`;
          else if (e.cl === 'no') s += `, and you performed the memory items but did not follow up with the checklist${many}.`;
          else s += names.length > 1 ? `, and you performed the proper procedures for ${names.length === 2 ? 'both' : 'each'}.` : ' and you performed the proper procedure.';
        } else s += '.' + (e.cl === 'yes' ? ' You followed up with the checklist.' : e.cl === 'no' ? ' You did not follow up with the checklist.' : '');
        push(s, last); i = j; continue;
      }
      case 'demo': push(`${locLead ? locLead + 'I' : 'I'} demonstrated the use of ${list([].concat(e.what))}.`, e); break;
      case 'scenario': {
        const lead = locLead ? locLead + 'I' : first ? 'I' : 'I then';
        const n = /IIMC/i.test(e.name) ? 'IIMC' : e.name;
        push(e.outcome === 'issue' ? `${lead} simulated ${n}.` : `${lead} simulated ${n} which you performed the proper procedure for.`, e); break;
      }
      case 'failure': {
        if (e.action === 'restore' && e.system === 'reversionary mode') { push('You then returned the displays to normal mode.', e); break; }
        if (e.action === 'restore') { push(`I then restored your ${e.system.replace(/ (disconnect|servo)$/, '')}.`, e); break; }
        const rev = e.system === 'reversionary mode';
        const lead = locLead ? locLead + 'I' : afterMove ? 'Enroute I' : first ? 'I' : 'I then';
        const inst = /indicator|gyro|vacuum|servo/i.test(e.system);
        let s = rev ? `${lead} had you select reversionary mode` : /disconnect$/.test(e.system) ? `${lead} simulated an ${e.system}` : inst ? `${lead} simulated ${/^[aeiou]/i.test(e.system) ? 'an' : 'a'} ${e.system.replace(/ servo$/, ' servo')} failure` : `${lead} failed your ${e.system}`;
        // a failure followed by the approach finish reads as one sentence (the instructor's style)
        const nx = entries[i + 1];
        if (nx && nx.type === 'approachEnd' && !(e.notes || []).length) {
          s += ` and you ${endClause(nx, issues).replace(/^(hand flew|flew)/, '$1 the approach')}`; push(s + '.', nx); i += 2; continue;
        }
        push(s + (e.response ? ` and you ${e.response}` : '') + '.', e); break;
      }
      case 'approachEnd': {
        const c = endClause(e, issues);
        push(`You then ${c.startsWith('hand flew') ? 'hand flew the approach' + c.slice('hand flew'.length) : 'flew the approach ' + c.slice(5)}.`, e); break;
      }
      case 'clearance': {
        const via = e.route || e.departure || '';
        push(`At ${e.apt} I issued you a clearance to ${e.to}${via ? ` via ${/departure/i.test(via) ? 'the ' : ''}${via}` : ''}.`, e); break;
      }
      case 'hold': push(`${first ? 'I' : 'I then'} had you hold ${e.where ? e.where + ' ' : 'at '}${/ VOR$| NDB$/.test(e.fix) ? 'the ' : ''}${e.fix}${e.nav === 'green' ? ' on green needles' : ''}${e.mode ? ` which you flew ${e.mode}` : ''}.`, e); break;
      case 'approach': {
        const nm = (seenAppr.has(e.name) ? 'another ' : 'the ') + e.name; seenAppr.add(e.name);
        const nx = entries[i + 1];
        if (e.open && nx && nx.type === 'approachEnd' && !(e.notes || []).length) { // started and finished back to back: one sentence
          const intoApt = e.apt ? ` into ${e.apt}` : ''; const then = first ? '' : 'then ';
          const c = endClause(nx, issues);
          const tail = c.startsWith('hand flew') ? 'which you ' + c : 'which you ' + c;
          let s;
          if (e.how === 'direct') s = `You ${then}proceeded direct ${e.via} for ${nm}${intoApt} ${tail}`;
          else if (e.how === 'vectors') s = `You ${then}received vectors for ${nm}${intoApt} ${tail}`;
          else if (e.how === 'pilot nav') s = `You ${then}flew ${nm}${intoApt} pilot nav${e.via ? ` from ${e.via}` : ''}${e.nav === 'green' ? ' on green needles' : ''} ${tail}`;
          else s = `You ${then}flew ${nm}${intoApt}${e.via ? ` from ${e.via}` : ''} ${c.replace(/^flew /, '').replace(/^hand flew/, 'hand flown')}`;
          push(s + '.', nx); i += 2; continue;
        }
        if (e.open) { // approach started; how it was flown is logged when it ends
          const intoApt = e.apt ? ` into ${e.apt}` : '';
          const then = first ? '' : 'then ';
          push(e.how === 'direct' ? `You ${then}proceeded direct ${e.via} for ${nm}${intoApt}.`
            : e.how === 'vectors' ? `You ${then}received vectors for ${nm}${intoApt}.`
            : e.how === 'pilot nav' ? `You ${then}setup for ${nm}${intoApt} pilot nav${e.via ? ` from ${e.via}` : ''}${e.nav === 'green' ? ' on green needles' : ''}.`
            : `You ${then}setup for ${nm}${intoApt}${e.via ? ` via ${e.via}` : ''}.`, e); break;
        }
        if (!e.mode) issues.push(`Flying mode missing for the ${e.name}${e.apt ? ' into ' + e.apt : ''}`);
        const mode = e.mode || '⚑[mode?]';
        const intoApt = e.apt ? ` into ${e.apt}` : '';
        const then = first ? '' : 'then ';
        let s;
        if (e.how === 'vectors') s = `You ${then}received vectors for ${nm}${intoApt} which you flew ${mode}`;
        else if (e.how === 'direct') s = `You ${then}proceeded direct ${e.via} for ${nm}${intoApt} which you flew ${mode}`;
        else s = `You ${then}flew ${nm}${intoApt}${e.via ? ` from ${e.via}` : ''} ${mode}`;
        s += e.toMins === false ? '' : ' to minimums';
        if (e.end) s += ` followed by ${/^(a|an|the)\b/.test(e.end) ? '' : /full stop|missed approach/.test(e.end) ? 'a ' : /alternate/.test(e.end) ? 'an ' : 'the '}${e.end}`;
        push(s.replace(/flew hand flown/, 'hand flew') + '.', e); break;
      }
      case 'landing': {
        if (lastType === 'approachEnd' && e.pattern && out.length && !(entries[i - 1].notes || []).length) {
          out[out.length - 1] = out[out.length - 1].replace(/[.]$/, '') + ` and joined the ${e.pattern}${e.apt ? ` at ${e.apt}` : ''} to a ${e.kind || 'full stop'}.`;
          lastType = 'landing'; break;
        }
        const s = e.pattern ? `You ${first ? '' : 'then '}joined the ${e.pattern}${e.apt ? ` at ${e.apt}` : ''} to a ${e.kind || 'full stop'}.`
          : `You ${first ? '' : 'then '}performed a ${e.kind || 'full stop landing'}${e.apt ? ` at ${e.apt}` : ''}${e.rwy ? ` on RWY ${e.rwy}` : ''}.`;
        push(s, e); break;
      }
      case 'iimc': {
        const c = e.ctx; const lead = c?.items ? `During VMC ${list(c.items)} I` : c?.loc ? where(c.loc) + ' I' : first ? 'I' : 'I then';
        push(`${lead} simulated Inadvertent IMC conditions. You ${e.outcome === 'issue' ? 'initiated' : 'performed'} the departmental "4 C's" procedure.`, e); break;
      }
      case 'free': push(clean(e.text), e); break;
      default: break;
    }
    i++;
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function dpText(d, rwyKnown) {
  const rw = d.rwy && !rwyKnown ? `RWY ${d.rwy} ` : '';
  if (d.name === 'ODP') return `the ${rw}ODP as published${d.nav === 'green' ? ' on green needles' : ''}`;
  return `the ${d.name} departure${d.rwy && !rwyKnown ? ` from RWY ${d.rwy}` : ''}${d.trans ? `, ${d.trans} transition` : ''}${d.nav === 'green' ? ' on green needles' : ''}`;
}

/** Everything flown on the IFR side is under a view limiting device (the instructor's standing wording), unless real-world IMC. */
function withVLD(txt) {
  if (!txt) return txt;
  if (/^You /.test(txt)) return 'Wearing a view limiting device you ' + txt.slice(4);
  const m = txt.match(/^(.*?\.)\s+(.*)$/s);
  return m ? `${m[1]} You donned a view limiting device${/^You /.test(m[2]) ? ' and ' + m[2].slice(4) : '. ' + m[2]}` : txt + ' You were under a view limiting device.';
}

function endClause(e, issues) {
  if (!e.mode) issues.push('Flying mode missing on an approach');
  const mode = e.mode || '⚑[mode?]';
  let s = /^hand flown/.test(mode) ? 'hand flew' + mode.slice('hand flown'.length) : `flew ${mode}`;
  s += ' to minimums';
  if (e.end) s += ` followed by ${/^(a|an|the)\b/.test(e.end) ? '' : /full stop|missed approach/.test(e.end) ? 'a ' : /alternate/.test(e.end) ? 'an ' : 'the '}${e.end}`;
  return s;
}

/** Split entries into VFR / IFR by segment (explicit or inferred). */
export function sectionize(entries) {
  const res = { VFR: [], IFR: [] }; let cur = 'VFR';
  for (const e of entries) {
    if (e.type === 'segment') { cur = e.section; continue; }
    if (!e.section && (IFR_TYPES.has(e.type) || (e.type === 'scenario' && IFR_SCEN.test(e.name)))) cur = 'IFR';
    res[e.section || cur].push(e);
  }
  return res;
}

export function groundText(g) {
  if (!g || (Array.isArray(g) && !g.length)) return 'N/A';
  if (Array.isArray(g)) return `We discussed ${list(g)}.`;
  return clean(g);
}

/** Build the GROUND / VFR / IFR part. */
export function buildBody(flight) {
  const issues = []; const seat = flight.seat || 'L';
  const parts = [`GROUND: ${groundText(flight.ground)}`];
  const multi = flight.sorties.length > 1;
  const sects = { VFR: [], IFR: [] };
  flight.sorties.forEach((s, k) => {
    // IIMC is noted toward the end of the narrative (end of the IFR section, before the final landing)
    const isI = e => e.type === 'iimc' || (e.type === 'scenario' && /IIMC/i.test(e.name || ''));
    const iimc = []; s.entries.forEach((e, k) => { if (!isI(e)) return;
      let p = k - 1; while (p >= 0 && (isI(s.entries[p]) || s.entries[p].type === 'segment')) p--;
      const prev = s.entries[p]; const ctx = prev && prev.type === 'maneuvers' && !(prev.notes || []).length ? { items: prev.items.map(x => x.replace(/ under the hood$/, "")) } : e.loc ? { loc: e.loc } : null;
      iimc.push({ ...e, type: 'iimc', section: undefined, loc: undefined, ctx }); });
    const sec = sectionize(s.entries.filter(e => !isI(e)));
    if (iimc.length) {
      const tgt = sec.IFR.length || !sec.VFR.length ? sec.IFR : sec.VFR; let at = tgt.length;
      while (at > 0 && tgt[at - 1].type === 'landing') at--;
      tgt.splice(at, 0, ...iimc);
    }
    for (const name of ['VFR', 'IFR']) {
      let txt = renderSection(sec[name], issues, name === 'IFR' && sec.VFR.length > 0);
      if (name === 'IFR' && txt && !flight.closing?.toggles?.realWorldIMC) txt = withVLD(txt);
      if (txt) sects[name].push(multi ? `Flight ${k + 1} (${Number(s.hours).toFixed(1)}):\n${txt}` : txt);
    }
  });
  for (const name of ['VFR', 'IFR']) {
    parts.push(`${name}: (${seat}/SEAT)\n${sects[name].length ? sects[name].join('\n\n') : 'N/A'}`);
  }
  return { text: parts.join('\n\n'), issues };
}
