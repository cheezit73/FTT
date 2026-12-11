// Flight Training Tracker (FTT) — screens: setup → fly → review/export.
import { APPROACH_DB } from './lib/approaches.js';
import { checklistSummary } from './lib/closing.js';
import { loadPack, installPack, packAssets, PACK, PACK_KIND } from './lib/appdata.js';
import { placeFor, nearestAirports, nearestNav, nearestCities, nearestHolds, distNM, runwayDetect } from './lib/gps.js';
import { FLIGHT_KIND, LOG_KIND, flightFile, logFile, logEdit, mergeEdits, readOfficialForm, KINDS } from './lib/handoff.js';
import { FLOW, ROSTER, AIRCRAFT, PLACES, GROUND_TOPICS, groundParagraph, OTHER_PICKS, UNIT_HOME, AVIONICS, APPROACHES, APPROACH_AIRPORT,
  FIXES, MODES, ENDS, EPS, INSTRUCTOR, CHECKLISTS, ORG } from './lib/data.js';
import { FORM } from './lib/form-model.js';
import { buildFormValues } from './lib/page1.js';
import { buildPrintPdf } from './lib/pdf-print.js';
import { buildDatasets, fillOfficialForm } from './lib/xfa-fill.js';
import * as Drive from './lib/drive.js';
import { parseLog, joinLogs, analyze as analyzeG1000, suggest as suggestG1000, allEntries as g1Entries, addEntry as g1AddEntry } from './lib/g1000.js';
import { analyzeOps, suggestOps } from './lib/g1000ops.js';
import { analyzeRoute, suggestRoute } from './lib/g1000ifr.js';
import { limitsFor } from './lib/limits.js';
import { nightMs } from './lib/sun.js';
Drive.handleRedirect();

{
const $app = document.getElementById('app');
const KEY = 'ftt.v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`; };

/* ---------------- state ---------------- */
let S = load() || { screen: 'setup', flight: null, ui: {}, history: [] };
function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* storage unavailable: keep working in memory */ } }
const night = () => document.documentElement.classList.toggle('night', !!S.night);
night();

