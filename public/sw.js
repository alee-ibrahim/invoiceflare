/*
 * invoiceflare service worker: enough to install the app and to show a page
 * when there is no connection. It never caches pages, server function calls,
 * PDFs, attachments or exports: those are one person's view of one business,
 * and every hostname and business shares this origin's cache. Only the build's
 * hashed files (/assets/*) and the offline page are kept.
 */
const CACHE = "invoiceflare-v2"
// Workers static assets serve offline.html at /pwa/offline (the .html URL
// redirects there). A cached redirected response cannot answer a navigation,
// so precache the final URL.
const OFFLINE = "/pwa/offline"
const PRECACHE = [OFFLINE, "/pwa/icon-192.png"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Pages: always the network (Access sign-in redirects pass straight
  // through); the offline page only when the network is unreachable.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE)))
    return
  }

  // Hashed build files never change: cache first. Only real 200s are kept, so
  // an Access redirect (signed out) is never stored.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok && response.type === "basic") {
              const copy = response.clone()
              event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)))
            }
            return response
          })
      )
    )
  }
  // Everything else (server functions, /b/<slug>/_pdf, attachments, exports):
  // not handled here, so the browser fetches it as usual and nothing is stored.
})
