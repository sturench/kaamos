// Service worker: precache everything, then serve from cache (works with no network).
const CACHE = 'rnc-20261225-083252';
const FILES = ["./", "index.html", "style.css", "app.js", "content.enc.json", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// On activate: drop old builds and take control of open pages. If this was an upgrade, reload those pages onto the
// new build (older app.js versions can't reload themselves). Game state is in localStorage, so it survives.
// The reload must start after activation finishes: its fetch waits for an active worker.
self.addEventListener('activate', e => {
  const done = (async () => {
    const old = (await caches.keys()).filter(k => k.startsWith('rnc-') && k !== CACHE);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
    return old.length > 0;
  })();
  e.waitUntil(done);
  done.then(upgraded => upgraded && self.clients.matchAll({ type: 'window' }))
    .then(cs => (cs || []).forEach(c => c.navigate(c.url).catch(() => { })));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true }) ||
      (req.mode === 'navigate' ? await cache.match('index.html') : null);
    if (hit) return hit;
    try { return await fetch(req); }
    catch (err) { return (await cache.match('index.html')) || Response.error(); }
  })());
});
