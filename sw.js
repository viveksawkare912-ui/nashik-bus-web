/* Nashik Bus web: keeps the app's own files on the phone so it opens instantly and offline.
   Bus data, maps and walking paths always come from the network (never cached here). */
const V = 'nb-ef0b261a12';
const FILES = ['./', 'index.html', 'app.js', 'logic.js', 'stops.js', 'network.js', 'smart.js', 'lib/leaflet.js', 'lib/leaflet.css', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  /* own files: answer from the phone at once, refresh in the background */
  e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  })));
});
