const CACHE = 'kobokeep-v1'
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE)
  const html = await (await fetch('./', { cache: 'reload' })).text()
  const assets = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(m => m[1])
  await cache.addAll(['./', ...assets])
  await self.skipWaiting()
})()))
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    try {
      const res = await fetch(e.request)
      if (res.ok) cache.put(e.request, res.clone())
      return res
    } catch {
      return (await cache.match(e.request, { ignoreVary: true })) || (await cache.match('./'))
    }
  })())
})
