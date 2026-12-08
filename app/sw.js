const CACHE_NAME = 'apiary-voice-pwa-v210-1';
const APP_SHELL = [
  '/app/',
  '/app/index.html',
  '/app/manifest.webmanifest',
  '/app/css/app.css',
  '/app/js/db.js',
  '/app/js/api.js',
  '/app/js/audio.js',
  '/app/js/app.js',
  '/app/icons/icon-180.png',
  '/app/icons/icon-192.png',
  '/app/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Never intercept API calls — offline caching/queueing of API data is handled in IndexedDB (db.js)
  if (url.hostname.startsWith('api.') || url.pathname.startsWith('/api/')) {
    return;
  }

  if (req.method !== 'GET') return;

  // Network-first for HTML navigation so fresh deploys load immediately when online, fallback to cache offline
  if (req.mode === 'navigate' || url.pathname === '/app/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match('/app/index.html').then((r) => r || caches.match('/app/')))
    );
    return;
  }

  // Stale-while-revalidate for static assets inside /app/
  if (url.pathname.startsWith('/app/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
