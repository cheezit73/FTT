"""Build lib/approaches.js from the FAA CIFP (ARINC 424 v18) for California (ICAO region K2)."""
import sys, os, json, re, zipfile, io, collections, openpyxl
zpath, out = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(zpath)
L = io.TextIOWrapper(z.open('FAACIFP18'), encoding='latin-1').read().splitlines()
cycle = re.search(r'CIFP_(\d{6})', zpath)
def dms(s):  # N38331912 / W121174996
    h = s[0]; deg = int(s[1:3] if h in 'NS' else s[1:4]); r = s[3:] if h in 'NS' else s[4:]
    v = deg + int(r[0:2]) / 60 + (int(r[2:4]) + int(r[4:6]) / 100) / 3600
    return round(-v if h in 'SW' else v, 5)
nav = {}
airports, fixes, rwys, sids = {}, {}, collections.defaultdict(list), collections.OrderedDict()
for l in L:
    if l.startswith('SUSAP ') and l[12] == 'A' and l[10:12] == 'K2':
        el = l[56:61].strip()
        airports[l[6:10].strip()] = {'name': l[93:123].strip().title(), 'lat': dms(l[32:41]), 'lon': dms(l[41:51]), 'elev': int(el) if el.lstrip('-').isdigit() else 0, 'use': l[80], 'approaches': [], 'deps': []}
    if l.startswith('SUSAP ') and l[12] == 'G' and l[10:12] == 'K2' and l[13:15] == 'RW':
        r = l[15:18].strip().lstrip('0')
        if r and r not in rwys[l[6:10].strip()]: rwys[l[6:10].strip()].append(r)
    if l.startswith('SUSAP ') and l[12] == 'D' and l[10:12] == 'K2':
        sid = sids.setdefault((l[6:10].strip(), l[13:19].strip()), {'rwys': [], 'trans': []})
        t = l[20:25].strip()
        if t.startswith('RW'):
            base = t[2:4].lstrip('0'); suf = t[4:5]
            for r in ([base + 'L', base + 'R'] if suf == 'B' else [base + suf]):
                if r not in sid['rwys']: sid['rwys'].append(r)
        elif t and l[19] in '3569' and t not in sid['trans']: sid['trans'].append(t)
    # navaids and enroute intersections around California, for holds, tracking and DME arcs
    try:
        if l.startswith('SUSAD ') and l[32] in 'NS':
            la, lo = dms(l[32:41]), dms(l[41:51])
            if 32.3 < la < 42.1 and -124.7 < lo < -114: nav[l[13:17].strip() + ' VOR'] = ['V', la, lo, l[93:123].strip().title()]
        elif l.startswith('SUSADB') and l[32] in 'NS':
            la, lo = dms(l[32:41]), dms(l[41:51])
            if 32.3 < la < 42.1 and -124.7 < lo < -114: nav[l[13:17].strip() + ' NDB'] = ['N', la, lo, l[93:123].strip().title()]
        elif l.startswith('SUSAEAENRT') and l[32] in 'NS':
            la, lo = dms(l[32:41]), dms(l[41:51]); idt = l[13:18].strip()
            if 32.3 < la < 42.1 and -124.7 < lo < -114 and re.match(r'^[A-Z]{5}$', idt): nav.setdefault(idt, ['F', la, lo, ''])
    except Exception: pass
    # fix coordinates: terminal waypoints (P C), enroute waypoints (E A), VHF navaids (D)
    if l.startswith('SUSAP ') and l[12] == 'C':
        try: fixes.setdefault(l[13:18].strip(), (dms(l[32:41]), dms(l[41:51])))
        except Exception: pass
    elif l.startswith('SUSAEA'):
        try: fixes.setdefault(l[13:18].strip(), (dms(l[32:41]), dms(l[41:51])))
        except Exception: pass
    elif l.startswith('SUSAD ') and l[32] in 'NS':
        try: fixes.setdefault(l[13:17].strip() + ' VOR', (dms(l[32:41]), dms(l[41:51])))
        except Exception: pass
