// sw.js: the "service worker". It saves a copy of the app's files on your device
// so the app opens even with no signal. Your notes themselves are stored separately (db.js).
//
// When you change any app file, bump the version number below so phones fetch the new files.
const VERSION = 'v1';
const FILES = [
  './', 'index.html', 'style.css', 'db.js', 'drive.js', 'roam.js', 'app.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Our own files: answer from the saved copy straight away, and quietly refresh it
// in the background when online. Anything else (Google) goes straight to the network.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async cache => {
      const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
      const saved = await cache.match(key, { ignoreSearch: true });
      const fresh = fetch(e.request)
        .then(res => { if (res.ok) cache.put(key, res.clone()); return res; })
        .catch(() => saved);
      return saved || fresh;
    })
  );
});
