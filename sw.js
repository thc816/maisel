// Offline support for the home-screen app.
// The game's own files: fetched fresh when online, served from the cache when offline.
// Libraries and fonts from CDNs (versioned URLs): served from the cache once fetched.
// Firebase's live database traffic is never touched.
const CACHE = 'sixfold-20261222215104';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'js/app.js', 'js/rules.js', 'js/tiles.js', 'js/board3d.js', 'js/store.js', 'js/sound.js', 'js/firebase-config.js', 'icons/icon-192.png'];
const CDN = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com', 'www.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => { // always check for a newer version
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else if (CDN.includes(url.hostname) && !url.pathname.includes('/v1/')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  }
});
