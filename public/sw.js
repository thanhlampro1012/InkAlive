/**
 * Service Worker Offline-First cho InkAlive v6.1 (subpath-safe cho GitHub Pages `/InkAlive/`):
 * - Navigation: Network-First (luôn cập nhật HTML mới khi có mạng, fallback cache khi offline).
 * - Same-origin assets (JS/CSS/Worker/SVG/PNG/manifest): Cache-First + tự lưu cache ở lần tải đầu.
 */

const CACHE_NAME = 'inkalive-v6-1';
const PRECACHE_REL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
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
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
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
        .catch(() => caches.match(indexUrl).then((cached) => cached || caches.match(req)))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
