// 1) Caches the app so it opens offline. (Voice models are stored by piper-tts-web in OPFS,
//    OCR data by tesseract.js in IndexedDB.)
// 2) Adds COOP/COEP headers to the app's own pages so speech synthesis can use multiple threads,
//    even on static hosts that can't set headers (GitHub Pages). Same idea as coi-serviceworker.
const CACHE = 'pagevoice-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())
));

function withIsolation(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const cdn = /(^|\.)cdn\.jsdelivr\.net$|(^|\.)cdnjs\.cloudflare\.com$|(^|\.)unpkg\.com$/.test(url.host);
  if (!sameOrigin && !cdn) return;
  // Network first so updates show up; fall back to cache when offline.
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return sameOrigin ? withIsolation(res) : res;
    }).catch(async () => {
      const cached = await caches.match(req);
      return sameOrigin ? withIsolation(cached) : cached;
    })
  );
});
