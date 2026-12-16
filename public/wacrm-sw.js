/* global self, caches, clients */
const cacheName = 'wacrm-static-v1';
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const notificationTitles = {
  call: 'Llamada entrante de WhatsApp',
  message: 'Nuevo mensaje de WhatsApp',
  transfer: 'Conversación transferida',
};

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('wacrm-static-') && name !== cacheName) await caches.delete(name);
    }
    await clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search ||
      !url.pathname.startsWith('/_next/static/') || !/\.(?:js|css|woff2)$/.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    const cacheControl = response.headers.get('cache-control') || '';
    if (response.ok && !response.redirected && cacheControl.includes('immutable') && !/private|no-store/.test(cacheControl)) {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});

self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (!payload || !Object.hasOwn(notificationTitles, payload.kind)) return;
  const { kind, conversationId, callId } = payload;
  const target = kind === 'call' && idPattern.test(callId) ? `/inbox?call=${callId}` :
    idPattern.test(conversationId) ? `/inbox/${conversationId}` : '/inbox';
  event.waitUntil(self.registration.showNotification(notificationTitles[kind], {
    body: 'Abre WACRM para ver los detalles.',
    icon: '/icon',
    tag: `${kind}:${target}`,
    data: { target },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data?.target || '/inbox', self.location.origin);
    if (url.origin !== self.location.origin) return;
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find((client) => client.url === url.href);
    if (current) {
      // Re-run a pending call lookup even if the same notification was tapped previously.
      await (url.searchParams.has('call') ? current.navigate(url.href) : Promise.resolve(current));
      await current.focus();
    } else {
      await clients.openWindow(url.href);
    }
  })());
});
