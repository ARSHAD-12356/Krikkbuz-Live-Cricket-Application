// Keeps the app shell available offline. The last scorecard itself is kept in localStorage.
const CACHE = 'krikbuzz-shell-v1'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return
  const store = async (res) => {
    if (res.ok) (await caches.open(CACHE)).put(e.request.mode === 'navigate' ? '/' : e.request, res.clone())
    return res
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then(store)))
  } else {
    e.respondWith(fetch(e.request).then(store).catch(async () => (await caches.match(e.request.mode === 'navigate' ? '/' : e.request)) ?? Response.error()))
  }
})
