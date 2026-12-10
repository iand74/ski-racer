// Service worker: always check the server for a newer version, fall back to the cache offline.
// Every same-origin request is revalidated with the server (a cheap 304 when nothing changed),
// so each load runs the latest deployed files; the cached copy is only used when offline.
const CACHE = 'skx-cache-v1';

self.addEventListener('install', e => {
  self.skipWaiting();                       // a new worker takes over immediately
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './version.json'])).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;   // relay, IP lookup etc. go straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(req, { cache: 'no-cache' });            // revalidate with GitHub Pages every time
      if (fresh.ok && fresh.type === 'basic') cache.put(req, fresh.clone());
      return fresh;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
