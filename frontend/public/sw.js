// Manara PWA Service Worker (Field Surveyor Offline Support)
const CACHE_NAME = 'manara-shell-v4';
const STATIC_ASSETS = [
  '/',
  '/review',
  '/manifest.webmanifest',
  '/icon.svg',
  '/data',
  '/tags',
  '/tasks',
  '/community',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((k) => {
          if (k !== CACHE_NAME) return caches.delete(k);
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Live mosque delta: always the network, never cached (a stale delta would
  // resurrect deleted mosques or hide new ones; LocalAdds covers offline uploaders).
  if (event.request.method !== 'GET' || url.pathname === '/api/v1/places/live' ||
      url.pathname === '/api/v1/me' || url.pathname.startsWith('/api/v1/ai/') ||
      url.pathname.startsWith('/data/suggested_mosques_sa.')) {
    event.respondWith(fetch(event.request));
    return;
  }
  // Load fresh HTML so it references the current deployment's bundles.
  if (
    event.request.mode === 'navigate' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.endsWith('/summary.json') ||
    url.pathname.endsWith('/manifest.json') ||
    url.hostname.includes('openstreetmap.org')
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const toCache = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, toCache));
          }
          return response;
        })
        .catch(async () => await caches.match(event.request) || Response.error())
    );
    return;
  }

  // Cache-first with network fallback for static shell, fonts and assets
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const toCache = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, toCache);
        });
        return response;
      });
    }).catch(() => {
      // Offline fallback
      if (event.request.headers.get('accept')?.includes('text/html')) {
        return caches.match('/');
      }
    })
  );
});
