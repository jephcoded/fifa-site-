/* KickGrid Service Worker — offline cache + background push */
const CACHE = 'kickgrid-v4';
const STATIC = [
  '/',
  '/manifest.json',
  '/icon-192.svg',
  '/icon-512.svg',
  '/og-image.svg',
];

/* Install — cache static shell */
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(STATIC)).catch(() => {})
  );
  self.skipWaiting();
});

/* Activate — clear old caches */
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

/* Fetch strategy:
   - API calls → network only (always fresh data)
   - Navigation → network first, fall back to cached shell
   - Static assets → cache first, update in background
*/
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Skip non-GET and cross-origin (CDN scripts etc)
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.location.origin && !url.hostname.includes('flagcdn.com')) return;

  // API calls — always network, never cache
  if (url.pathname.startsWith('/api/')) return;

  // HTML navigation — network first, offline fallback
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Static assets — cache first, update in background
  e.respondWith(
    caches.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});

/* Background push from server */
self.addEventListener('push', e => {
  let data = { title: '⚽ KickGrid', body: 'New football update!', tag: 'kickgrid', url: 'https://www.kickgrid.live/#scores' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch {}
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.svg',
      badge: '/icon-192.svg',
      tag: data.tag,
      vibrate: [200, 100, 200],
      requireInteraction: false,
      data: { url: data.url },
    })
  );
});

/* Local notifications (while page is open) */
self.addEventListener('message', e => {
  if (e.data?.type === 'SHOW_NOTIFICATION') {
    const { title, body, tag, url } = e.data;
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.svg',
      badge: '/icon-192.svg',
      tag: tag || 'kickgrid',
      vibrate: [200, 100, 200],
      data: { url: url || 'https://www.kickgrid.live/#scores' },
    });
  }
});

/* Tap notification → open or focus KickGrid */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const url = e.notification.data?.url || 'https://www.kickgrid.live/#scores';
      const existing = list.find(c => c.url.includes('kickgrid.live'));
      if (existing) return existing.focus();
      return clients.openWindow(url);
    })
  );
});
