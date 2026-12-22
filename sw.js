// 全 App 唯一的版本号。升级用 npm run version:pwa（自动 +1，并同步 index.html），其他地方不要手写版本号。
const APP_VERSION = 765;
const CACHE_PREFIX = 'meow-pantry-pwa-';
const CACHE_NAME = CACHE_PREFIX + 'v' + APP_VERSION;
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  `./css/tokens.css?v=${APP_VERSION}`,
  `./css/styles.css?v=${APP_VERSION}`,
  `./css/profile.css?v=${APP_VERSION}`,
  `./css/controls.css?v=${APP_VERSION}`,
  `./css/pantry.css?v=${APP_VERSION}`,
  `./css/stock-form.css?v=${APP_VERSION}`,
  `./css/daily.css?v=${APP_VERSION}`,
  `./js/covers.js?v=${APP_VERSION}`,
  `./js/constants.js?v=${APP_VERSION}`,
  `./js/utils.js?v=${APP_VERSION}`,
  `./js/forecast.js?v=${APP_VERSION}`,
  `./js/domain.js?v=${APP_VERSION}`,
  `./js/storage.js?v=${APP_VERSION}`,
  `./js/authority-budget.js?v=${APP_VERSION}`,
  './js/authority-budget.js',
  './js/protocol2-authority.mjs',
  './js/backup-archive.mjs?rev=3',
  './js/protocol2-reader.mjs',
  './js/protocol2-writer.mjs',
  './js/business-root.mjs',
  './js/root-canonical.mjs',
  './js/sha256.mjs',
  './js/sha256-vendor.mjs',
  `./js/stats.js?v=${APP_VERSION}`,
  `./js/modal.js?v=${APP_VERSION}`,
  `./js/ui.js?v=${APP_VERSION}`,
  `./js/ui-pantry.js?v=${APP_VERSION}`,
  `./js/ui-daily.js?v=${APP_VERSION}`,
  `./js/ui-settings.js?v=${APP_VERSION}`,
  `./js/cat-profile.js?v=${APP_VERSION}`,
  `./js/medical-record.js?v=${APP_VERSION}`,
  `./js/ui-profile.js?v=${APP_VERSION}`,
  `./js/app.js?v=${APP_VERSION}`
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Cache local core assets atomically.
      return cache.addAll(
        CORE_ASSETS.map((url) => new Request(new URL(url, self.location.href), { cache: 'reload' }))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let reqUrl;
  try {
    reqUrl = new URL(event.request.url);
  } catch (e) {
    return;
  }

  const isSameOrigin = reqUrl.origin === self.location.origin;
  const isAppCodeOrDoc =
    event.request.mode === 'navigate' ||
    (isSameOrigin && /\.(html|m?js|css|json)$/i.test(reqUrl.pathname)) ||
    (isSameOrigin && reqUrl.pathname.endsWith('/'));

  // Code with this release's own ?v= never changes, so the copy cached at install is served without a network round trip.
  // Any other version (a newer page before its worker takes over) still goes to the network below.
  if (isSameOrigin && /\.(js|css)$/i.test(reqUrl.pathname) && reqUrl.searchParams.get('v') === String(APP_VERSION)) {
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((cache) => cache.match(event.request))
        .catch(() => undefined)
        .then((cached) => cached || fetch(event.request, { cache: 'no-cache' }))
        .catch(() => new Response('', { status: 504, statusText: 'Offline' }))
    );
    return;
  }

  // Network-First for all other local HTML/JS/CSS/JSON so GitHub Pages updates take effect immediately without version skew;
  // falls back to offline cache seamlessly when disconnected!
  if (isAppCodeOrDoc) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            return caches.open(CACHE_NAME)
              .then((cache) => cache.put(event.request, copy))
              .catch(() => { /* Keep the network response if caching fails. */ })
              .then(() => res);
          }
          return res;
        })
        .catch(() =>
          caches.match(event.request).then((exact) => {
            if (exact) return exact;
            if (event.request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return new Response('', { status: 504, statusText: 'Offline' });
          })
        )
    );
    return;
  }

  // Cache-First with an offline guard for static images/icons.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            return caches.open(CACHE_NAME)
              .then((cache) => cache.put(event.request, copy))
              .catch(() => { /* Keep the network response if caching fails. */ })
              .then(() => res);
          }
          return res;
        })
        .catch(() => new Response('', { status: 504, statusText: 'Offline Fallback' }));
    })
  );
});