TYPE = {'I': 'ILS', 'L': 'LOC', 'R': 'GPS', 'P': 'GPS', 'H': 'RNP', 'V': 'VOR', 'S': 'VOR', 'D': 'VOR/DME', 'N': 'NDB', 'Q': 'NDB/DME',
        'X': 'LDA', 'U': 'SDF', 'B': 'LOC BC', 'G': 'IGS', 'J': 'GLS'}
ORDER = 'ILXBUGJRPHVSDNQ'
def name(pid):
    m = re.match(r'^(RNV|VOR|VDM|NDB|LDA|GPS)-([A-Z])$', pid)
    if m: return {'RNV': 'GPS', 'VOR': 'VOR', 'VDM': 'VOR/DME', 'NDB': 'NDB', 'LDA': 'LDA', 'GPS': 'GPS'}[m.group(1)] + ' ' + m.group(2)
    t = TYPE.get(pid[0]); m = re.match(r'^(\d\d)([LRC]?)-?([A-Z]?)$', pid[1:])
    if not t or not m: return None
    return f"{t} {int(m.group(1))}{m.group(2)}{' ' + m.group(3) if m.group(3) else ''}"
procs = collections.OrderedDict()
for l in L:
    if not (l.startswith('SUSAP ') and l[12] == 'F' and l[10:12] == 'K2'): continue
    apt, pid, rt, trans = l[6:10].strip(), l[13:19].strip(), l[19], l[20:25].strip()
    fix, fsec, desc4, leg = l[29:34].strip(), l[36:38], l[42], l[47:49]
    p = procs.setdefault((apt, pid), {'trans': [], 'if': None})
    if rt == 'A' and trans:
        lab = trans
        if fsec == 'D ' and fix == trans: lab = trans + ' VOR'
        if lab not in p['trans'] and (trans + ' VOR') not in p['trans']: p['trans'].append(lab)
    elif rt != 'A' and leg == 'IF' and fix and not p['if']:
        p['if'] = fix
for (apt, pid), p in procs.items():
    if apt not in airports: continue
    nm = name(pid)
    if not nm: continue
    iafs = list(p['trans'])
    if p['if'] and p['if'] not in iafs: iafs.append(p['if'])
    airports[apt]['approaches'].append({'name': nm, 'iafs': iafs, '_k': ORDER.find(pid[0]) if not '-' in pid[:4] else 20})
# Procedures published but not coded in the CIFP (Not_In_CIFP.xlsx): names only, plus fixes read from the charts.
# Fixes read from the FAA charts (d-TPP cycle 2613) for approaches the CIFP does not code.
SEED = {('KMHR', 'ILS 22L Y'): ['MOHOK', 'NANEY'], ('KSAC', 'VOR 2'): ['COUPS', 'SAC VOR'], ('KMCC', 'VOR/DME 34'): ['LIN VOR', 'KUZIE']}
nic = [n for n in z.namelist() if n.lower().endswith('not_in_cifp.xlsx')]
# Not every CIFP zip carries the list, so the last one seen is kept in tools/not_in_cifp.json and used when it's missing.
NIC_SAVE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'not_in_cifp.json')
if nic:
    ws_rows = [[str(c or '').strip() for c in (list(r) + [None, None])[:2]] for r in list(openpyxl.load_workbook(io.BytesIO(z.read(nic[0]))).active.iter_rows(values_only=True))[1:]]
    json.dump({'cycle': cycle.group(1) if cycle else '', 'rows': ws_rows}, open(NIC_SAVE, 'w'), separators=(',', ':'))
elif os.path.exists(NIC_SAVE):
    saved = json.load(open(NIC_SAVE)); ws_rows = saved['rows']
    print(f"note: no Not_In_CIFP.xlsx in this cycle; using the list saved from cycle {saved['cycle']}")
