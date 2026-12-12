const version = 'wv-shell-1'
const files = ['/', '/app.js', '/style.css', '/manifest.webmanifest', '/icon.svg']
self.addEventListener('install', (e) => e.waitUntil(caches.open(version).then((cache) => cache.addAll(files))))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('wv-shell-') && k !== version).map((k) => caches.delete(k))),
      ),
  ),
)
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || !files.includes(u.pathname) || u.search) return
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)))
})
