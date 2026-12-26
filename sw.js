// Raga service worker: network-first for the page, cache-first for hashed assets and for models, movements and data, whose
// addresses carry a fingerprint of their content (?v=, see src/stamp.ts).
const VERSION = 'raga-v4';
const SCOPE = self.registration.scope;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll([SCOPE, SCOPE + 'manifest.webmanifest', SCOPE + 'icons/icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

/** Keeps an answer; an older version of the same file goes. */
async function keep(req, res) {
  const c = await caches.open(VERSION);
  if (req.url.includes('?v=')) for (const old of await c.keys(req, { ignoreSearch: true })) if (old.url !== req.url) await c.delete(old);
  await c.put(req, res);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            e.waitUntil(caches.open(VERSION).then((c) => c.put(SCOPE, copy)));
          }
          return res;
        })
        .catch(() => caches.match(SCOPE)),
    );
    return;
  }
  const load = () =>
    fetch(req).then((res) => {
      if (res.ok) e.waitUntil(keep(req, res.clone()).catch(() => {})); // no room left: it works without
      return res;
    });
  if (url.searchParams.has('v') || /\/assets\/|\/icons\/|\.woff2$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || load()));
    return;
  }
  // anything else: try the network, fall back to the cached copy when offline
  e.respondWith(load().catch(() => caches.match(req)));
});