else:
    ws_rows = []; print('note: no Not_In_CIFP.xlsx and no saved list; uncoded approaches are left out')
for row in ws_rows:
    apt, pid = (list(row) + [None, None])[:2]
    apt = str(apt or '').strip(); pid = str(pid or '').strip()
    if apt not in airports: continue
    nm = name(pid)
    if not nm or any(a['name'] == nm for a in airports[apt]['approaches']): continue
    airports[apt]['approaches'].append({'name': nm, 'iafs': SEED.get((apt, nm), []), 'notCoded': True, '_k': ORDER.find(pid[0])})
# An ILS can always be flown localizer only: fold the matching LOC into the ILS entry (loc: true).
for a in airports.values():
    ils = {x['name'][4:]: x for x in a['approaches'] if x['name'].startswith('ILS ')}
    keep = []
    for x in a['approaches']:
        if x['name'].startswith('LOC ') and x['name'][4:] in ils:
            m = ils[x['name'][4:]]
            for f in x['iafs']:
                if f not in m['iafs']: m['iafs'].append(f)
            continue
        keep.append(x)
    for m in ils.values(): m['loc'] = True
    a['approaches'] = keep
used = set()
for a in airports.values():
    a['approaches'].sort(key=lambda x: (x['_k'] if x['_k'] >= 0 else 30, re.sub(r'\d+', lambda m: m.group().zfill(2), x['name'])))
    for x in a['approaches']: x.pop('_k'); used.update(x['iafs'])
def depname(pid):
    m = re.match(r'^([A-Z]+)(\d)$', pid)
    return f'{m.group(1)} {m.group(2)}' if m else pid
for (apt, pid), d in sids.items():
    if apt in airports: airports[apt]['deps'].append({'name': depname(pid), 'rwys': d['rwys'], 'trans': d['trans']})
for row in ws_rows:
    apt, pid = (list(row) + [None, None])[:2]
    apt = str(apt or '').strip(); pid = str(pid or '').strip()
    if apt in airports and re.match(r'^[A-Z]+\d$', pid) and not any(x['name'] == depname(pid) for x in airports[apt]['deps']):
        airports[apt]['deps'].append({'name': depname(pid), 'rwys': [], 'trans': [], 'notCoded': True})
def rkey(r): m = re.match(r'(\d+)(\w?)', r); return (int(m.group(1)), m.group(2)) if m else (99, r)
for k, a in airports.items():
    a['rwys'] = sorted(rwys.get(k, []), key=rkey)
    if not a['deps']: a.pop('deps')
airports = {k: v for k, v in sorted(airports.items()) if v['approaches'] or v['rwys']}
fixpos = {f: fixes[f] for f in sorted(used) if f in fixes}
js = ("// Instrument approaches for California airports, from the FAA CIFP (ARINC 424) cycle " + (cycle.group(1) if cycle else '?') + ".\n"
      "// Built by build_approaches.py. Approaches marked notCoded are published but not in the CIFP (names only).\n"
      "// iafs = IAF transitions plus the IF of the final segment, for pilot nav. FIXPOS = fix coordinates (for the GPS picker).\n"
      f"export const APPROACH_DB = {json.dumps({'cycle': 'FAA CIFP ' + (cycle.group(1) if cycle else ''), 'airports': airports}, separators=(',', ':'))};\n"
      f"export const FIXPOS = {json.dumps(fixpos, separators=(',', ':'))};\n"
      "// NAV: navaids (V = VOR/VORTAC/VOR-DME, N = NDB) and enroute intersections (F) around California: [type, lat, lon, name]\n"
      f"export const NAV = {json.dumps(nav, separators=(',', ':'))};\n")
open(out, 'w').write(js)
print(len(nav), 'nav', len(airports), 'airports', sum(1 for a in airports.values() if a.get('deps')), 'with deps', sum(len(a['approaches']) for a in airports.values()), 'approaches', len(fixpos), 'fixes', len(js) // 1024, 'KB')
