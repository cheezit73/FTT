// Offline cache. Serves the saved copy right away, then refreshes it in the
// background, so a new version (or new FAA data) shows up on the next launch.
const CACHE = 'ftt-v22';
const SHELL = ['./', './index.html', './app.js', './manifest.webmanifest',
  './lib/appdata.js', './lib/approaches.js', './lib/closing.js', './lib/drive.js', './lib/g1000.js', './lib/g1000ops.js', './lib/g1000ifr.js', './lib/limits.js', './lib/acs.js', './lib/data.js',
  './lib/form-model.js', './lib/gps.js', './lib/nasr.js', './lib/places.js', './lib/handoff.js', './lib/narrative.js',
  './lib/page1.js', './lib/pdf-print.js', './lib/sun.js', './lib/xfa-fill.js',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  const ok = u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (!ok) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, {ignoreSearch: u.origin === location.origin});
    // Offline (airplane mode): answer from the cache only. Any network attempt makes iOS show
    // its "Turn off Airplane Mode" alert. Fonts never change, so they are never re-fetched.
    if (hit && (!navigator.onLine || u.origin !== location.origin)) return hit;
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
