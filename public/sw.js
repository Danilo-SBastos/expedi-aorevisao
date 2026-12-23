const CACHE_VERSION = '__SW_CACHE_VERSION__';
const CACHE_NAME = `auditor-carga-${CACHE_VERSION}`;

const FALLBACK_PRECACHE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon.svg',
];

const INJECTED_PRECACHE = /* __PRECACHE_URLS__ */ [];
const PRECACHE_URLS = Array.from(new Set([...FALLBACK_PRECACHE, ...INJECTED_PRECACHE]));

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })),
        ),
      );
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('auditor-carga-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  const isNavigation = request.mode === 'navigate';
  const isImmutableAsset =
    url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/');

  if (isImmutableAsset) {
    // Cache-First for fingerprinted Vite bundles (JS/CSS/pdf.worker.min.mjs) and icons
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // Stale-While-Revalidate for HTML shell, manifest, and root routes (instant offline launch)
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached =
        (await cache.match(request)) ||
        (isNavigation ? await cache.match('/index.html') : undefined);

      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => undefined);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const networkResponse = await networkPromise;
      if (networkResponse) return networkResponse;

      if (isNavigation) {
        const fallbackHtml = await cache.match('/index.html');
        if (fallbackHtml) return fallbackHtml;
      }

      return Response.error();
    }),
  );
});