function newFlight() {
  return { id: `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, trainee: null, aircraft: '', date: today(), evalType: { quarterly: true, phase: null, other: '' }, seat: 'L',
    ground: [], groundText: '', phaseHours: { starting: '' }, sorties: [{ hours: '', entries: [], start: null }], grades: {}, checks: {},
    closing: { toggles: {}, choice: 'standard', text: '', workItems: [] }, recommendation: { kind: null }, restrictions: { text: '', box: null },
    hours: {}, overall: null, commentsOverride: '', instructor: { ...INSTRUCTOR }, started: null, night: false };
}
const F = () => { if (S.flight && !S.flight.id) S.flight.id = `f${Date.now().toString(36)}`; return S.flight; };
const sortie = () => F().sorties[F().sorties.length - 1];
const allEntries = () => F().sorties.flatMap(s => s.entries);

/* ---------------- render dispatcher ---------------- */
let toastTimer = null;
function render() {
  save(); night();
  if (S.screen === 'fly' && F()) renderFly();
  else if (S.screen === 'review' && F()) renderReview();
  else renderSetup();
}

/* ---------------- setup ---------------- */
function renderSetup() {
  if (!PACK) {
    $app.innerHTML = `<div class="top"><h1>Flight Training Tracker</h1></div><div class="wrap"><div class="card"><h2>Load app data</h2>
      <p>This device doesn't have the app data yet: the roster, the instructor profile, the fleet and the blank form. They are kept out of the public code.</p>
      <p class="note">Open <b>FTT App Data.json</b> from your Google Drive (Files app → Google Drive). It's stored on this device after that and works offline.</p>
      <label class="big filebtn">Open app data file<input type="file" id="packfile" style="position:absolute;width:1px;height:1px;opacity:0"></label>
      <p class="note" id="packmsg" role="status"></p></div></div>`;
    const inp = document.getElementById('packfile');
    inp.addEventListener('change', () => { const fl = inp.files[0]; if (!fl) return;
      document.getElementById('packmsg').textContent = `Reading ${fl.name} (${Math.round(fl.size / 1024)} KB)…`; openFile(fl); });
    return;
  }
  if (!F()) S.flight = newFlight();
  const f = F(); const et = f.evalType;
  const lastPhase = f.trainee ? S.history.filter(h => h.trainee?.id === f.trainee.id && h.evalType?.phase).at(-1) : null;
  if (lastPhase && et.phase === lastPhase.evalType.phase && f.phaseHours.starting === '') f.phaseHours.starting = lastPhase.remaining;
  const T = f.closing.toggles;
  const unit = f.unit || INSTRUCTOR.unit || units()[0] || ''; f.unit = unit;
  const unitAc = acFor(unit);
  if (!f.aircraft && unitAc.length === 1) f.aircraft = unitAc[0].unit;
  const sel = AIRCRAFT.find(a => a.unit === f.aircraft);
  const shownAc = sel && !unitAc.includes(sel) ? [...unitAc, sel] : unitAc;
  const others = otherList(et.other);
  const topics = GROUND_TOPICS.filter(t => t.top); const more = GROUND_TOPICS.filter(t => !t.top);
  const gchip = t => `<button class="chip ${f.ground.includes(t.label) ? 'on' : ''}" data-a="ground" data-v="${esc(t.label)}">${esc(t.label)}</button>`;
  $app.innerHTML = `
  <div class="top"><h1>FTT <span class="sub">· Pre-flight</span></h1>
    <button class="tb ${S.night ? 'on' : ''}" data-a="night">Night</button>
    <button class="tb" data-a="pickfile" data-v="json">Open file</button>
    <button class="tb ${Drive.status().pending && !Drive.status().signedIn ? 'warnbtn' : ''}" id="drivebtn" data-a="drive">${driveLabel()}</button>
    ${Drive.status().connected ? '<button class="tb" data-a="drafts">Drafts</button>' : ''}
    ${S.editLog?.length ? `<button class="tb" data-a="exportlog">Edit log (${S.editLog.length})</button>` : ''}
    ${S.history.length ? `<button class="tb" data-a="history">Saved (${S.history.length})</button>` : ''}</div>
  <div class="wrap">
    <div class="card"><h2>Trainee</h2>
      <select class="unitsel" data-in="unit" aria-label="Unit">${units().map(u => `<option ${u === unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>
      <div class="row" style="margin-top:8px">${ROSTER.filter(p => p.unit === unit).map(p =>
        `<button class="chip ${f.trainee?.id === p.id ? 'on' : ''}" data-a="trainee" data-v="${p.id}">${esc(p.last)}, ${esc(p.goesBy)}</button>`).join('')}</div></div>
    <div class="card"><h2>Aircraft</h2><div class="row">${shownAc.map(a => `<button class="chip ${f.aircraft === a.unit ? 'on' : ''}" data-a="aircraft" data-v="${a.unit}">${a.unit} <span class="note">${esc(a.tail)} · ${esc(a.model)}</span></button>`).join('')}
        ${unitAc.length ? '' : '<span class="note">No aircraft listed for this unit.</span>'}</div>
      <select class="unitsel" data-in="anytail" aria-label="Any tail number" style="margin-top:8px"><option value="">Other tail…</option>${AIRCRAFT.map(a => `<option value="${a.unit}">${a.unit} · ${esc(a.tail)} · ${esc(a.model)} · ${esc(a.home)}</option>`).join('')}</select>
      <label class="f" for="date">Flight date</label><input id="date" type="date" value="${esc(f.date)}" data-in="date"></div>
    <div class="card"><h2>Evaluation type</h2>
      <div class="row">${[['Quarterly', 'q'], ['Phase 1', 'p1'], ['Phase 2', 'p2'], ['Phase 3', 'p3'], ['Remedial', 'rem'], ['Annual', 'ann']].map(([l, k]) =>
        `<button class="chip ${etKey(et) === k ? 'on' : ''}" data-a="et" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="grp" style="margin-top:10px">Other</div>
      <div class="row">${OTHER_PICKS.map(o => `<button class="chip ${others.includes(o) ? 'on' : ''}" data-a="other" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>
      <input id="other" type="text" value="${esc(et.other)}" data-in="other" placeholder="Other text (IIMC is added automatically if flown)" style="margin-top:8px">
      ${et.phase ? `<label class="f" for="ph">Phase ${et.phase} hours starting${lastPhase ? ` (last form left ${lastPhase.remaining})` : ''}</label><input id="ph" type="number" step="0.1" inputmode="decimal" value="${esc(f.phaseHours.starting)}" data-in="phstart">` : ''}
    </div>
    <div class="card"><h2>Ground</h2><div class="row">${topics.map(gchip).join('')}</div>
      <details ${more.some(t => f.ground.includes(t.label)) ? 'open' : ''}><summary class="grp" style="min-height:40px;display:flex;align-items:center;cursor:pointer">More topics</summary><div class="row">${more.map(gchip).join('')}</div></details>
      <input id="gt" type="text" value="${esc(f.groundText)}" data-in="groundText" placeholder="Add your own words (optional)" style="margin-top:8px">
      ${f.ground.length || f.groundText ? `<p class="note" style="margin-top:6px">${esc(groundParagraph(f.ground, f.groundText, et.phase))}</p>` : ''}</div>
    ${et.phase ? `<div class="card"><h2>For the closing</h2>
      ${[['firstOfPhase', 'First flight of this phase'], ['lastBeforeCheckride', 'Last training flight before the checkride'], ['finalOfPhase', 'Final flight of the phase'], ['backAfterBreak', 'Back after a break']]
        .map(([k, l]) => `<label class="sw"><input type="checkbox" data-tg="${k}" ${T[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>` : ''}
    <button class="big" data-a="start" ${f.trainee && f.aircraft ? '' : 'disabled style="opacity:.45"'}>Start flight</button>
    <p class="note" style="text-align:center">${f.trainee && f.aircraft ? '' : 'Pick a trainee and aircraft to start.'}</p>
  </div>`;
}
const units = () => [...new Set(ROSTER.map(p => p.unit))];
const acFor = u => AIRCRAFT.filter(a => a.home === (UNIT_HOME[u] || u));
const otherList = t => String(t || '').split(' / ').map(x => x.trim()).filter(Boolean);
const etKey = et => et.phase ? `p${et.phase}` : et.remedial ? 'rem' : et.annual && !et.quarterly ? 'ann' : 'q';

/* ---------------- fly ---------------- */
function renderFly() {
  const f = F(); const ui = S.ui; ui.segment ??= 'VFR'; ui.failures ??= {}; ui.tabs ??= {}; startGPS();
  const tabs = FLOW[ui.segment]; if (!tabs.some(t => t.tab === ui.tabs[ui.segment])) ui.tabs[ui.segment] = tabs[0].tab;
  const curTab = ui.tabs[ui.segment];
  const rwys = APPROACH_DB.airports[ui.loc]?.rwys || [];
  const failed = Object.keys(ui.failures).filter(k => ui.failures[k]);
  const open = allEntries().find(e => e.type === 'approach' && e.open && !e.closed);
  const type = AIRCRAFT.find(a => a.unit === f.aircraft)?.type || 'GA8';
  const ents = allEntries();
  $app.innerHTML = `
  <div class="fly">
    <div class="top"><h1>${esc(f.trainee.goesBy)} ${esc(f.trainee.last[0] + f.trainee.last.slice(1).toLowerCase())} <span class="sub">· ${esc(f.aircraft)}${f.sorties.length > 1 ? ` · Flight ${f.sorties.length}` : ''}</span></h1>
      <button class="tb hide-sm ${S.night ? 'on' : ''}" data-a="night">Night</button>
      <button class="tb" data-a="menu">More</button>
      <button class="tb on" data-a="land">Done</button></div>
    <div class="bars">
      <div class="loc"><button class="locbtn" data-a="locsheet">${locLabel()}</button>
        <div class="seg"><button class="${ui.segment === 'VFR' ? 'on' : ''}" data-a="seg" data-v="VFR">VFR</button><button class="${ui.segment === 'IFR' ? 'on' : ''}" data-a="seg" data-v="IFR">IFR</button></div></div>
      ${ui.segment === 'IFR' ? `<div class="rwys"><span class="note">Nav</span><button class="${navGreen() ? '' : 'on'}" data-a="navsrc" data-v="gps">GPS</button><button class="${navGreen() ? 'on' : ''}" data-a="navsrc" data-v="green">Green needles</button>${Object.keys(ui.failures || {}).some(k => ui.failures[k] && /^GPS$|GTN/i.test(k)) ? '<span class="note">GPS failed</span>' : ''}</div>` : ''}
      ${rwys.length ? `<div class="rwys"><span class="note">RWY</span>${rwys.map(r => `<button class="${ui.rwy === r ? 'on' : ''}" data-a="rwy" data-v="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : ''}
      <div class="clrow">${clRow(f, type)}</div>
      ${failed.length ? `<div class="alert">Failed: ${failed.map(k => `${esc(k)} <button data-a="restore" data-v="${esc(k)}">Restore</button>`).join(' ')}</div>` : ''}
      ${open ? `<div class="alert">${esc(open.name)} in progress <button data-a="finish">Finish approach</button></div>` : ''}
    </div>
    <div class="tabs ${ui.segment === 'IFR' ? 'ifr' : ''}">${tabs.map(t => `<button class="${curTab === t.tab ? 'on' : ''}" data-a="tab" data-v="${t.tab}">${t.tab}</button>`).join('')}</div>
    <div class="pad">${ui.segment === 'IFR' ? '<p class="note hood">IFR · hood time</p>' : ''}${padFor(ui.segment, curTab, type)}</div>
    <div class="log"><div class="logh"><b>${ents.length} logged</b>
      <button class="tb ghost" data-a="sheet" data-v="note">Note…</button>${ents.length ? `<button class="tb ghost" data-a="undo">Undo</button><button class="tb ghost" data-a="timeline">All</button>` : ''}</div>
      ${ents.slice(-3).reverse().map(e => entRow(e)).join('') || '<p class="note">Tap an event above. Each tap is logged with the time and location.</p>'}
    </div>
  </div>`;
  const nx = document.querySelector('.cls .next'), strip = document.querySelector('.cls');
  if (nx && strip) strip.scrollLeft = Math.max(0, nx.offsetLeft - strip.clientWidth / 2 + nx.offsetWidth / 2);
}
function entRow(e) {
  const n = (e.notes || []).map(x => `<span class="tag">${x.kind}</span>`).join('');
  return `<button class="ent" data-a="edit" data-v="${e.t}"><time>${hhmm(e.t)}</time><span>${esc(describe(e))}${n}</span><i>${esc(e.loc || '')}${e.section === 'IFR' ? ' · IFR' : ''}</i></button>`;
}
function describe(e) {
  switch (e.type) {
    case 'depart': return `Departed ${e.apt || ''}${e.rwy ? ' RWY ' + e.rwy : ''} — ${e.how}`;
    case 'proceed': return `Proceeded to ${e.to}`;
    case 'maneuvers': return cap(e.items.join(', '));
    case 'pattern': return cap(e.items.join(', ')) + (e.apt ? ` at ${e.apt}` : '') + (e.rwy ? ` RWY ${e.rwy}` : '');
    case 'ep': return `EP: ${e.name}${e.outcome === 'issue' ? ' (issue)' : ''}${e.cl === 'yes' ? ' · checklist ✓' : e.cl === 'no' ? ' · no checklist' : ''}`;
    case 'dp': return `${e.name === 'ODP' ? 'ODP' : e.name + ' departure'}${e.rwy ? ' RWY ' + e.rwy : ''}${e.trans ? ', ' + e.trans + ' transition' : ''}`;
    case 'patrol': return `Patrol call${e.place ? ' — ' + e.place : ''}`;
    case 'navtrack': return e.what === 'arc' ? `DME arc ${e.fix}${e.dme ? ' ' + e.dme + ' DME' : ''}` : `Tracking ${e.radial ? 'R-' + e.radial + ' ' : ''}${e.fix}`;
    case 'visual': return `Visual approach ${e.apt}${e.rwy ? ' RWY ' + e.rwy : ''}`;
    case 'scenario': return `Simulated ${e.name}`;
    case 'iimc': return 'IIMC (4 C\'s)';
    case 'demo': return `Demonstrated ${[].concat(e.what).join(', ')}`;
    case 'failure': return `${e.action === 'restore' ? 'Restored' : 'Failed'} ${e.system}`;
    case 'clearance': return `Clearance ${e.apt} → ${e.to}`;
    case 'hold': return `Hold at ${e.fix}`;
    case 'approach': return `${e.name}${e.apt ? ' ' + e.apt : ''}${e.open ? '' : ' · ' + (e.mode || 'mode?')}`;
    case 'approachEnd': return `Approach: ${e.mode}${e.end ? ', ' + e.end : ''}`;
    case 'landing': return cap(e.kind) + (e.apt ? ` at ${e.apt}` : '') + (e.rwy ? ` RWY ${e.rwy}` : '');
    case 'free': return e.text;
    default: return e.type;
  }
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

function padFor(seg, tabName, type) {
  const t = FLOW[seg].find(x => x.tab === tabName); const ti = FLOW[seg].indexOf(t); const failed = S.ui.failures;
  const label = x => esc(cap(x.replace(/^an? /, '')));
  return t.groups.map((g, gi) => {
    if (g.g === 'EPS') return `<div class="grp">${type === 'NONE' ? 'General' : esc(type)} emergencies</div><div class="taps">${EPS[type].map(n => {
      // green: done right with the checklist · amber: done right, no checklist follow-up · red: not done correctly
      const done = allEntries().filter(e => e.type === 'ep' && e.name === n); const last = done.at(-1);
      const cls = !last ? '' : last.outcome === 'issue' ? 'dn-red' : last.cl === 'no' ? 'dn-amber' : 'dn-green';
      return `<button class="tap ${cls}" data-a="ep" data-v="${esc(n)}">${label(n)}${done.length ? `<i class="dn">${done.length > 1 ? done.length : ''}✓</i>` : ''}</button>`; }).join('')}</div>`;
    if (g.g === 'FAILS') return `<div class="grp">Failures${AVIONICS[type].label ? ' · ' + esc(AVIONICS[type].label) : ''} — tap to fail, tap again to restore</div><div class="taps">${AVIONICS[type].fails.map(x =>
      `<button class="tap ${failed[x] ? 'hot' : ''}" data-a="failtoggle" data-v="${esc(x)}">${failed[x] ? 'Restore ' : ''}${esc(x)}</button>`).join('')}</div>`;
    return `<div class="grp">${esc(g.g)}</div><div class="taps">${g.items.map((it, ii) => {
      if (it.only && !it.only.includes(type)) return '';
      const n = allEntries().filter(e => e.btn === `${seg}:${it.label}`).length;
      return `<button class="tap ${n ? 'dn-green' : ''}" data-a="flow" data-v="${seg}:${ti}:${gi}:${ii}">${esc(it.label)}${n ? `<i class="dn">${n > 1 ? n : ''}✓</i>` : ''}</button>`; }).join('')}</div>`;
  }).join('');
}

const acType = () => AIRCRAFT.find(a => a.unit === F().aircraft)?.type || 'GA8';
/** What failed around the open approach, and what that allows. Partial panel = AHRS / attitude indicator / PFD. */
function approachContext() {
  const ents = allEntries(); const open = ents.find(e => e.type === 'approach' && e.open && !e.closed);
  const since = open ? ents.slice(ents.indexOf(open)) : [];
  const hit = new Set(Object.keys(S.ui.failures || {}).filter(k => S.ui.failures[k]));
  since.forEach(e => { if (e.type === 'failure' && e.action !== 'restore') hit.add(e.system); });
  const has = re => [...hit].some(x => re.test(x));
  const part = AVIONICS[acType()].partial; const pp = [...hit].some(x => part.includes(x)); const noAP = pp || has(/autopilot/i); const noFD = pp || has(/flight director/i);
  const gpsApp = /GPS|RNAV|LPV|LNAV/i.test(open?.name || '');
  // Nav source: GPS unless set to green needles (or the GPS/GTN is failed). ILS/LOC/LDA/SDF finals are always green
  // needles per the FARs, so that is never written; GPS/RNP approaches never are.
  const locType = /^(ILS|LOC|LDA|SDF|IGS)\b/i.test(open?.name || '');
  const green = (navGreen() || has(/^GPS$|GTN/i)) && !gpsApp && !locType;
  const allowed = ['ap', 'fd', 'raw'].filter(k => !(k === 'ap' && noAP) && !(k === 'fd' && noFD));
  return { open, pp, green, allowed, why: [...hit], suggest: pp ? 'raw' : allowed.length === 1 ? allowed[0] : '' };
}
/** Nav source switch on the IFR side: 'gps' (default) or 'green' (green needles); a failed GPS/GTN forces green needles. */
function navGreen() {
  const ui = S.ui || {}; const failed = Object.keys(ui.failures || {}).some(k => ui.failures[k] && /^GPS$|GTN/i.test(k));
  return ui.navSrc === 'green' || failed;
}
/** Narrative wording for how an approach was flown. */
function modeText(how, ctx) {
  if (!how) return '';
  let m = how === 'ap' ? 'autopilot coupled' : how === 'fd' ? 'flight director guided' : ctx.pp ? 'hand flown partial panel' : 'hand flown raw data';
  if (ctx.green) m += ' on green needles';
  return m;
}

/* ---------------- GPS (phase 4) ---------------- */
let GPS = { fix: null, watch: null, err: '' };
function startGPS() {
  if (GPS.watch != null || !navigator.geolocation) { if (!navigator.geolocation) GPS.err = 'no GPS'; return; }
  GPS.watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords; GPS.err = '';
    GPS.fix = { lat: c.latitude, lon: c.longitude, alt: c.altitude, spd: c.speed, trk: c.heading, acc: c.accuracy, t: p.timestamp };
    onFix();
  }, e => { GPS.err = e.code === 1 ? 'GPS blocked' : 'no GPS fix'; if (S.screen === 'fly') renderLocBar(); },
  { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
const gpsFresh = () => GPS.fix && Date.now() - GPS.fix.t < 30000 && (GPS.fix.acc == null || GPS.fix.acc < 300);
/** Which kind of place an entry references (the instructor's rules). */
function kindFor(e, seg = S.ui?.segment) {
  if (['pattern', 'landing', 'depart', 'dp', 'visual', 'approach', 'approachEnd', 'clearance'].includes(e.type)) return 'airport';
  const k = kindForVfr(e);
  // IFR side: only airports and IFR navaids / fixes (lost comms keeps its own navaid reference)
  return (e.section || seg) === 'IFR' && ['ep', 'airwork'].includes(k) ? 'ifr' : k;
}
function kindForVfr(e) {
  if (e.type === 'ep' || e.type === 'failure') return 'ep';
  if (e.type === 'scenario') return /lost comm/i.test(e.name) ? 'nav' : /unusual attitude|IIMC/i.test(e.name) ? 'airwork' : 'ep';
  if (e.type === 'maneuvers' && e.items.some(x => /density altitude/i.test(x))) return 'airport';
  return 'airwork';
}
/** Each fix: in GPS mode, move the location (and runway on the ground) when the place changes. */
const RWY_WINDOW = 180000;   // a takeoff/landing tap gets the runway seen up to 3 minutes before or after it
function noteRunway() {
  const ui = S.ui; const d = runwayDetect(GPS.fix); if (!d) return false;
  const log = ui.rwyLog ??= []; const last = log.at(-1); const now = Date.now();
  if (last && last.apt === d.apt && last.rwy === d.rwy && now - last.t < 30000) last.t = now; else log.push({ ...d, t: now });
  while (log.length > 30) log.shift();
  // entries already tapped without a runway (tap came before the roll)
  let fixed = false;
  for (const e of sortie().entries) if (['depart', 'pattern', 'landing'].includes(e.type) && !e.rwy && (!e.apt || e.apt === d.apt) && Math.abs(now - e.t) < RWY_WINDOW) { e.rwy = d.rwy; if (!e.apt) e.apt = d.apt; fixed = true; }
  if (fixed) save();
  const changed = ui.rwy !== d.rwy; ui.rwy = d.rwy; return changed || fixed;
}
function recentRunway(e) {
  const now = Date.now(); const L = (S.ui.rwyLog || []).filter(x => now - x.t < RWY_WINDOW && (!e.apt || e.apt === x.apt));
  return L.at(-1) || null;
}
function onFix() {
  const ui = S.ui; if (S.screen !== 'fly' || !ui || ui.gpsAuto === false || !gpsFresh()) return renderLocBar();
  const rwyChanged = noteRunway();
  const p = placeFor(GPS.fix); if (!p) return renderLocBar();
  if (!p.loc) { renderLocBar(); return refreshClRow(); }
  let changed = false;
  if (p.loc !== ui.loc || !!p.gnd !== !!ui.gnd) { ui.loc = p.loc; ui.gnd = !!p.gnd; if (!p.gnd && p.phase !== 'pattern') ui.rwy = ''; changed = true; }
  if (p.rwy && p.rwy !== ui.rwy) { ui.rwy = p.rwy; changed = true; }
  ui.gpsPhase = p.phase;
  if (changed || rwyChanged) render(); else { renderLocBar(); refreshClRow(); }
}
function renderLocBar() {
  const b = document.querySelector('.locbtn'); if (!b || !S.ui) return;
  b.innerHTML = locLabel();
}
function locLabel() {
  const ui = S.ui; const st = ui.gpsAuto === false ? 'manual' : GPS.err ? GPS.err : gpsFresh() ? 'GPS' : 'waiting for GPS';
  const where = ui.loc ? `${ui.gnd ? 'On the ground at ' : ''}${esc(ui.loc)}` : 'Set location';
  return `📍 ${where} <span class="note gpsst ${st === 'GPS' ? 'ok' : ''}">${esc(st)}</span>`;
}

/** Checklist strip: each normal checklist in order. A run is logged as flow + checklist (✓), flow only (~, acceptable)
 * or missed (✗). Before Take-Off is a read-do off the checklist, so it has no flow-only option. The next one expected is outlined. */
const READ_DO = /before take-?off/i;
const clHow = m => m.how || (m.ok === false ? 'miss' : 'both');
function clStrip(f, type) {
  const names = CHECKLISTS[type] || CHECKLISTS.NONE; const marks = f.checklist?.marks || [];
  const last = marks.at(-1); const next = last ? (names.indexOf(last.name) + 1) % names.length : 0;
  return names.map((n, i) => {
    const c = k => marks.filter(m => m.name === n && clHow(m) === k).length;
    const ok = c('both'), fl = c('flow'), miss = c('miss');
    return `<button class="ck ${i === next ? 'next' : ''} ${miss ? 'bad' : ok || fl ? 'done' : ''}" data-a="cl" data-v="${esc(n)}">${esc(n)}${READ_DO.test(n) ? ' <i class="rd">read-do</i>' : ''}${ok ? ` <b>✓${ok > 1 ? ok : ''}</b>` : ''}${fl ? ` <b class="fl">flow${fl > 1 ? ' ' + fl : ''}</b>` : ''}${miss ? ` <b class="x">✗${miss > 1 ? miss : ''}</b>` : ''}</button>`;
  }).join('');
}
const CL_MODES = { '': '✓ Flow + checklist', flow: 'Flow only', miss: '✗ Missed' };

/* ---- "Next checklist" button. GPS picks the checklist for the phase of flight; without GPS it is the one after the
   last checklist logged. "All" opens the full list for anything out of order. ---- */
const CL_ROLE = [['beforeStart', /before start/i], ['start', /^starting/i], ['beforeTO', /before take/i], ['runway', /runway/i],
  ['climb', /^climb/i], ['cruise', /^cruise/i], ['descent', /^descent/i], ['pattern', /prior to pattern|^approach$/i],
  ['beforeLanding', /before landing/i], ['afterLanding', /after landing/i], ['secure', /securing|shutdown/i]];
const clName = (names, role) => names.find(n => CL_ROLE.find(([r]) => r === role)?.[1].test(n));
/** Track takeoffs and landings from GPS, and vertical speed, for the checklist chooser. */
function gpsFlightState(p) {
  const ui = S.ui; const st = ui.gpsAir ??= { air: false, toT: 0, ldgT: 0 };
  const kt = GPS.fix.spd == null ? null : GPS.fix.spd * 1.94384;
  if (!p.gnd && kt != null && kt > 40 && !st.air) { st.air = true; st.toT = Date.now(); }
  else if (p.gnd && st.air) { st.air = false; st.ldgT = Date.now(); }
  const h = GPS.hist ??= []; if (GPS.fix.alt != null) h.push({ t: GPS.fix.t, alt: GPS.fix.alt });
  while (h.length > 2 && GPS.fix.t - h[0].t > 45000) h.shift();
  const old = h.findLast(x => GPS.fix.t - x.t >= 15000);   // the most recent fix at least 15 s old
  st.vs = old ? Math.round((GPS.fix.alt - old.alt) * 3.28084 / ((GPS.fix.t - old.t) / 60000)) : null;   // ft/min
  return { ...st, kt, agl: p.agl, near: p.apt, gnd: p.gnd };
}
/** The checklist GPS expects now, or null when GPS can't tell. why = a few words for the button. */
function clByGps(f, names) {
  if (S.ui.gpsAuto === false || !gpsFresh()) return null;
  const p = placeFor(GPS.fix); if (!p) return null;
  const g = gpsFlightState(p); const marks = f.checklist?.marks || [];
  const done = (role, since) => { const n = clName(names, role); return !n || marks.some(m => m.name === n && m.t >= since); };
  const first = (roles, since, why) => { const r = roles.find(x => !done(x, since)); return r ? { name: clName(names, r), why } : null; };
  const start = f.sorties?.[0]?.start || 0;
  if (g.gnd) {
    if (g.kt != null && g.kt > 35) return null;                                       // takeoff or landing roll
    if (g.ldgT && g.ldgT >= g.toT) return first(['afterLanding', 'secure'], g.ldgT, 'landed');
    return g.kt != null && g.kt >= 3 ? first(['beforeTO', 'runway'], start, 'taxiing') : first(['beforeStart', 'start', 'beforeTO', 'runway'], start, 'on the ground');
  }
  if (!g.air) return null;
  const since = Math.max(g.toT, g.ldgT);
  const nearApt = p.apt && APPROACH_DB.airports[p.apt] ? distNM(GPS.fix, APPROACH_DB.airports[p.apt]) : 99;
  if (Date.now() - g.toT > 180000 && nearApt < 8 && g.agl != null && g.agl < 2500 && (g.vs == null || g.vs < 400))
    return first(['pattern', 'beforeLanding'], since, nearApt < 3 ? 'on final / in the pattern' : 'arriving');
  if (g.vs != null && g.vs > 400) return first(['climb'], g.toT, 'climbing');
  if (g.vs != null && g.vs < -400 && (g.agl == null || g.agl > 1500)) return first(['descent'], g.toT, 'descending');
  if (g.vs != null && Math.abs(g.vs) <= 400 && (g.agl == null || g.agl > 1500)) return first(['climb', 'cruise'], g.toT, 'level');
  return null;
}
function clNext(f, type) {
  const names = CHECKLISTS[type] || CHECKLISTS.NONE; const marks = f.checklist?.marks || [];
  const gps = clByGps(f, names); if (gps?.name) return gps;
  const last = marks.at(-1); return { name: names[last ? (names.indexOf(last.name) + 1) % names.length : 0], why: last ? 'next in order' : 'first' };
}
function clRow(f, type) {
  const ui = S.ui; const nx = clNext(f, type); const n = (f.checklist?.marks || []).filter(m => m.name === nx.name).length;
  ui.clShown = nx.name; ui.clWhy = nx.why;
  return `<button class="clmode ${ui.clMode || ''}" data-a="clmode" aria-label="How the next checklist was run">${CL_MODES[ui.clMode || '']}</button>
    <button class="clnext" data-a="cl" data-v="${esc(nx.name)}"><span>${esc(nx.name)}${READ_DO.test(nx.name) ? ' <i class="rd">read-do</i>' : ''}${n ? ` <b>✓${n}</b>` : ''} ›</span><small>${esc(nx.why)}</small></button>
    <button class="clall" data-a="clall">All</button>`;
}
function refreshClRow() {
  const row = document.querySelector('.clrow'); const f = F(); if (!row || !f) return;
  const type = AIRCRAFT.find(a => a.unit === f.aircraft)?.type || 'GA8';
  const nx = clNext(f, type); if (nx.name === S.ui.clShown && nx.why === S.ui.clWhy) return;
  row.innerHTML = clRow(f, type); wire(row);
}

/** Record VFR/IFR segment changes so hood time can be worked out. */
function segMark(seg) { const f = F(); f.segLog ??= []; const last = f.segLog.at(-1); if (!last || last.seg !== seg) f.segLog.push({ t: Date.now(), seg }); }
/** Fraction of airborne-log time spent in the IFR segment (hood time). */
function hoodFraction(f) {
  const L = f.segLog || []; let ifr = 0, all = 0;
  for (let i = 0; i < L.length - 1; i++) { if (L[i].seg === 'END') continue; const d = L[i + 1].t - L[i].t; all += d; if (L[i].seg === 'IFR') ifr += d; }
  return all > 0 ? ifr / all : null;
}

function log(e, msg) {
  const ui = S.ui;
  e.t = Date.now();
  // GPS: each kind of entry references a different kind of place (airport / landmark / city / navaid — see lib/gps.js)
  if (ui.gpsAuto !== false && gpsFresh() && !e.loc && !['proceed', 'hold', 'navtrack', 'patrol'].includes(e.type)) {
    const p = placeFor(GPS.fix, kindFor(e));
    if (p?.loc) { e.loc = p.loc; if (p.gnd) e.gnd = true; }
    if (['depart', 'pattern', 'landing'].includes(e.type) && !e.apt && p?.apt && /^K?[A-Z0-9]{3,4}$/.test(p.loc)) e.apt = p.apt;
  }
  if (ui.loc && !e.loc && !['proceed'].includes(e.type)) e.loc = ui.loc;
  if (e.type === 'depart' && !e.apt) e.apt = ui.loc || '';
  if (e.type === 'pattern' && !e.apt && /^K[A-Z0-9]{3}$/.test(ui.loc || '')) e.apt = ui.loc;
  if (['clearance', 'approach', 'hold'].includes(e.type) || (e.type === 'scenario' && /unusual attitude/i.test(e.name))) ui.segment = 'IFR';
  segMark(ui.segment);
  if (!e.section) e.section = ui.segment;
  if (ui.gnd && e.loc === ui.loc) e.gnd = true;
  if (['depart', 'pattern', 'landing'].includes(e.type) && !e.rwy) {
    const rr = recentRunway(e);
    if (rr) { e.rwy = rr.rwy; if (!e.apt) e.apt = rr.apt; } else if (ui.rwy && (!e.apt || e.apt === ui.loc)) e.rwy = ui.rwy;
  }
  if (ui.btnPending && Date.now() - ui.btnPending.t < 120000) { e.btn = ui.btnPending.key; } ui.btnPending = null;
  if (['hold', 'navtrack', 'dp'].includes(e.type) || (e.type === 'approach' && e.how === 'pilot nav')) { if (navGreen()) e.nav = 'green'; }
  if (/trim runaway/i.test(e.name || '')) ui.failures['autopilot and flight director'] = true;  // the EP pulls the AP breaker: AP and FD are both lost until restored
  if (!F().started) F().started = e.t;
  sortie().entries.push(e);
  render(); toast(msg || describe(e), e.t);
}
function toast(msg, t, undo) {
  const pm = document.getElementById('packmsg'); if (pm && !t) pm.textContent = msg;
  document.querySelector('.toast')?.remove(); clearTimeout(toastTimer);
  const d = document.createElement('div'); d.className = 'toast';
  const e = t ? allEntries().find(x => x.t === t) : null;
  const ep = e && e.type === 'ep' ? `<button data-a="epcl" data-k="yes" data-v="${t}">✓ Checklist</button><button data-a="epcl" data-k="no" data-v="${t}">✗ No checklist</button><button data-a="epcl" data-k="bad" data-v="${t}">✗ Not done right</button>` : '';
  d.innerHTML = undo ? `<span>${esc(msg)}</span><button data-a="${undo}">Undo</button>`
    : t ? `<span>Logged: ${esc(msg)}</span>${ep}<button data-a="edit" data-v="${t}">+ Note</button>` : `<span>${esc(msg)}</span>`;
  const lg = document.querySelector('.log'); if (lg) d.style.bottom = `${lg.getBoundingClientRect().height + (window.innerWidth <= 600 ? 76 : 12)}px`;
  document.body.appendChild(d); toastTimer = setTimeout(() => d.remove(), e?.type === 'ep' ? 9000 : 5000);
}

/* ---------------- sheets ---------------- */
function sheet(html) {
  closeSheet();
  const s = document.createElement('div'); s.className = 'scrim'; s.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  s.addEventListener('click', ev => { if (ev.target === s) closeSheet(); });
  document.body.appendChild(s); wire(s);
}
function closeSheet() { document.querySelector('.scrim')?.remove(); }
const pick = (name, opts, cur) => `<div class="row">${opts.map(o => `<button class="chip ${cur === o ? 'on' : ''}" data-pick="${name}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
let draft = {};

const COMMON_APTS = ['KAUN', 'KMCC', 'KMHR', 'KSAC', 'KSMF', 'KMYV', 'KLHM', 'KOVE', 'KTRK', 'KPVF'];
const dchips = (k, opts, lab = x => x) => `<div class="row">${opts.map(o => `<button class="chip ${draft[k] === o ? 'on' : ''}" data-a="ap" data-k="${k}" data-v="${esc(o)}">${esc(lab(o))}</button>`).join('')}</div>`;
/** Airport step shared by the approach, departure and visual sheets: common chips + search over every CA airport. */
function aptStep(label, needs = () => true) {
  const A = APPROACH_DB.airports;
  const recent = [...new Set(allEntries().filter(e => e.apt).map(e => e.apt).reverse())];
  const nearest = gpsFresh() ? nearestAirports(GPS.fix, needs, 8).map(x => x.id) : [];
  const common = [...new Set([...(draft.apt && A[draft.apt] ? [draft.apt] : []), ...(A[S.ui.loc] ? [S.ui.loc] : []), ...nearest, ...recent, ...COMMON_APTS])].filter(k => A[k] && needs(A[k])).slice(0, 10);
  return `<label class="f">${label}</label>${dchips('apt', common)}
    <input type="search" id="aptq" autocomplete="off" autocapitalize="characters" placeholder="Search any California airport (ID or name)" style="margin-top:8px">
    <div class="row" id="aptres" style="margin-top:6px"></div>
    ${draft.apt ? `<p class="note" style="margin-top:4px"><b>${esc(draft.apt)}</b> ${esc(A[draft.apt]?.name || '(not in the FAA data — type it)')}</p>` : ''}`;
}
function wireAptSearch() {
  const A = APPROACH_DB.airports; const q = document.getElementById('aptq'), res = document.getElementById('aptres');
  q?.addEventListener('input', () => {
    const t = q.value.trim().toUpperCase(); if (t.length < 2) { res.innerHTML = ''; return; }
    const hits = Object.keys(A).filter(k => k.includes(t) || A[k].name.toUpperCase().includes(t)).slice(0, 12);
    res.innerHTML = hits.map(k => `<button class="chip" data-a="ap" data-k="apt" data-v="${k}">${k} <span class="note">${esc(A[k].name)}</span></button>`).join('')
      || `<button class="chip" data-a="ap" data-k="apt" data-v="${esc(t)}">Use ${esc(t)}</button>`;
    wire(res);
  });
  const sh = document.querySelector('.sheet'); if (draft._keep && sh) sh.scrollTop = sh.scrollHeight;
}
const hereApt = () => APPROACH_DB.airports[S.ui.loc] ? S.ui.loc : (gpsFresh() ? nearestAirports(GPS.fix, () => true, 1)[0]?.id || '' : '');

function openSheet(kind, arg) {
  const ui = S.ui;
  if (kind === 'loc') {
    draft = { loc: ui.loc || '' };
    const near = gpsFresh() ? nearestAirports(GPS.fix, () => true, 6).map(x => x.id) : [];
    const auto = ui.gpsAuto !== false;
    return sheet(`<h3>Location</h3>
      <label class="sw"><input type="checkbox" id="gpsauto" ${auto ? 'checked' : ''}> Use GPS automatically ${gpsFresh() ? '' : `<span class="note">(${esc(GPS.err || 'waiting for a fix')})</span>`}</label>
      <p class="note">GPS picks the airport, "On the ground at …", nearby landmarks like Folsom Lake, or "South of KLHM". Picking a place below switches to manual until you turn GPS back on.</p>
      ${near.length ? `<label class="f">Nearest airports</label>${pick('loc', near, ui.loc)}` : ''}
      <label class="f">Places</label>${pick('loc', PLACES, ui.loc)}<label class="f">Other place</label><input type="text" id="locx" placeholder="e.g. Rancho Seco">
      <p class="note">Changing location by hand after takeoff logs "proceeded to …".</p>
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="setloc">Set</button></div>`);
  }
  if (kind === 'approach') {
    if (!arg) draft = { apt: hereApt(), name: '', how: '', via: '' };
    draft._sheet = 'approach'; draft._keep = arg === 'keep';
    const A = APPROACH_DB.airports; const ap = A[draft.apt]; const appr = ap?.approaches.find(x => x.name === draft.name);
    const chips = dchips;
    let h = `<h3>Start approach</h3>${aptStep('1 · Airport', a => a.approaches.length)}`;
    if (draft.apt) h += `<label class="f">2 · Approach${ap?.approaches.length ? '' : ' (type it)'}</label>${ap ? chips('name', ap.approaches.map(x => x.name)) : ''}
      <input type="text" id="apx" data-in="apx" placeholder="Other approach (e.g. GPS 29R)" style="margin-top:8px" value="${appr || !draft.name ? '' : esc(draft.name)}">`;
    if (/^GPS /.test(draft.name)) h += `<label class="f">Minimums (optional)</label>${chips('mins', ['LPV', 'LNAV/VNAV', 'LNAV'])}`;
    if (appr?.loc) h += `<label class="f">Flown as</label>${chips('kind', ['ILS', 'LOC'], x => x === 'ILS' ? 'ILS' : 'Localizer only')}`;
    if (draft.name) h += `<label class="f">3 · How</label>${chips('how', ['vectors', 'pilot nav'], x => x === 'vectors' ? 'Vectors' : 'Pilot nav')}`;
    if (appr?.notCoded && draft.how === 'pilot nav') h += `<p class="note">The FAA doesn't code this approach in its data; these fixes were read from the published chart.</p>`;
    if (draft.how === 'pilot nav') h += `<label class="f">4 · From (IAF / IF)</label>${appr?.iafs.length ? chips('via', appr.iafs) : '<p class="note">No IAF/IF data for this approach yet. Type it below.</p>'}
      <input type="text" id="viax" placeholder="Other fix or transition" style="margin-top:8px">`;
    h += `<p class="note">Approach data: ${esc(APPROACH_DB.cycle)}. How it was flown is logged when you finish the approach.</p>
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="startappr" ${draft.name && draft.how ? '' : 'disabled style="opacity:.45"'}>Start</button></div>`;
    sheet(h); return wireAptSearch();
  }
  if (kind === 'dp') {
    if (!arg) draft = { apt: hereApt(), name: '', rwy: S.ui.rwy || '', trans: '' };
    draft._sheet = 'dp'; draft._keep = arg === 'keep';
    const ap = APPROACH_DB.airports[draft.apt]; const dp = ap?.deps?.find(x => x.name === draft.name);
    const rw = dp?.rwys.length ? dp.rwys : ap?.rwys || [];
    let h = `<h3>Departure procedure</h3>${aptStep('1 · Airport')}`;
    if (draft.apt) h += `<label class="f">2 · Procedure</label>${dchips('name', ['ODP', ...(ap?.deps || []).map(x => x.name)], x => x === 'ODP' ? 'ODP (as published)' : x + ' departure')}`;
    if (draft.name && rw.length) h += `<label class="f">3 · Runway</label>${dchips('rwy', rw, x => 'RWY ' + x)}`;
    if (dp?.trans.length) h += `<label class="f">4 · Transition (optional)</label>${dchips('trans', dp.trans)}`;
    h += `<div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logdp" ${draft.name ? '' : 'disabled style="opacity:.45"'}>Log</button></div>`;
    sheet(h); return wireAptSearch();
  }
  if (kind === 'visual') {
    if (!arg) draft = { apt: hereApt(), rwy: '' };
    draft._sheet = 'visual'; draft._keep = arg === 'keep';
    const ap = APPROACH_DB.airports[draft.apt];
    let h = `<h3>Visual approach</h3>${aptStep('1 · Airport')}`;
    if (draft.apt && ap?.rwys.length) h += `<label class="f">2 · Runway</label>${dchips('rwy', ap.rwys, x => 'RWY ' + x)}`;
    h += `<div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logvisual" ${draft.apt ? '' : 'disabled style="opacity:.45"'}>Log</button></div>`;
    sheet(h); return wireAptSearch();
  }
  if (kind === 'circle') {
    const ctx = approachContext();
    const last = [...allEntries()].reverse().find(e => e.type === 'approach' || e.type === 'approachEnd');
    const appr = ctx.open || [...allEntries()].reverse().find(e => e.type === 'approach');
    if (!appr) { toast('Start an approach first'); return; }
    if (!arg) draft = { rwy: '', how: ctx.suggest };
    draft._sheet = 'circle'; draft._keep = false;
    const rw = APPROACH_DB.airports[appr.apt]?.rwys || [];
    const how = [['ap', 'Autopilot coupled'], ['fd', 'Flight director guided'], ['raw', ctx.pp ? 'Hand flown partial panel' : 'Raw data (hand flown)']].filter(([k]) => ctx.allowed.includes(k));
    return sheet(`<h3>Circle to land · ${esc(appr.name)}${appr.apt ? ' ' + esc(appr.apt) : ''}</h3>
      <label class="f">Runway</label>${rw.length ? dchips('rwy', rw, x => 'RWY ' + x) : '<p class="note">No runway data for this airport.</p>'}
      ${ctx.open ? `<label class="f">Approach flown</label>${dchips('how', how.map(x => x[0]), k => how.find(x => x[0] === k)[1])}` : '<p class="note">Added to the last approach.</p>'}
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logcircle">Log</button></div>`);
  }
  if (kind === 'missed') {
    const ctx = approachContext();
    const last = [...allEntries()].reverse().find(e => e.type === 'approach' || e.type === 'approachEnd');
    if (!ctx.open && !last) { toast('Start an approach first'); return; }
    draft = { how: ctx.suggest, end: '', other: '', missed: true };
    const how = [['ap', 'Autopilot coupled'], ['fd', 'Flight director guided'], ['raw', ctx.pp ? 'Hand flown partial panel' : 'Raw data (hand flown)']].filter(([k]) => ctx.allowed.includes(k));
    return sheet(`<h3>Missed approach${ctx.open ? ' · ' + esc(ctx.open.name) : ''}</h3>
      <label class="f">Missed</label>${pick('end', ['published missed', 'alternate missed', 'published missed and hold'])}
      ${ctx.open ? `<label class="f">Approach flown</label><div class="row">${how.map(([k, l]) => `<button class="chip ${draft.how === k ? 'on' : ''}" data-pick="how" data-v="${k}">${l}</button>`).join('')}</div>` : '<p class="note">Added to the last approach.</p>'}
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logmissed">Log</button></div>`);
  }
  if (kind === 'finish') {
    const ctx = approachContext();
    draft = { how: ctx.suggest, end: '', other: '' };
    const how = [['ap', 'Autopilot coupled'], ['fd', 'Flight director guided'], ['raw', ctx.pp ? 'Hand flown partial panel' : 'Raw data (hand flown)']].filter(([k]) => ctx.allowed.includes(k));
    return sheet(`<h3>Finish ${esc(ctx.open?.name || 'approach')}</h3>
      ${ctx.why.length ? `<p class="note"><b>Failed:</b> ${esc(ctx.why.join(', '))}. ${ctx.pp ? 'Partial panel, so it is written as hand flown partial panel.' : ''}${ctx.green ? ' Navigation is written as "on green needles".' : ''}</p>` : ''}
      <label class="f">Flown</label><div class="row">${how.map(([k, l]) => `<button class="chip ${draft.how === k ? 'on' : ''}" data-pick="how" data-v="${k}">${l}</button>`).join('')}</div>
      <details style="margin-top:6px"><summary class="note" style="min-height:40px;display:flex;align-items:center">Other wording</summary>${pick('other', MODES)}</details>
      <label class="f">Followed by</label>${pick('end', ENDS)}
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="finishappr">Log</button></div>`);
  }
  if (kind === 'clearance') {
    draft = { to: '', route: '' };
    return sheet(`<h3>Clearance</h3><p class="note">From ${esc(ui.loc || '—')}</p><label class="f">To</label>${pick('to', ['KMHR', 'KMCC', 'KSAC', 'KAUN', 'KSMF', 'KFCH', 'ROZZY'])}
      <label class="f">Route, as ATC said it</label><input type="text" id="route" placeholder="RH, RV, V392, HAGAN, MOHOK, KMHR Direct">
      <div class="row" style="margin-top:8px">${['RH', 'RV', 'V392', 'V23', 'YUBBA 1 departure', ...FIXES.slice(0, 8), 'Direct'].map(x => `<button class="chip" data-a="addroute" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logclear">Log</button></div>`);
  }
  if (kind === 'patrol') {
    draft = { place: '', city: true };
    const cities = gpsFresh() ? nearestCities(GPS.fix, 8).map(x => x.name) : [];
    return sheet(`<h3>Patrol call</h3>${cities.length ? `<label class="f">Nearest cities</label>${pick('place', cities)}` : '<p class="note">No GPS fix: type the place.</p>'}
      <label class="f">Or a crossroads / address</label><input type="text" id="placex" placeholder="e.g. Hwy 65 and Sunset Blvd">
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="logpatrol">Log</button></div>`);
  }
  if (kind === 'track' || kind === 'arc') {
    draft = { fix: '', what: kind };
    const vors = gpsFresh() ? nearestNav(GPS.fix, kind === 'arc' ? 'VF' : 'V', 8).map(x => x.id) : ['SAC VOR', 'LIN VOR', 'MYV VOR', 'ILA VOR', 'SWR VOR', 'HNW VOR'];
    return sheet(`<h3>${kind === 'arc' ? 'DME arc' : 'Tracking & intercepting'}</h3><label class="f">${gpsFresh() ? (kind === 'arc' ? 'Nearest navaids and fixes' : 'Nearest navaids') : 'Navaid'}</label>${pick('fix', vors)}
      <input type="text" id="fixx" placeholder="${kind === 'arc' ? 'Other navaid or fix (e.g. ECA, MOHOK)' : 'Other navaid (e.g. ECA)'}" style="margin-top:8px">
      <label class="f">${kind === 'arc' ? 'DME (optional)' : 'Radial (optional)'}</label><input type="number" inputmode="numeric" id="numx" placeholder="${kind === 'arc' ? 'e.g. 10' : 'e.g. 020'}">
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="lognavtrack">Log</button></div>`);
  }
  if (kind === 'hold') {
    draft = { fix: '', where: 'at' };
    const pubh = gpsFresh() ? nearestHolds(GPS.fix, 6) : [];
    const near = gpsFresh() ? nearestNav(GPS.fix, 'VF', 8).map(x => x.id).filter(id => !pubh.some(h => h.fix === id)) : [];
    const pubPick = pubh.length ? `<label class="f">Published holds nearby</label><div class="row">${pubh.map(h => `<button class="chip" data-pick="fix" data-v="${esc(h.fix)}">${esc(h.fix)} <small>${h.crs != null ? String(h.crs).padStart(3, '0') + '° in, ' : ''}${h.turn === 'L' ? 'left' : 'right'}${h.leg ? `, ${h.leg} NM legs` : ''}</small></button>`).join('')}</div>` : '';
    return sheet(`<h3>Hold</h3>${pubPick}${near.length ? `<label class="f">Nearest navaids and fixes</label>${pick('fix', near)}` : ''}<label class="f">${near.length ? 'Common' : 'Fix'}</label>${pick('fix', FIXES)}
      <input type="text" id="fixx" placeholder="Other navaid or fix (e.g. SAC, COUPS)" style="margin-top:8px"><label class="f">Where</label>${pick('where', ['at', 'NE of', 'NW of', 'SE of', 'SW of'], 'at')}
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="loghold">Log</button></div>`);
  }
  if (kind === 'fail') { S.ui.segment = 'IFR'; segMark('IFR'); S.ui.tabs = { ...S.ui.tabs, IFR: 'Nav' }; render(); return; }
  if (kind === 'note') {
    return sheet(`<h3>Note</h3><p class="note">Written into the narrative as you type it (dictation works). Use for anything not on the buttons.</p>
      <textarea id="nt" placeholder="e.g. You responded to a shooting call at I-80 and Truxel"></textarea>
      <div class="actions"><button class="big ghost" data-a="close">Cancel</button><button class="big" data-a="lognote">Log</button></div>`);
  }
  if (kind === 'edit') {
    const e = allEntries().find(x => x.t === Number(arg)); if (!e) return;
    draft = { t: e.t, kind: 'remember' };
    return sheet(`<h3>${esc(describe(e))}</h3>
      ${(e.notes || []).map((n, i) => `<div class="ev"><b><span class="tag">${n.kind}</span> ${esc(n.text)}</b><button class="tb ghost" data-a="delnote" data-v="${i}">Remove</button></div>`).join('')}
      <label class="f">Add a note</label>
      <div class="kind">${[['remember', 'Remember…'], ['detail', 'Detail'], ['strength', 'Strength'], ['work', 'Work on']].map(([k, l]) => `<button class="chip ${k === 'remember' ? 'on' : ''}" data-pick="kind" data-v="${k}">${l}</button>`).join('')}</div>
      <textarea id="nt" placeholder="Remember: goes right after this event. Detail: added to the story. Strength / Work on: used in the closing."></textarea>
      ${e.type === 'ep' ? `<label class="f">Followed up the memory items with the checklist?</label><div class="row"><button class="chip ${e.cl === 'yes' ? 'on' : ''}" data-a="epcl2" data-k="yes" data-v="${e.t}">Yes</button><button class="chip ${e.cl === 'no' ? 'on' : ''}" data-a="epcl2" data-k="no" data-v="${e.t}">No</button></div>` : ''}
      ${e.type === 'ep' || e.type === 'scenario' || e.type === 'iimc' ? `<label class="sw"><input type="checkbox" id="issue" ${e.outcome === 'issue' ? 'checked' : ''}> There was a problem (don't write "performed the proper procedure")</label>` : ''}
      <label class="sw"><input type="checkbox" id="ifr" ${e.section === 'IFR' ? 'checked' : ''}> Goes in the IFR section</label>
      <label class="f">Your own wording for this event (optional, replaces the generated sentence)</label><input type="text" id="say" value="${esc(e.say || '')}">
      <div class="actions"><button class="big ghost" data-a="delent">Delete event</button><button class="big" data-a="saveent">Save</button></div>`);
  }
  if (kind === 'timeline') {
    return sheet(`<h3>Timeline</h3>${allEntries().slice().reverse().map(e => entRow(e)).join('')}<div class="actions"><button class="big ghost" data-a="close">Close</button></div>`);
  }
  if (kind === 'menu') {
    return sheet(`<h3>More</h3><div class="taps">
      <button class="tap" data-a="newsortie">Start Flight ${F().sorties.length + 1}</button>
      <button class="tap ${F().night ? 'hot' : ''}" data-a="nightflight">${F().night ? 'Night flight ✓' : 'Mark as night flight'}</button>
      <button class="tap" data-a="tosetup">Edit pre-flight</button>
      <button class="tap ${S.night ? 'hot' : ''}" data-a="night">Night mode</button></div><div class="actions"><button class="big ghost" data-a="close">Close</button></div>`);
  }
}

/* ---------------- review ---------------- */
function renderReview() {
  const f = F(); const phase = !!(f.evalType.phase || f.evalType.remedial);
  const scale = phase ? ['NR', 'D', '1', '2', '3', '4', '5'] : ['NR', 'D', 'NI', 'M', 'E'];
  const ent = allEntries();
  if (f.sorties.length === 1 && !f.sorties[0].hours && f.started) f.sorties[0].hours = Math.max(0.1, Math.round((Date.now() - f.started) / 360000) / 10);
  const flight = engineFlight();
  let built; try { built = buildFormValues(flight); } catch (err) { built = { values: {}, warnings: ['Could not build the form: ' + err.message], closings: {} }; }
  const v = built.values; const C = built.closings || {};
  const events = [...FORM.A.events, ...FORM.B.events];
  const used = events.filter(ev => v[ev.grade] !== 'NR'), rest = events.filter(ev => v[ev.grade] === 'NR');
  const gradeRow = (name, label) => `<div class="ev"><b>${esc(label)}</b><div class="gr">${scale.map(g => `<button class="${v[name] === g ? 'on' : ''} ${['NI', '1', '2'].includes(g) ? 'bad' : ''}" data-a="grade" data-f="${name}" data-v="${g}">${g}</button>`).join('')}</div></div>`;
  const H = { ...autoHours(f), ...Object.fromEntries(Object.entries(f.hours).filter(([, x]) => x !== undefined)) };
  $app.innerHTML = `
  <div class="top"><h1>${esc(f.trainee.goesBy)} ${esc(f.trainee.last)} <span class="sub">· Review</span></h1><button class="tb" data-a="backfly">Back to flight</button></div>
  <div class="wrap">
    ${built.warnings.length ? `<div class="warn">${built.warnings.map(w => `<div>⚑ ${esc(w)}</div>`).join('')}</div>` : ''}
    <div class="card"><h2>Hours</h2>
      ${f.sorties.map((s, i) => `<label class="f">${f.sorties.length > 1 ? `Flight ${i + 1} hours` : 'Flight hours (used)'}</label><input type="number" step="0.1" inputmode="decimal" value="${esc(s.hours)}" data-in="sortie" data-i="${i}">`).join('')}
      <div class="grid3">${[['contactDay', 'Contact day'], ['contactNight', 'Contact night'], ['hoodDay', 'Hood day'], ['hoodNight', 'Hood night'], ['mountain', 'Mountain'], ['ground', 'Ground instr.']]
        .map(([k, l]) => `<div><label class="f">${l}</label><input type="number" step="0.1" inputmode="decimal" value="${esc(H[k] ?? '')}" data-in="hrs" data-k="${k}"></div>`).join('')}</div>
      ${hoodFraction(f) !== null ? '<p class="note">Contact / hood split comes from the time spent on the IFR side (all IFR = hood); day / night from the sun (night = after sunset). Change it if needed.</p>' : ''}
      ${f.evalType.phase ? `<p class="note">Phase ${f.evalType.phase}: starting ${esc(f.phaseHours.starting)}, used ${f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0).toFixed(1)}, remaining ${(Number(f.phaseHours.starting || 0) - f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0)).toFixed(1)} (cap ${[0, 20, 30, 10][f.evalType.phase]} hrs)</p>` : ''}
    </div>
    <div class="card"><h2>Grades — events you logged (change only the exceptions)</h2>${used.map(ev => gradeRow(ev.grade, ev.id.replace('.', ' ') + ' ' + ev.label)).join('')}
      ${['GRADE7BA', 'GRADE7BB'].filter(g => v[g] !== 'NR').map(g => gradeRow(g, g === 'GRADE7BA' ? 'B 7a Non-precision' : 'B 7b Precision')).join('')}
      ${gradeRow('GRADEC', 'C Overall evaluation')}
      <details><summary class="note" style="min-height:44px;display:flex;align-items:center">Untouched events (NR) — ${rest.length}</summary>${rest.map(ev => gradeRow(ev.grade, ev.id.replace('.', ' ') + ' ' + ev.label)).join('')}</details></div>
    <div class="card"><h2>Checklist use</h2>${(() => { const c = checklistSummary(flight);
      return `<p class="note">${c.both} flow + checklist · ${c.flowOnly} flow only · ${c.missedCount} missed${c.missed.length ? ` (${esc(c.missed.join(', '))})` : ''}${c.auto ? ` · suggested: ${c.auto}` : ' · nothing marked on the strip'}</p>
      <div class="row">${['diligent', 'good', 'inconsistent', 'poor'].map(k => `<button class="chip ${c.rating === k ? 'on' : ''}" data-a="clrate" data-v="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
      <p class="note">Written into the closing paragraph.</p>`; })()}</div>
    <div class="card"><h2>Overall performance</h2><div class="row">${[['sat', 'Satisfactory'], ['unsat', 'Unsatisfactory']].map(([k, l]) => `<button class="chip ${(f.overall ?? 'sat') === k ? 'on' : ''}" data-a="overall" data-v="${k}">${l}</button>`).join('')}</div></div>
    <div class="card"><h2>Closing — pick one, then edit if you like</h2>
      ${['short', 'standard', 'detailed'].map(k => `<button class="cl ${!f.closing.text && f.closing.choice === k ? 'on' : ''}" data-a="closing" data-v="${k}"><small>${cap(k)}</small>${esc(C[k] || '')}</button>`).join('')}
      <label class="f">Add a "work on" item</label><input type="text" id="wk" placeholder="e.g. your holding entries"><div class="row" style="margin-top:6px">${f.closing.workItems.map((w, i) => `<button class="chip" data-a="delwork" data-v="${i}">✕ ${esc(w)}</button>`).join('')}<button class="chip" data-a="addwork">Add</button></div>
      ${[['appreciateAttitude', 'Add "I appreciate your positive attitude."'], ['realWorldIMC', 'Real-world IMC flight'], ['annualNight', 'Satisfies Annual Night'], ['annualMountain', 'Satisfies Annual Mountain']]
        .map(([k, l]) => `<label class="sw"><input type="checkbox" data-tg="${k}" ${f.closing.toggles[k] ? 'checked' : ''}> ${l}</label>`).join('')}
    </div>
    <div class="card"><h2>Recommendation paragraph</h2><div class="row">${[[null, 'None'], ['endOfPhase', 'End of phase'], ['restriction', 'Restriction removal']].map(([k, l]) => `<button class="chip ${f.recommendation.kind === k ? 'on' : ''}" data-a="rec" data-v="${k}">${l}</button>`).join('')}</div>
      ${f.recommendation.kind === 'restriction' ? `<label class="f">Restriction</label><input type="text" data-in="rec" data-k="restriction" value="${esc(f.recommendation.restriction || '')}" placeholder="crosswind restriction">
        <label class="f">Action</label><input type="text" data-in="rec" data-k="action" value="${esc(f.recommendation.action || 'be removed completely')}">
        <label class="f">Based on</label><input type="text" data-in="rec" data-k="basis" value="${esc(f.recommendation.basis || '')}" placeholder="your handling of a 20 knot direct crosswind for multiple take offs and landings today">
        <label class="sw"><input type="checkbox" data-in="rec" data-k="caution" ${f.recommendation.caution ? 'checked' : ''}> Add "Please continue to exercise sound judgment…"</label>` : ''}</div>
    <div class="card"><h2>Flight restrictions (page 2)</h2><input type="text" data-in="restrict" value="${esc(f.restrictions.text)}" placeholder="blank, On File, N/A, or the restriction">
      <div class="row" style="margin-top:8px">${['On File', 'N/A'].map(x => `<button class="chip" data-a="restrict" data-v="${x}">${x}</button>`).join('')}${[['none', 'None'], ['nochange', 'No changes'], ['reviewed', 'Reviewed']].map(([k, l]) => `<button class="chip ${f.restrictions.box === k ? 'on' : ''}" data-a="rbox" data-v="${k}">${l}</button>`).join('')}</div></div>
    <div class="card"><h2>Comments page — final text (edit directly if needed)</h2>
      <textarea id="comments" style="min-height:360px;font-family:'Times New Roman',Times,serif" data-in="comments">${esc(f.commentsOverride || v.COMMENTS || '')}</textarea>
      ${f.commentsOverride ? '<button class="chip" data-a="regen" style="margin-top:8px">Discard my edits and regenerate</button>' : '<p class="note">Edits here are kept as typed. Changes above won\'t rewrite it after you edit.</p>'}</div>
    <div class="card"><h2>Finish</h2>
      <div class="grid2"><button class="big" data-a="savefinal">Save final PDF to Drive</button><button class="big" data-a="saveofficial">Save official form to Drive</button></div>
      <button class="big ghost" data-a="tomac" style="margin-top:10px">Finish on the Mac (send to Drafts)</button>
      ${hasG1000(f) ? `<button class="big ghost" data-a="g1000" style="margin-top:10px">${f.g1000 ? `G1000 data added (${f.g1000.files.length} file${f.g1000.files.length > 1 ? 's' : ''}) — add again` : 'Add G1000 data'}</button>` : ''}
      <p class="note">${f.done ? `<b>Saved${f.done.final ? ' · final PDF' : ''}${f.done.official ? ' · official form' : ''}.</b> ` : ''}Final PDF → FTT/Final. Official form → FTT/Official forms. Finish on the Mac → FTT/Drafts; on the Mac open FTT in Safari and tap <b>Drafts</b>. ${ORG.sendTo ? `Send to: ${ORG.sendTo}${f.evalType.annual && ORG.sendToAnnual ? ', ' + ORG.sendToAnnual : ''}.` : ''}</p>
      <p class="note" id="drivenote">${driveNote()}</p>
      <p class="note">${PACK?.instructor?.sigImage ? 'Your signature is added to the forms.' : '<b>No signature:</b> this device has an older app data file. Load the latest FTT App Data.json (Drive → FTT → App data) with Open file on the pre-flight screen.'}</p>
      <div class="row" style="margin-top:10px">
        <button class="chip" data-a="pdf">Open PDF here</button>
        <button class="chip" data-a="flightfile">Save flight file to device</button>
      </div>
      <button class="big ghost" data-a="finishflight" style="margin-top:12px">Done — start a new flight</button>
      <button class="big ghost del" data-a="delcurrent" style="margin-top:10px">Delete this flight</button></div>
  </div>`;
}

/** Contact/hood split from the time spent in the IFR segment (everything on the IFR side is hood time),
 *  and day/night split from the sun (training flights: night starts at sunset). */
const NIGHT_RULE = 'sunset';   // unit rule for training flights: night starts at sunset ('civil' = FAR 1.1 civil twilight)
function flightPlace(f) {
  for (const s of f.sorties) for (const e of s.entries) { const a = APPROACH_DB.airports[e.apt || e.loc]; if (a) return a; }
  return APPROACH_DB.airports.KAUN;
}
function groundHours(f) {   // ground instruction: 0.5 for the first topic, 0.3 for each one after
  const n = f.ground.length + (f.groundText?.trim() && !f.ground.length ? 1 : 0);
  return n ? Math.round((0.5 + 0.3 * (n - 1)) * 10) / 10 : undefined;
}
function autoHours(f) {
  const g = groundHours(f); const gh = g != null ? { ground: g } : {};
  const total = f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0); const L = f.segLog || [];
  if (!total || L.length < 2) return gh;
  const p = flightPlace(f); const ms = { cd: 0, cn: 0, hd: 0, hn: 0 };
  for (let i = 0; i < L.length - 1; i++) {
    if (L[i].seg === 'END') continue; const a = L[i].t, b = L[i + 1].t; if (b <= a) continue;
    const n = p ? nightMs(a, b, p.lat, p.lon, NIGHT_RULE) : (f.night ? b - a : 0); const d = b - a - n;
    if (L[i].seg === 'IFR') { ms.hd += d; ms.hn += n; } else { ms.cd += d; ms.cn += n; }
  }
  const all = ms.cd + ms.cn + ms.hd + ms.hn; if (!all) return gh;
  // tenths: first contact vs hood (so the hood total matches the time on the IFR side), then day vs night inside each
  const tenths = Math.round(total * 10); const hoodT = Math.round((ms.hd + ms.hn) / all * tenths); const conT = tenths - hoodT;
  const split = (t, d, n) => { const nt = d + n ? Math.round(n / (d + n) * t) : 0; return [t - nt, nt]; };
  const [cd, cn] = split(conT, ms.cd, ms.cn), [hd, hn] = split(hoodT, ms.hd, ms.hn);
  return { ...gh, contactDay: cd / 10, contactNight: cn / 10, hoodDay: hd / 10, hoodNight: hn / 10 };
}

function engineFlight() {
  const f = F(); const t = f.trainee;
  const ground = f.ground.length || f.groundText ? groundParagraph(f.ground, f.groundText, f.evalType.phase) : null;
  return { ...f, ground, trainee: { last: t.last, first: t.goesBy, legalFirst: t.first, id: t.id, onForm: t.onForm },
    sorties: f.sorties.map(s => ({ hours: Number(s.hours || 0), entries: s.entries })),
    phaseHours: { starting: Number(f.phaseHours.starting || 0) },
    hours: { total: f.sorties.reduce((a, s) => a + Number(s.hours || 0), 0), ...autoHours(f), ...Object.fromEntries(Object.entries(f.hours).filter(([, x]) => x !== undefined)) },
    closing: { ...f.closing, toggles: { ...(f.evalType.phase ? f.closing.toggles : { ...f.closing.toggles, firstOfPhase: false, lastBeforeCheckride: false, finalOfPhase: false, backAfterBreak: false }), ...(otherList(f.evalType.other).includes('Annual Night') ? { annualNight: true } : {}), ...(otherList(f.evalType.other).includes('Annual Mountain') ? { annualMountain: true } : {}) } },
    overall: f.overall ?? 'sat' };
}

/* ---------------- exports ---------------- */
let assets = null, assetsFrom = null;
async function getAssets() {
  if (assets && assetsFrom === PACK) return assets;   // reload when a newer app data file was loaded
  assets = packAssets(); assetsFrom = PACK; if (!assets) throw new Error('Load the app data file first');
  return assets;
}
function finalValues() {
  const built = buildFormValues(engineFlight());
  if (F().commentsOverride) built.values.COMMENTS = F().commentsOverride;
  return built.values;
}
/** The comments the app generates, before the instructor's edits. */
function generatedComments() { try { return buildFormValues(engineFlight()).values.COMMENTS || ''; } catch { return ''; } }
/** Save the instructor's wording changes (generated vs final) to the edit log. */
function recordEdit(final, source = 'app') {
  const f = F(); if (!f?.trainee) return false;
  S.editLog ??= []; const done = logEdit(S.editLog, { flight: f, generated: generatedComments(), final, source }); save(); return done;
}
const enc = t => new TextEncoder().encode(t);

function driveLabel() {
  const d = Drive.status();
  if (!d.connected) return 'Connect Drive';
  if (d.busy) return 'Drive ↑…';
  if (d.pending) return d.signedIn && navigator.onLine ? `Drive ↑${d.pending}` : navigator.onLine ? `Drive: tap to upload ${d.pending}` : `Drive: ${d.pending} waiting`;
  return 'Drive ✓';
}
function driveChanged() { const b = document.getElementById('drivebtn'); if (b) b.textContent = driveLabel(); const n = document.getElementById('drivenote'); if (n) n.textContent = driveNote(); }
function driveNote() {
  const d = Drive.status(); if (!d.connected) return 'Connect Google Drive on the pre-flight screen to save copies automatically.';
  if (d.error) return `Google Drive: ${d.error}.`;
  if (d.pending) return `Google Drive: ${d.pending} file${d.pending > 1 ? 's' : ''} waiting${!navigator.onLine ? ' for a connection' : !d.signedIn ? ' — tap Drive at the top of the pre-flight screen to sign in' : ''}.`;
  return d.last ? 'Google Drive: everything is saved in the FTT folder.' : 'Google Drive: connected.';
}
/** Two taps to delete: the first arms the button for 4 seconds. */
function armed(b, label = 'Tap again to delete') {
  if (b?.dataset.armed) return true;
  if (b) { const old = b.textContent; b.dataset.armed = '1'; b.textContent = label; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = old; } }, 4000); }
  return false;
}
function deleteFlight(id) {
  S.history = S.history.filter(h => h.flight?.id !== id);
  S.editLog = (S.editLog || []).filter(e => e.flightId !== id);
  Drive.trash(`draft:${id}`); Drive.trash(`final:${id}:`);
  if (S.editLog.length) queueLog(); else Drive.trash('editlog');
  if (S.flight?.id === id) { S.flight = newFlight(); S.screen = 'setup'; S.ui = {}; }
}
/* ---- G1000 flight data: pick the MFD card's log files, review what the data shows, apply what's accepted ---- */
// G1000 aircraft: flagged in the app data, or known by type/model (so an older app data file still works)
function hasG1000(f) { const a = AIRCRAFT.find(x => x.unit === f.aircraft); return !!a && (a.g1000 || /^C208/.test(a.type) || /KA-?200/i.test(a.model || '')); }
let g1k = null;   // { sug, files } while the review sheet is open
async function pickG1000(f) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.style.cssText = 'position:fixed;left:-9999px;opacity:0';
  document.body.appendChild(inp); setTimeout(() => inp.remove(), 600000);
  inp.addEventListener('change', async () => {
    const files = [...inp.files]; inp.remove(); if (!files.length) return;
    toast(`Reading ${files.length} file${files.length > 1 ? 's' : ''}…`);
    const logs = [];
    for (const fl of files) { try { const L = parseLog(await fl.text(), fl.name); if (L) logs.push(L); } catch { /* skip */ } }
    if (!logs.length) return toast("Those files aren't G1000 data logs (the log_YYMMDD_… .csv files from the MFD card)");
    // only the logs that overlap this flight (a card holds weeks of flights)
    const ts = f.sorties.flatMap(s => s.entries.map(e => e.t)).filter(Boolean);
    const win = ts.length ? [Math.min(...ts) - 2 * 3600000, Math.max(...ts) + 2 * 3600000] : null;
    const use = win ? logs.filter(L => L.t.at(-1) >= win[0] && L.t[0] <= win[1]) : logs;
    if (!use.length) return toast(`None of those logs cover this flight (${new Date(win[0] + 2 * 3600000).toLocaleString()})`);
    const S = joinLogs(use); const r = analyzeG1000(S, { window: win });
    if (!r.legs.length) return toast('No flying found in those logs for this flight');
    const acft = AIRCRAFT.find(x => x.unit === f.aircraft), lim = limitsFor(acft), E = g1Entries(f);
    let more = [];
    try { more = more.concat(suggestOps(r, S, f, analyzeOps(S, r, lim), lim, g1AddEntry, E)); } catch (e) { console.warn('g1000 ops', e); }
    try { more = more.concat(suggestRoute(analyzeRoute(S, r), f, E, g1AddEntry)); } catch (e) { console.warn('g1000 route', e); }
    g1k = { sug: suggestG1000(r, S, f).concat(more), files: use.map(L => L.name) };
    showG1000();
  });
  inp.click();
}
function showG1000() {
  const G = { log: 'Corrections to your log', new: 'In the data but not in your log', ifr: 'IFR route flown', acs: 'ACS standards check (Commercial / Instrument ACS)', ops: 'Limits, speeds and procedures (flight manual)', hours: 'Flight time' };
  const rows = Object.entries(G).map(([k, title]) => {
    const list = g1k.sug.filter(x => x.group === k); if (!list.length) return '';
    return `<h4 class="g1h">${title}</h4>` + list.map(x => `<label class="g1row">${x.info ? '<span class="g1i">ℹ︎</span>' : `<input type="checkbox" data-g1="${x.id}" ${x.on ? 'checked' : ''}>`}
      <span><span><b>${esc(x.label)}</b>${x.grade ? ` <i class="g1g">grade ${esc(x.grade)}</i>` : ''}</span><small>${esc(x.detail)}${x.ref ? `\n${esc(x.ref)}` : ''}</small></span></label>`).join('');
  }).join('');
  sheet(`<h3>G1000 data</h3><p class="note">${esc(g1k.files.join(', '))}. Tick what to use; nothing changes until you tap Apply.</p>
    ${rows || '<p class="note">Nothing to add: the data matches your log.</p>'}
    <div class="actions"><button class="big" data-a="g1apply">Apply</button><button class="big ghost" data-a="close">Cancel</button></div>`);
}
function toHistory(f) {
  const ef = engineFlight(); const used = ef.sorties.reduce((x, s) => x + s.hours, 0);
  const rec = { id: Date.now(), date: f.date, trainee: f.trainee, evalType: f.evalType, remaining: f.evalType.phase ? Math.round((ef.phaseHours.starting - used) * 10) / 10 : null, flight: f };
  const i = S.history.findIndex(h => h.flight?.id === f.id);
  if (i >= 0) S.history[i] = { ...rec, id: S.history[i].id }; else S.history.push(rec);
}
async function finalize(f, kind) {
  recordEdit(f.commentsOverride || ''); const A = await getAssets();
  const official = kind === 'official';
  const b = official ? fillOfficialForm(A.template, A.meta, buildDatasets(finalValues(), A.skeleton, A.checks)) : buildPrintPdf(finalValues(), A);
  const name = `${fileBase()} ${official ? 'Form' : 'Print'}.pdf`;
  const firstFinish = !f.done;
  f.done = { ...(f.done || {}), [official ? 'official' : 'final']: new Date().toISOString() };
  toHistory(f); save();
  if (!Drive.status().connected) { toast('Google Drive is not connected, so the file was saved to this device instead'); return saveFile(name, b); }
  Drive.queue(`final:${f.id}:${official ? 'form' : 'print'}`, official ? 'Official forms' : 'Final', name, b, 'application/pdf');
  queueDraft(f); if (firstFinish) Drive.move(`draft:${f.id}`, 'Drafts', 'Flight files'); queueLog();
  render(); await new Promise(r => setTimeout(r, 300)); if (Drive.renewIfNeeded()) return;
  toast(navigator.onLine && Drive.status().signedIn ? `Saving ${official ? 'official form' : 'final PDF'} to Drive…` : `${official ? 'Official form' : 'Final PDF'} will upload to Drive when there is a connection`);
}
function queueDraft(f) { Drive.queue(`draft:${f.id}`, 'Drafts', `${fileBaseFor(f)} Flight.json`, flightFile(f, S.editLog), 'application/json'); }
function queueLog() { if (S.editLog?.length) Drive.queue('editlog', 'Edit log', 'FTT Edit Log.json', logFile(S.editLog), 'application/json'); }
function fileBase() { return fileBaseFor(F()); }
function fileBaseFor(f) {
  const d = f.date.replace(/-/g, '');
  const same = S.history.filter(h => h.trainee?.id === f.trainee.id && h.date === f.date);
  const mine = same.findIndex(h => h.flight?.id === f.id);
  const n = mine >= 0 ? mine : same.length;   // a re-opened flight keeps its own number
  return `${f.trainee.last} FTT ${f.evalType.phase ? `Phase ${f.evalType.phase} ` : ''}${d}${n ? ` Flight${n + 1}` : ''}`;
}
async function saveFile(filename, bytes, type = 'application/pdf') {
  const dl = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
  if (dl) {
    try { await dl.save({ filename, data: bytes }); return; } catch (err) { if (err?.code === 'declined') return; }
  }
  const file = new File([bytes], filename, { type });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch { /* fall through */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
}

/** Open a flight file, an edit log, or an official form edited in Adobe. */
async function openFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.pdf$/i.test(file.name) || (bytes[0] === 0x25 && bytes[1] === 0x50)) {
    const f = F(); if (!f?.trainee) return toast('Open the flight first, then import its signed form');
    const data = await readOfficialForm(bytes).catch(() => null);
    if (!data || !data.COMMENTS) return toast('Could not read the comments from that PDF');
    const pilot = (data.PILOTNME || '').toUpperCase();
    if (pilot && f.trainee && !pilot.includes(String(f.trainee.last).toUpperCase())) return toast(`That form is for ${data.PILOTNME}, not ${f.trainee.last}`);
    f.commentsOverride = data.COMMENTS; const logged = recordEdit(data.COMMENTS, 'adobe');
    render(); return toast(logged ? 'Final comments imported and your wording changes logged' : 'Imported — no wording changes from the app version');
  }
  if (!bytes.length) return toast(`"${file.name}" came through empty. If it's in iCloud or Google Drive, open it in the Files app first so it downloads, then try again.`);
  let j; try { j = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')); }
  catch { return toast(`Couldn't read "${file.name}" (${Math.round(bytes.length / 1024)} KB). It isn't an FTT app data, flight or edit log file, or it didn't finish downloading.`); }
  S.editLog ??= [];
  if (j.kind === PACK_KIND) { try { await installPack(j); } catch (e) { return toast(`App data not saved: ${e.message || e}`); } if (S.flight && !S.flight.instructor?.sig) S.flight.instructor = { ...INSTRUCTOR }; render(); return toast(`App data loaded: ${j.roster.length} pilots`); }
  if (KINDS.log.includes(j.kind)) { mergeEdits(S.editLog, j.edits); save(); render(); return toast(`Edit log merged (${S.editLog.length} entries)`); }
  if (!KINDS.flight.includes(j.kind) || !j.flight) return toast('That file is not an FTT flight file');
  mergeEdits(S.editLog, j.edits);
  const h = S.history.find(x => x.flight?.id === j.flight.id); if (h) h.flight = j.flight;
  S.flight = j.flight; S.screen = 'review'; S.ui = { tabs: {}, segment: 'VFR', failures: {}, loc: '' };
  render(); return toast(`Opened ${j.flight.trainee?.last || 'flight'} ${j.flight.date}`);
}

/* ---------------- events ---------------- */
function wire(root) {
  root.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => act(b.dataset.a, b.dataset.v, b)));
  root.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => {
    draft[b.dataset.pick] = b.dataset.v;
    root.querySelectorAll(`[data-pick="${b.dataset.pick}"]`).forEach(x => x.classList.toggle('on', x === b));
  }));
  root.querySelectorAll('[data-in]').forEach(i => i.addEventListener(i.type === 'checkbox' ? 'change' : 'change', () => input(i)));
  root.querySelectorAll('[data-tg]').forEach(i => i.addEventListener('change', () => { F().closing.toggles[i.dataset.tg] = i.checked; render(); }));
}
const mo = new MutationObserver(() => wire($app));
mo.observe($app, { childList: true });
document.addEventListener('click', ev => { const b = ev.target.closest('.toast [data-a]'); if (b) act(b.dataset.a, b.dataset.v, b); });

function input(i) {
  const f = F(); const k = i.dataset.in;
  if (k === 'aptx') { if (!i.value.trim()) return; draft = { apt: i.value.trim().toUpperCase(), name: '', how: '', via: '' }; return openSheet('approach', 'keep'); }
  if (k === 'apx') { if (!i.value.trim()) return; draft.name = i.value.trim(); draft.via = ''; return openSheet('approach', 'keep'); }
  if (k === 'date') f.date = i.value;
  else if (k === 'other') { f.evalType.other = i.value; }
  else if (k === 'unit') { f.unit = i.value; if (f.trainee && f.trainee.unit !== i.value) f.trainee = null; const ac = acFor(i.value); f.aircraft = ac.length === 1 ? ac[0].unit : ''; }
  else if (k === 'anytail') { if (i.value) f.aircraft = i.value; }
  else if (k === 'phstart') f.phaseHours.starting = i.value;
  else if (k === 'groundText') f.groundText = i.value;
  else if (k === 'sortie') f.sorties[Number(i.dataset.i)].hours = i.value;
  else if (k === 'hrs') f.hours[i.dataset.k] = i.value === '' ? undefined : Number(i.value);
  else if (k === 'rec') f.recommendation[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.value;
  else if (k === 'restrict') f.restrictions.text = i.value;
  else if (k === 'comments') { f.commentsOverride = i.value; recordEdit(i.value); save(); return; }
  render();
}

async function act(a, v, el) {
  const f = F(); const ui = S.ui;
  switch (a) {
    case 'night': S.night = !S.night; return render();
    case 'trainee': f.trainee = { ...ROSTER.find(p => p.id === v) }; f.phaseHours.starting = ''; return render();
    case 'aircraft': f.aircraft = v; return render();
    case 'et': {
      const et = f.evalType; et.phase = v.startsWith('p') ? Number(v[1]) : null; et.remedial = v === 'rem'; et.annual = v === 'ann';
      et.quarterly = !et.phase; f.phaseHours.starting = ''; return render();
    }
    case 'other': { const l = otherList(f.evalType.other); f.evalType.other = (l.includes(v) ? l.filter(x => x !== v) : [...l, v]).join(' / '); return render(); }
    case 'ground': f.ground = f.ground.includes(v) ? f.ground.filter(x => x !== v) : [...f.ground, v]; return render();
    case 'start': if (!f.trainee || !f.aircraft) return; S.screen = 'fly'; S.ui = { tabs: {}, segment: 'VFR', failures: {}, loc: '', gpsAuto: true }; f.segLog = []; return render();
    case 'history':
      return sheet(`<h3>Saved forms</h3>${S.history.slice().reverse().map((h, i) => `<div class="hist"><span>${esc(h.date)} · ${esc(h.trainee?.last)} · ${esc(h.evalType?.phase ? 'Phase ' + h.evalType.phase : 'Quarterly')}</span><button class="tb ghost" data-a="reopen" data-v="${S.history.length - 1 - i}">Open</button><button class="tb ghost del" data-a="delflight" data-v="${esc(h.flight?.id ?? '')}">Delete</button></div>`).join('')}<div class="actions"><button class="big ghost del" data-a="delall">Delete all saved flights</button><button class="big ghost" data-a="close">Close</button></div>
        <p class="note">Delete removes the flight and its edit-log entries from this device and moves its Google Drive copies to the Drive trash.</p>`);
    case 'delflight': {
      if (!armed(el)) return;
      const id = S.history.find(h => String(h.flight?.id) === v)?.flight?.id ?? v;
      deleteFlight(id); save(); render(); toast('Flight deleted');
      return S.history.length ? act('history') : closeSheet();
    }
    case 'delall': {
      if (!armed(el, 'Tap again to delete all')) return;
      for (const h of [...S.history]) deleteFlight(h.flight?.id);
      S.history = []; save(); closeSheet(); render(); return toast('All saved flights deleted');
    }
    case 'delcurrent': {
      if (!armed(el, 'Tap again to delete this flight')) return;
      deleteFlight(f.id); S.flight = newFlight(); S.screen = 'setup'; S.ui = {}; save(); render(); return toast('Flight deleted');
    }
    case 'reopen': S.flight = S.history[Number(v)].flight; S.screen = 'review'; closeSheet(); return render();
    case 'tab': ui.tabs[ui.segment] = v; return render();
    case 'seg': ui.segment = v; if (f.started) segMark(v); return render();
    case 'flow': {
      const [sg, ti, gi, ii] = v.split(':'); const it = FLOW[sg][Number(ti)].groups[Number(gi)].items[Number(ii)];
      ui.btnPending = { key: `${sg}:${it.label}`, t: Date.now() };
      if (it.sheet) return openSheet(it.sheet);
      if (it.to) {
        const departed = sortie().entries.some(e => e.type === 'depart');
        return log(departed ? { type: 'pattern', items: [`${/^[aeiou]/.test(it.to) ? 'an' : 'a'} ${it.to} takeoff`] } : { type: 'depart', how: `${it.to} takeoff` });
      }
      return log(structuredClone(it.e));
    }
    case 'man': ui.btnPending = null; if (v === 'IIMC') return log({ type: 'iimc' });
      return log(v.startsWith('a ') || v.startsWith('an ') || el.dataset.g === 'Pattern' ? { type: 'pattern', items: [v] } : { type: 'maneuvers', items: [v] });
    case 'ep': ui.btnPending = null; return log({ type: 'ep', name: v });
    case 'scen': ui.btnPending = null; return log({ type: 'scenario', name: v });
    case 'failtoggle': {
      const on = !ui.failures[v]; ui.failures[v] = on;
      if (on) return log({ type: 'failure', system: v, action: 'fail', pp: AVIONICS[acType()].partial.includes(v) });
      return log({ type: 'failure', system: v, action: on ? 'fail' : 'restore' });
    }
    case 'restore': ui.failures[v] = false; return log({ type: 'failure', system: v, action: 'restore' });
    case 'locsheet': return openSheet('loc');
    case 'setloc': {
      const x = document.getElementById('locx')?.value.trim(); const autoOn = document.getElementById('gpsauto')?.checked;
      const picked = x || (draft.loc !== (ui.loc || '') ? draft.loc : '');
      closeSheet();
      if (autoOn && !picked) { ui.gpsAuto = true; onFix(); return render(); }
      ui.gpsAuto = false; ui.gnd = false;
      const loc = picked || draft.loc;
      if (!loc || loc === ui.loc) return render();
      const moved = allEntries().length > 0; ui.loc = loc; ui.rwy = '';
      if (moved) return log({ type: 'proceed', to: loc, loc }, `Proceeded to ${loc}`);
      return render();
    }
    case 'sheet': return openSheet(v);
    case 'finish': return openSheet('finish');
    case 'ap': {  // step through the start-approach sheet
      const k = el.dataset.k; const n = document.getElementById('apx')?.value.trim();
      if (n && k !== 'name') draft.name = n;
      draft[k] = v;
      if (k === 'apt' && draft._sheet === 'approach') { draft.name = ''; draft.how = ''; draft.via = ''; }
      if (k === 'name') { draft.via = ''; draft.mins = ''; draft.kind = 'ILS'; }
      if (k === 'mins' && draft.mins === v && el.classList.contains('on')) draft.mins = '';
      if (k === 'trans' && el.classList.contains('on')) draft.trans = '';
      if (draft._sheet === 'dp' && k === 'apt') { draft.rwy = ''; draft.trans = ''; }
      if (draft._sheet === 'dp' && k === 'name') draft.trans = '';
      if (draft._sheet === 'visual' && k === 'apt') draft.rwy = '';
      return openSheet(draft._sheet || 'approach', 'keep');
    }
    case 'startappr': {
      const n = document.getElementById('apx')?.value.trim(); if (n) draft.name = n;
      const via = document.getElementById('viax')?.value.trim() || draft.via || '';
      if (!draft.name || !draft.how) return;
      closeSheet(); return log({ type: 'approach', name: (draft.kind === 'LOC' ? draft.name.replace(/^ILS /, 'LOC ') : draft.name) + (draft.mins ? ' ' + draft.mins : ''), apt: draft.apt || '', via: draft.how === 'pilot nav' ? via : '', how: draft.how, open: true, section: 'IFR' });
    }
    case 'rwy': ui.rwy = ui.rwy === v ? '' : v; return render();
    case 'clrate': f.checklist ??= { marks: [], rating: null }; f.checklist.rating = f.checklist.rating === v ? null : v; return render();
    case 'navsrc': ui.navSrc = v; return render();
    case 'clall': {
      const type = AIRCRAFT.find(a => a.unit === f.aircraft)?.type || 'GA8';
      return sheet(`<h3>Checklists</h3><p class="note">Logging as: <b>${CL_MODES[ui.clMode || '']}</b> (change it with the button at the left of the strip).</p>
        <div class="clgrid">${clStrip(f, type)}</div><div class="actions"><button class="big ghost" data-a="close">Close</button></div>`);
    }
    case 'clmode': ui.clMode = { '': 'flow', flow: 'miss', miss: '' }[ui.clMode || '']; return render();
    case 'cl': {
      f.checklist ??= { marks: [], rating: null };
      let how = ui.clMode === 'flow' ? 'flow' : ui.clMode === 'miss' ? 'miss' : 'both'; ui.clMode = '';
      if (how === 'flow' && READ_DO.test(v)) how = 'notReadDo';   // Before Take-Off must be a read-do
      f.checklist.marks.push({ name: v, how, ok: how === 'both' || how === 'flow', t: Date.now(), section: ui.segment });
      const said = { both: 'flow + checklist ✓', flow: 'flow only', miss: '✗ missed', notReadDo: 'from memory, not read-do ✗' }[how];
      closeSheet(); render(); return toast(`${v}: ${said}`, null, 'clundo');
    }
    case 'clundo': f.checklist?.marks.pop(); document.querySelector('.toast')?.remove(); return render();
    case 'epcl2': { const e = allEntries().find(x => x.t === Number(v)); if (e) e.cl = e.cl === el.dataset.k ? undefined : el.dataset.k; return openSheet('edit', v); }
    case 'epcl': { const e = allEntries().find(x => x.t === Number(v)); if (e) { if (el.dataset.k === 'bad') e.outcome = 'issue'; else { e.cl = el.dataset.k; if (e.outcome === 'issue') delete e.outcome; } } document.querySelector('.toast')?.remove(); save(); return render(); }
    case 'logdp': {
      if (!draft.name) return; closeSheet();
      return log({ type: 'dp', apt: draft.apt || '', name: draft.name, rwy: draft.rwy || '', trans: draft.trans || '', section: 'IFR' });
    }
    case 'logvisual': {
      if (!draft.apt) return; closeSheet();
      return log({ type: 'visual', apt: draft.apt, rwy: draft.rwy || '' });
    }
    case 'logcircle': {
      const ctx = approachContext(); const end = `a circle to land${draft.rwy ? ' to RWY ' + draft.rwy : ''}`;
      if (ctx.open) {
        const mode = modeText(draft.how, ctx); if (!mode) { alertIn('Pick how the approach was flown.'); return; }
        ctx.open.closed = true; closeSheet(); return log({ type: 'approachEnd', mode, end, section: 'IFR' });
      }
      const last = [...allEntries()].reverse().find(e => e.type === 'approach' || e.type === 'approachEnd');
      last.end = end; closeSheet(); render(); return toast(describe(last), last.t);
    }
    case 'logmissed': {
      if (!draft.end) { alertIn('Pick published or alternate missed.'); return; }
      const ctx = approachContext();
      if (ctx.open) {
        draft.mode = modeText(draft.how, ctx); if (!draft.mode) { alertIn('Pick how the approach was flown.'); return; }
        ctx.open.closed = true; closeSheet(); return log({ type: 'approachEnd', mode: draft.mode, end: draft.end, section: 'IFR' });
      }
      const last = [...allEntries()].reverse().find(e => e.type === 'approach' || e.type === 'approachEnd');
      last.end = draft.end; closeSheet(); render(); return toast(`${describe(last)}`, last.t);
    }
    case 'finishappr': {
      draft.mode = draft.other || modeText(draft.how, approachContext());
      if (!draft.mode) { alertIn('Pick how the approach was flown.'); return; }
      const open = allEntries().find(e => e.type === 'approach' && e.open && !e.closed); if (open) open.closed = true;
      closeSheet(); return log({ type: 'approachEnd', mode: draft.mode, end: draft.end || '', section: 'IFR' });
    }
    case 'addroute': { const r = document.getElementById('route'); r.value = r.value ? `${r.value}, ${v}` : v; return; }
    case 'logclear': { const route = document.getElementById('route').value.trim(); closeSheet(); return log({ type: 'clearance', apt: ui.loc || '', to: draft.to || '', route, section: 'IFR' }); }
    case 'loghold': { let x = document.getElementById('fixx')?.value.trim().toUpperCase(); if (/^[A-Z0-9]{2,3}$/.test(x || '')) x += ' VOR'; closeSheet(); return log({ type: 'hold', fix: x || draft.fix || ui.loc || '', where: draft.where || 'at', section: 'IFR' }); }
    case 'logpatrol': {
      const x = document.getElementById('placex')?.value.trim(); closeSheet();
      return log({ type: 'patrol', place: x || draft.place || '', city: !x });
    }
    case 'lognavtrack': {
      const x = document.getElementById('fixx')?.value.trim().toUpperCase(); const n = document.getElementById('numx')?.value.trim();
      const fix = x ? (/^[A-Z0-9]{2,3}$/.test(x) ? x + ' VOR' : x) : draft.fix; if (!fix) return alertIn('Pick a navaid.');
      closeSheet(); return log({ type: 'navtrack', what: draft.what === 'arc' ? 'arc' : 'track', fix, [draft.what === 'arc' ? 'dme' : 'radial']: n || '', section: 'IFR' });
    }
    case 'lognote': { const t = document.getElementById('nt').value.trim(); closeSheet(); if (t) log({ type: 'free', text: t }); return; }
    case 'edit': document.querySelector('.toast')?.remove(); return openSheet('edit', v);
    case 'saveent': {
      const e = allEntries().find(x => x.t === draft.t); const t = document.getElementById('nt').value.trim();
      if (t) (e.notes ??= []).push({ kind: draft.kind || 'remember', text: t });
      const iss = document.getElementById('issue'); if (iss) e.outcome = iss.checked ? 'issue' : undefined;
      e.section = document.getElementById('ifr').checked ? 'IFR' : 'VFR';
      e.say = document.getElementById('say').value.trim() || undefined;
      closeSheet(); return render();
    }
    case 'delnote': { const e = allEntries().find(x => x.t === draft.t); e.notes.splice(Number(v), 1); render(); return openSheet('edit', draft.t); }
    case 'delent': for (const s of f.sorties) s.entries = s.entries.filter(x => x.t !== draft.t); closeSheet(); return render();
    case 'undo': {
      const s = [...f.sorties].reverse().find(x => x.entries.length); const e = s?.entries.pop();
      if (e?.type === 'failure') ui.failures[e.system] = e.action !== 'fail';
      if (e?.type === 'approachEnd') { const o = [...allEntries()].reverse().find(x => x.type === 'approach' && x.closed); if (o) o.closed = false; }
      return render();
    }
    case 'timeline': return openSheet('timeline');
    case 'menu': return openSheet('menu');
    case 'newsortie': f.sorties.push({ hours: '', entries: [] }); closeSheet(); return render();
    case 'nightflight': f.night = !f.night; closeSheet(); return render();
    case 'tosetup': closeSheet(); S.screen = 'setup'; return render();
    case 'land': if (f.started) segMark('END'); S.screen = 'review'; return render();
    case 'backfly': S.screen = 'fly'; if (f.started) segMark(ui.segment || 'VFR'); return render();
    case 'close': return closeSheet();
    case 'grade': f.grades[el.dataset.f] = v; return render();
    case 'overall': f.overall = v; return render();
    case 'closing': f.closing.choice = v; f.closing.text = ''; return render();
    case 'addwork': { const w = document.getElementById('wk').value.trim(); if (w) f.closing.workItems.push(w); return render(); }
    case 'delwork': f.closing.workItems.splice(Number(v), 1); return render();
    case 'rec': f.recommendation = { ...f.recommendation, kind: v === 'null' ? null : v }; return render();
    case 'restrict': f.restrictions.text = v; return render();
    case 'rbox': f.restrictions.box = f.restrictions.box === v ? null : v; return render();
    case 'flightfile': { recordEdit(f.commentsOverride || ''); return saveFile(`${fileBase()} Flight.json`, enc(flightFile(f, S.editLog)), 'application/json'); }
    case 'exportlog': return saveFile(`FTT Edit Log ${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`, enc(logFile(S.editLog)), 'application/json');
    case 'pickfile': {
      // iOS (Home Screen apps especially) may drop the change event of an input that isn't in the page, so attach it.
      const inp = document.createElement('input'); inp.type = 'file'; inp.style.cssText = 'position:fixed;left:-9999px;opacity:0';
      document.body.appendChild(inp); setTimeout(() => inp.remove(), 10 * 60 * 1000); if (v === 'pdf') inp.accept = '.pdf,application/pdf';   // no filter for JSON: iOS greys out .json files when one is set
      inp.addEventListener('change', () => { if (inp.files[0]) { toast(`Reading ${inp.files[0].name}…`); openFile(inp.files[0]); } inp.remove(); }); inp.click(); return;
    }
    case 'regen': f.commentsOverride = ''; recordEdit(''); return render();
    case 'pdf': { recordEdit(f.commentsOverride || ''); const A = await getAssets(); return saveFile(`${fileBase()} Print.pdf`, buildPrintPdf(finalValues(), A)); }
    case 'official': { recordEdit(f.commentsOverride || ''); const A = await getAssets(); return saveFile(`${fileBase()} Form.pdf`, fillOfficialForm(A.template, A.meta, buildDatasets(finalValues(), A.skeleton, A.checks))); }
    case 'savefinal': return finalize(f, 'final');
    case 'saveofficial': return finalize(f, 'official');
    case 'g1000': return pickG1000(f);
    case 'g1apply': {
      if (!g1k) return closeSheet();
      const on = new Set([...document.querySelectorAll('[data-g1]')].filter(x => x.checked).map(x => x.dataset.g1));
      // new entries first, so the standards notes can attach to them
      const picked = g1k.sug.filter(x => on.has(x.id)).sort((a, b) => (a.group === 'new' ? 0 : 1) - (b.group === 'new' ? 0 : 1));
      for (const x of picked) { try { x.apply(f); } catch (e) { console.warn('g1000 apply', e); } }
      f.g1000 = { files: g1k.files, at: Date.now(), applied: picked.length };
      g1k = null; closeSheet(); save(); render(); return toast(`${picked.length} change${picked.length === 1 ? '' : 's'} from the G1000 data applied${f.commentsOverride ? '. Your edited comments were kept as typed; tap "Discard my edits and regenerate" to bring the changes into the narrative' : ''}`);
    }
    case 'tomac': {
      recordEdit(f.commentsOverride || '');
      if (!Drive.status().connected) return toast('Connect Google Drive first (pre-flight screen), or use "Save flight file to device"');
      toHistory(f); queueDraft(f); queueLog(); save(); render();
      await new Promise(r => setTimeout(r, 300)); if (Drive.renewIfNeeded()) return;
      return toast(navigator.onLine ? 'Sent to FTT/Drafts — open it on the Mac from Drafts' : 'Will go to FTT/Drafts when there is a connection');
    }
    case 'drafts': {
      if (!Drive.status().connected) return toast('Connect Google Drive first');
      if (!Drive.status().signedIn) return Drive.signIn({ silent: true });
      sheet('<h3>Drafts in Google Drive</h3><p class="note">Loading…</p>');
      let files; try { files = (await Drive.list('Drafts')).filter(x => /\.json$/i.test(x.name)); }
      catch (e) { closeSheet(); return e.message === 'signin' ? Drive.signIn() : toast(`Couldn't list Drafts: ${e.message}`); }
      closeSheet();
      return sheet(`<h3>Drafts in Google Drive</h3>${files.length ? files.map(x => `<div class="hist"><span>${esc(x.name.replace(/\.json$/i, ''))}<br><small class="note">${esc(new Date(x.modifiedTime).toLocaleString())}</small></span><button class="tb ghost" data-a="opendraft" data-v="${esc(x.id)}">Open</button></div>`).join('') : '<p class="note">No drafts waiting. Use "Finish on the Mac" at the end of a flight.</p>'}<div class="actions"><button class="big ghost" data-a="close">Close</button></div>`);
    }
    case 'opendraft': {
      try { const bytes = await Drive.download(v); closeSheet(); return openFile(new File([bytes], 'draft.json', { type: 'application/json' })); }
      catch (e) { return toast(`Couldn't open the draft: ${e.message === 'signin' ? 'sign in again' : e.message}`); }
    }
    case 'drive': {
      const d = Drive.status();
      if (!navigator.onLine) return toast(d.connected ? `${d.pending} file(s) will upload when there is a connection` : 'Connect Google Drive when you have a connection');
      if (!d.connected) return Drive.signIn();
      if (!d.signedIn) return Drive.signIn({ silent: true });
      if (d.pending) { Drive.flush(); return toast('Uploading to Google Drive…'); }
      return toast(d.error ? `Google Drive: ${d.error}` : 'Google Drive is up to date (FTT folder)');
    }
    case 'finishflight': {
      toHistory(f); if (!f.done) queueDraft(f); queueLog();
      S.flight = newFlight(); S.screen = 'setup'; S.ui = {}; return render();
    }
  }
}
function alertIn(msg) { const s = document.querySelector('.sheet'); if (!s) return; let p = s.querySelector('.warn'); if (!p) { p = document.createElement('div'); p.className = 'warn'; s.prepend(p); } p.textContent = msg; }

Drive.init(driveChanged);
loadPack().then(() => { if (S.flight && !S.flight.instructor?.sig) S.flight.instructor = { ...INSTRUCTOR }; render(); });
}
