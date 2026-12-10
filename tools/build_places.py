#!/usr/bin/env python3
"""Build lib/places.js: the VFR reference points FTT uses for locations (lakes, towns, buttes).

Usage: python3 -I tools/build_places.py <work dir> <out places.js>
Downloads (run on GitHub, where the network is open):
  USGS NHD large-scale waterbodies  named lakes and reservoirs in California of 1 km² or more, with their outlines,
                                    so "Over Folsom Lake" is exact (the sectional shows the same named water)
  US Census place gazetteer         towns and cities with land area (incorporated places and CDPs), for "Over Lincoln"
                                    and for the patrol-call city list
  USGS GNIS                         named ranges/summits that work as landmarks (Sutter Buttes)
"""
import sys, os, json, math, zipfile, io, csv, urllib.request, urllib.parse, time

work, out = sys.argv[1], sys.argv[2]
os.makedirs(work, exist_ok=True)
CA = (-124.6, 32.4, -114.0, 42.1)   # lon/lat box

def get(url, tries=4):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'FTT data build'}), timeout=180) as r:
                return r.read()
        except Exception as e:
            print('retry', k, url[:120], e); time.sleep(5 * (k + 1))
    raise SystemExit(f'download failed: {url}')

# ---------- lakes and reservoirs (NHD waterbody, large scale) ----------
# Layer 12 has the big reservoirs (Lake Oroville is missing from the small-scale layer) in pieces; pieces with the same
# name that touch or sit close together are joined into one lake, and lakes with the same name far apart stay separate.
NHD = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query'
KEEP_FTYPE = {390, 436}   # lake/pond, reservoir (not swamp/marsh, playa, ice)
feats_all = {}
tiles = [(x, y) for x in range(int(CA[0]), int(CA[2]) + 1) for y in range(int(CA[1]), int(CA[3]) + 1)]
for (x, y) in tiles:
    off = 0
    while True:
        q = {'where': "GNIS_NAME IS NOT NULL AND AREASQKM >= 0.3 AND FTYPE IN (390, 436)", 'geometry': f'{x},{y},{x + 1},{y + 1}', 'geometryType': 'esriGeometryEnvelope',
             'inSR': '4326', 'spatialRel': 'esriSpatialRelIntersects', 'outFields': 'OBJECTID,GNIS_NAME,AREASQKM,FTYPE', 'returnGeometry': 'true',
             'outSR': '4326', 'maxAllowableOffset': '0.002', 'geometryPrecision': '4', 'resultOffset': str(off), 'resultRecordCount': '1000', 'f': 'json'}
        d = json.loads(get(NHD + '?' + urllib.parse.urlencode(q)))
        if 'error' in d: print('NHD error', d['error']); break
        feats = d.get('features', [])
        for ft in feats:
            a = ft['attributes']; name = a.get('GNIS_NAME'); rings = (ft.get('geometry') or {}).get('rings') or []
            if not name or not rings or int(a.get('FTYPE') or 0) not in KEEP_FTYPE: continue
            rr = [[[round(p[1], 4), round(p[0], 4)] for p in r] for r in rings if len(r) >= 4]   # [lat, lon]
            if not rr: continue
            lats = [p[0] for r in rr for p in r]; lons = [p[1] for r in rr for p in r]
            feats_all[a.get('OBJECTID') or (name, lats[0], lons[0])] = {'n': name, 'a': a.get('AREASQKM') or 0, 'rings': rr,
                                                                       'bb': (min(lats), min(lons), max(lats), max(lons))}
        if not d.get('exceededTransferLimit') and len(feats) < 1000: break
        off += 1000
print(len(feats_all), 'named lake/reservoir pieces')

def near(b1, b2, m=0.03):
    return not (b1[2] + m < b2[0] or b2[2] + m < b1[0] or b1[3] + m < b2[1] or b2[3] + m < b1[1])
groups = []
for f in sorted(feats_all.values(), key=lambda f: -f['a']):
    hit = [g for g in groups if g['n'] == f['n'] and near(g['bb'], f['bb'])]
    if hit:
        g = hit[0]
        for h in hit[1:]: g['a'] += h['a']; g['parts'] += h['parts']; g['bb'] = (min(g['bb'][0], h['bb'][0]), min(g['bb'][1], h['bb'][1]), max(g['bb'][2], h['bb'][2]), max(g['bb'][3], h['bb'][3])); groups.remove(h)
        g['a'] += f['a']; g['parts'].append(f)
        g['bb'] = (min(g['bb'][0], f['bb'][0]), min(g['bb'][1], f['bb'][1]), max(g['bb'][2], f['bb'][2]), max(g['bb'][3], f['bb'][3]))
    else: groups.append({'n': f['n'], 'a': f['a'], 'parts': [f], 'bb': f['bb']})

