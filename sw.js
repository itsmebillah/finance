/* Masum Personal Finance PWA service worker.
   App shell is cached for offline install; live data is NEVER cached. */
var CACHE = 'masum-finance-v1';
var SHELL = ['./', 'index.html', 'manifest.json', 'icon.svg'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (url.hostname === 'script.google.com') {
    // Live sheet data: always network, never cached.
    e.respondWith(fetch(e.request));
    return;
  }
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(e.request).then(function (hit) {
      return hit || fetch(e.request);
    }));
  }
});
