// Scoped PWA service worker for FENG MUSIC Public.
// Only caches the local FENG MUSIC shell assets (radio.html, app.css, manifest.json, icon-512.png).
// Never intercepts audio streams, Range requests, WebDAV, third-party APIs, or sibling site pages.
const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'feng-music-public:' + encodeURIComponent(SCOPE) + ':';
const CACHE_NAME = CACHE_PREFIX + '055e70e16ac0114c60c9';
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
  if (key !== RADIO_URL && !STATIC_URLS.has(key)) return;

  // A newly deployed page and stylesheet must travel together, even before
  // the new worker activates. Cache errors should not hide a valid response.
  const networkFirst = key === RADIO_URL || key === new URL('app.css', SCOPE).href;
  const cache = caches.open(CACHE_NAME).catch(() => null);
  const result = (async () => {
    const store = await cache;
    if (!networkFirst) {
      const hit = await store?.match(key);
      if (hit) return { response: hit };
    }
    try {
      const response = await fetch(request);
      const update = store && response.ok && response.type === 'basic'
        ? store.put(key, response.clone()).catch(() => {})
        : null;
      return { response, update };
    } catch (err) {
      const hit = await store?.match(key);
      if (!hit) throw err;
      return { response: hit };
    }
  })();
  event.respondWith(result.then(({ response }) => response));
  event.waitUntil(result.then(({ update }) => update, () => {}));
});
