const CACHE_NAME = 'krg-returns-cache-v11';
const APP_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './catalog.json',
  './css/styles.css',
  './js/i18n.js',
  './js/idb.js',
  './js/csv.js',
  './js/scanner.js',
  './js/firebase.js',
  './js/store.js',
  './js/catalog.js',
  './js/media.js',
  './js/whatsapp.js',
  './js/app.js',
  './js/vendor/html5-qrcode.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first for same-origin app assets so updates apply immediately while staying offline-ready
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
  );
});
