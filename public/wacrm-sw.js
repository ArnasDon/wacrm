/* global self, caches, clients, MessageChannel */
// The page registers this file with the build it belongs to (`?v=`). A new
// deployment is a new worker, and its cache replaces the previous one.
const params = new URLSearchParams(self.location.search);
const cacheName = `wacrm-static-${params.get('v') || 'v1'}`;
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const notificationTitles = {
  call: 'Llamada entrante de WhatsApp',
  message: 'Nuevo mensaje de WhatsApp',
  transfer: 'Conversación transferida',
};
/** A chat does not alert again this soon after its last message. */
const ALERT_AGAIN_MS = 30_000;

const offlineTexts = {
  es: ['Sin conexión', 'Comprueba tu conexión. La página se abrirá sola cuando vuelva.', 'Reintentar'],
  en: ["You're offline", 'Check your connection. The page will open by itself when it is back.', 'Try again'],
  ko: ['오프라인 상태', '연결을 확인하세요. 다시 연결되면 페이지가 자동으로 열립니다.', '다시 시도'],
};

/** Instead of the browser's error page. Holds nothing about anyone. */
function offlinePage() {
  const lang = Object.hasOwn(offlineTexts, params.get('lang')) ? params.get('lang') : 'es';
  const [title, hint, retry] = offlineTexts[lang];
  return new Response(`<!doctype html><html lang="${lang}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title}</title>
<style>:root{color-scheme:dark light}body{margin:0;min-height:100dvh;display:grid;place-content:center;gap:12px;padding:24px;text-align:center;font:16px/1.5 system-ui}h1{margin:0;font-size:20px}p{margin:0}a{justify-self:center;display:grid;place-content:center;min-height:44px;padding:0 20px;border:1px solid;border-radius:8px;color:inherit;text-decoration:none}</style>
<h1>${title}</h1><p>${hint}</p><a href="">${retry}</a>
<script>addEventListener('online',()=>location.reload())</script></html>`,
  { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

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
  // Pages always come from the network and are never stored: they are private.
  if (request.mode === 'navigate' && request.method === 'GET' && url.origin === self.location.origin &&
      !url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request).catch(offlinePage));
    return;
  }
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
  const tag = `${kind}:${target}`;
  const show = (options) => self.registration.showNotification(notificationTitles[kind], {
    body: 'Abre WACRM para ver los detalles.',
    icon: '/icon',
    tag,
    ...options,
  });
  event.waitUntil(kind === 'message' ? showMessage(tag, target, show) : show({ data: { target } }));
});

/**
 * A chat has one notice, and by default replacing it makes no sound. Sound
 * again for a later message, but not for each line of a burst.
 */
async function showMessage(tag, target, show) {
  const [shown] = await self.registration.getNotifications({ tag }).catch(() => []);
  const last = shown?.data?.alertedAt || 0;
  const renotify = Date.now() - last >= ALERT_AGAIN_MS;
  await show({ renotify, data: { target, alertedAt: renotify ? Date.now() : last } });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data?.target || '/inbox', self.location.origin);
    if (url.origin !== self.location.origin) return;
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find((client) => client.url === url.href) ||
      windows.find((client) => client.visibilityState === 'visible') || windows[0];
    if (!current) {
      await clients.openWindow(url.href);
      return;
    }
    // Any window of the app will do. It moves by itself, without a reload
    // that would hang up a call.
    await current.focus();
    if (!(await handedOver(current, url))) await current.navigate(url.href).catch(() => clients.openWindow(url.href));
  })());
});

/** False when the page cannot take it: signing in, or still loading. */
function handedOver(client, url) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve(false), 1000);
    port1.onmessage = () => { clearTimeout(timer); resolve(true); };
    client.postMessage({ type: 'wacrm:open', target: url.pathname + url.search }, [port2]);
  });
}
