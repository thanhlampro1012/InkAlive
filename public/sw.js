/**
 * Chạy được khi mất mạng: trang HTML lấy bản mới trước, các tệp còn lại lấy từ bộ nhớ đệm trước.
 */

const CACHE_PREFIX = 'inkalive-';
const CACHE_NAME = 'inkalive-v9';
const PRECACHE_REL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './fonts/patrick-hand-latin.woff2',
  './fonts/patrick-hand-latin-ext.woff2',
  './fonts/patrick-hand-vietnamese.woff2',
  './fonts/playwrite-vn.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        const urls = PRECACHE_REL.map((rel) => new URL(rel, self.registration.scope).toString());
        return cache.addAll(urls);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    const indexUrl = new URL('./index.html', self.registration.scope).toString();
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(indexUrl, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.open(CACHE_NAME).then((cache) =>
            cache
              .match(indexUrl, { ignoreSearch: true })
              .then((cached) => cached || cache.match(req, { ignoreSearch: true }) || new Response('Offline', { status: 503 }))
          )
        )
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              const copy = res.clone();
              cache.put(req, copy).catch(() => {});
            }
            return res;
          })
          .catch(() => new Response('', { status: 503 }));
      })
    )
  );
});
