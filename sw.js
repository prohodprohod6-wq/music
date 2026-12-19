const CACHE_NAME = 'apple-music-pwa-v21';
const ASSETS = ['./', './index.html?v=21', './style.css?v=21', './app.js?v=21'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const isDocOrStyle =
    req.mode === 'navigate' ||
    req.url.includes('.html') ||
    req.url.includes('.css') ||
    req.url.includes('.js');

  if (isDocOrStyle) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  e.respondWith(caches.match(req).then((cached) => cached || fetch(req)));
});
