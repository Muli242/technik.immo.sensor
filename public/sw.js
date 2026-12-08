// Die Kennung wird beim Veröffentlichen ersetzt. Dadurch ändert sich diese Datei mit jeder Version,
// der Browser erkennt den neuen Service Worker und räumt den alten Cache auf.
const BUILD = '__BUILD_ID__';
const CACHE = 'raumklima-' + BUILD;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Die Versionsprüfung muss immer beim Server nachfragen.
  if (url.pathname.endsWith('/version.json')) return;

  // Seitenaufrufe: zuerst das Netz (neue Version sofort), ohne Netz aus dem Cache.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./') || Response.error())),
    );
    return;
  }

  // Übrige Dateien (mit Hash im Namen): aus dem Cache, im Hintergrund aktualisieren.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || network;
    }),
  );
});
