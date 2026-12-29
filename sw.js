// Scoped PWA service worker for FENG MUSIC Public.
// Only caches the local FENG MUSIC shell assets (radio.html, app.css, manifest.json, icon-512.png).
// Never intercepts audio streams, Range requests, WebDAV, third-party APIs, or sibling site pages.
const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'feng-music-public:' + encodeURIComponent(SCOPE) + ':';
const CACHE_NAME = CACHE_PREFIX + 'v3';
const LEGACY_CACHES = new Set(['feng-music-v1']);

const RADIO_URL = new URL('radio.html', SCOPE).href;
const STATIC_URLS = new Set(
  ['app.css', 'manifest.json', 'icon-512.png'].map((name) => new URL(name, SCOPE).href)
);
const PRECACHE_URLS = [RADIO_URL, ...STATIC_URLS];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' }))))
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
            .filter((key) => LEGACY_CACHES.has(key) || (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.headers.get('range') || request.destination === 'audio') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') url.search = '';

  const key = url.href;
  if (key === RADIO_URL) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(RADIO_URL, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async (err) => {
          const cached = await caches.open(CACHE_NAME).then((cache) => cache.match(RADIO_URL));
          if (cached) return cached;
          throw err;
        })
    );
    return;
  }

  if (!STATIC_URLS.has(key)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const hit = await cache.match(key);
      if (hit) return hit;
      const response = await fetch(request);
      if (response && response.ok && response.type === 'basic') {
        cache.put(key, response.clone()).catch(() => {});
      }
      return response;
    })
  );
});
