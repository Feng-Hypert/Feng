// Scoped PWA service worker for FENG MUSIC Public.
// Only caches the local FENG MUSIC shell assets (radio.html, app.css, manifest.json, icon-512.png).
// Never intercepts audio streams, Range requests, WebDAV, third-party APIs, or sibling site pages.
const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'feng-music-public:' + encodeURIComponent(SCOPE) + ':';
const CACHE_NAME = CACHE_PREFIX + 'v6';
const LEGACY_CACHES = new Set(['feng-music-v1']);
const RADIO_NETWORK_TIMEOUT_MS = 1500;

const RADIO_URL = new URL('radio.html', SCOPE).href;
const STATIC_URLS = new Set(
  [
    'app.css',
    'manifest.json',
    'icon-512.png',
    'assets/logo-pixel-gothic.png',
    'assets/cf-wheel-soundwave.webp',
    'assets/cf-wheel-blackhole.webp',
    'assets/cf-wheel-stardust.webp',
    'assets/stat-butterflyField.webp',
    'assets/stat-butterflyHero.webp',
    'assets/stat-compassDial.webp',
    'assets/stat-compassNeedle.webp',
    'assets/stat-hourglass.webp',
    'assets/stat-medievalMoon.webp',
    'assets/stat-medievalSun.webp',
    'assets/tide-atlas.webp',
    'assets/tide-summer.webp'
  ].map((name) => new URL(name, SCOPE).href)
);
const PRECACHE_URLS = [RADIO_URL, ...STATIC_URLS];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(
          PRECACHE_URLS.map((url) =>
            url === RADIO_URL ? new Request(url, { cache: 'no-cache' }) : new Request(url)
          )
        )
      )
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
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(RADIO_URL);

        const networkPromise = fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(RADIO_URL, response.clone()).catch(() => {});
          }
          return response;
        });

        // If we have a cached copy, never hang on slow/weak networks: race network against 1.5s budget,
        // serve cache immediately on timeout/failure, and let the network update cache in the background.
        if (cached) {
          event.waitUntil(networkPromise.catch(() => {}));
          let timerId = null;
          try {
            const fresh = await Promise.race([
              networkPromise,
              new Promise((resolve) => {
                timerId = setTimeout(() => resolve(null), RADIO_NETWORK_TIMEOUT_MS);
              })
            ]);
            if (timerId) clearTimeout(timerId);
            if (fresh && fresh.ok) return fresh;
          } catch {
            if (timerId) clearTimeout(timerId);
          }
          return cached;
        }

        return networkPromise;
      })()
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