LAKES = []
for g in groups:
    if g['a'] < 1: continue
    rings = sorted((r for f in g['parts'] for r in f['rings']), key=len, reverse=True)[:8]
    rings = [r[::max(1, len(r) // 60)] + [r[0]] for r in rings if len(r) >= 6]   # at most ~60 points a ring keeps the file small
    if not rings: continue
    pts = [p for r in rings for p in r]
    lat = sum(p[0] for p in pts) / len(pts); lon = sum(p[1] for p in pts) / len(pts)
    if not (CA[1] <= lat <= CA[3] and CA[0] <= lon <= -114.6): continue
    LAKES.append({'n': g['n'], 'lat': round(lat, 4), 'lon': round(lon, 4), 'km2': round(g['a'], 1), 'rings': rings})
LAKES.sort(key=lambda x: -x['km2'])
print(len(LAKES), 'named lakes/reservoirs >= 1 km2')

# ---------- towns (Census place gazetteer: incorporated places and CDPs, with land area) ----------
towns = []
for yr in (2025, 2024, 2023, 2022, 2021, 2020):
    url = f'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/{yr}_Gazetteer/{yr}_Gaz_place_national.zip'
    try: raw = get(url, tries=1)
    except SystemExit: continue
    z = zipfile.ZipFile(io.BytesIO(raw)); txt = z.read(z.namelist()[0]).decode('latin-1')
    first = txt.split('\n', 1)[0]; rd = csv.reader(io.StringIO(txt), delimiter='|' if first.count('|') > first.count('\t') else '\t'); hdr = [h.strip().lstrip('\ufeff').replace('ï»¿', '') for h in next(rd)]; ix = {h: i for i, h in enumerate(hdr)}
    print('gazetteer columns:', hdr)
    for r in rd:
        if r[ix['USPS']].strip() != 'CA': continue
        nm = r[ix['NAME']].strip()
        for suf in (' city', ' town', ' CDP'):
            if nm.endswith(suf): nm = nm[: -len(suf)]
        sqmi = float(r[ix['ALAND_SQMI']]); lat = float(r[ix['INTPTLAT']]); lon = float(r[ix['INTPTLONG']].strip())
        if sqmi < 0.8: continue
        r_nm = math.sqrt(sqmi * 2.59 / math.pi) / 1.852   # radius of a circle with the town's land area
        towns.append({'n': nm, 'lat': round(lat, 4), 'lon': round(lon, 4), 'r': round(max(0.5, min(r_nm, 6)), 1), 'sqmi': round(sqmi, 1)})
    print(yr, 'gazetteer:', len(towns), 'CA places >= 0.8 sq mi'); break

# ---------- landmark ranges and summits (GNIS) ----------
peaks = []
keys = get('https://prd-tnm.s3.amazonaws.com/?prefix=StagedProducts/GeographicNames/DomesticNames/').decode()
import re
key = re.search(r'<Key>([^<]*DomesticNames_CA_Text\.zip)</Key>', keys).group(1)
z = zipfile.ZipFile(io.BytesIO(get('https://prd-tnm.s3.amazonaws.com/' + key)))
name = [n for n in z.namelist() if n.endswith('.txt')][0]
txt = z.read(name).decode('utf-8-sig', errors='replace')
rd = csv.reader(io.StringIO(txt), delimiter='|'); hdr = next(rd); ix = {h: i for i, h in enumerate(hdr)}
# name: (radius NM, rough lat, lon) — the rough position picks the right one where GNIS has several with the name
WANT = {'Sutter Buttes': (4.5, 39.2, -121.8), 'Mount Diablo': (2, 37.88, -121.91), 'Mount Saint Helena': (2, 38.67, -122.63), 'Mount Shasta': (4, 41.41, -122.19),
        'Lassen Peak': (2.5, 40.49, -121.5), 'Mount Konocti': (1.5, 38.97, -122.77), 'Snow Mountain': (2, 39.38, -122.75)}
for r in rd:
    nm, cls = r[ix['feature_name']], r[ix['feature_class']]
    if nm in WANT and cls in ('Range', 'Summit') and not any(p['n'] == nm for p in peaks):
        rad_nm, wlat, wlon = WANT[nm]; la, lo = float(r[ix['prim_lat_dec']] or 0), float(r[ix['prim_long_dec']] or 0)
        if abs(la - wlat) < 0.15 and abs(lo - wlon) < 0.15: peaks.append({'n': nm, 'lat': round(la, 4), 'lon': round(lo, 4), 'r': rad_nm})
print(len(peaks), 'landmark ranges/summits', [p['n'] for p in peaks])

js = ('// Generated by tools/build_places.py from USGS NHD (lakes), US Census gazetteer (towns) and USGS GNIS (ranges). Do not edit.\n'
      '// LAKES: named lakes/reservoirs of 1 km² or more with simplified outlines [[lat, lon], ...]\n'
      f"export const LAKES = {json.dumps(LAKES, separators=(',', ':'))};\n"
      '// TOWNS: incorporated places and CDPs with an equal-area radius in NM\n'
      f"export const TOWNS = {json.dumps(towns, separators=(',', ':'))};\n"
      f"export const PEAKS = {json.dumps(peaks, separators=(',', ':'))};\n")
open(out, 'w').write(js)
print(len(LAKES), 'lakes', len(towns), 'towns', len(peaks), 'peaks', len(js) // 1024, 'KB')
