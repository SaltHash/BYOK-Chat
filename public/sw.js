/* App-shell service worker.
 *
 * Model calls always need the network, but the shell, fonts, and the cached
 * hashed bundles do not: caching them means a reload on a flaky connection
 * still opens the app instead of a browser error. Strategy:
 *   - navigations and unhashed files (/sw.js itself, the manifest, icons):
 *     network-first, falling back to the cache. Anything without a content
 *     hash in its name can change under the same URL, so it must never be
 *     served stale while a newer copy exists.
 *   - hashed bundles under /assets/: cache-first. Their names change with
 *     their content, and after a deploy the old names are gone from the
 *     server, so a tab still running the previous shell needs the cached
 *     copy (stale-while-revalidate would also work, but cache-first avoids
 *     swapping a chunk mid-session).
 *   - /api/* is never cached (responses are personal, and a cached search or
 *     model call would be wrong)
 * Bump CACHE when the shell itself changes. */
const CACHE = 'byok-shell-v3'
/* Every path here must exist in public/ or the whole install is rejected and
 * the app silently loses its offline shell. Individual misses are tolerated
 * below too, so a renamed icon can never break installation again. */
const SHELL = ['/index.html', '/favicon.png', '/favicon.svg', '/favicon-192x.png', '/favicon-512x.png', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Only a healthy HTML response may replace the cached shell; an error
          // or redirect page cached here would be served back offline forever.
          if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
            const copy = res.clone()
            void caches.open(CACHE).then((c) => c.put('/index.html', copy)).catch(() => {})
          }
          return res
        })
        .catch(() => caches.match('/index.html').then((hit) => hit ?? caches.match('/'))),
    )
    return
  }
  /* Hashed bundles only: their file names are content-hashed at build time,
   * so a cached copy can never be the wrong content. Everything else is
   * served fresh first (see below), so a redeploy is picked up at once
   * instead of leaving an old shell pointing at chunks that no longer
   * exist. */
  const hashed = url.pathname.startsWith('/assets/')
  if (hashed) {
    event.respondWith(
      caches.match(req).then((hit) => hit ?? fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone()
          void caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
        }
        return res
      })),
    )
    return
  }
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone()
            void caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => hit)
      return network ?? hit
    }),
  )
})
