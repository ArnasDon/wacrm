self.addEventListener('push', event => {
  let data = {}
  try { data = event.data.json() } catch {}
  const path = data.path === '/notifications' ? '/notifications' : typeof data.path === 'string' && /^\/inbox(?:\?c=[a-f0-9-]+)?$/.test(data.path) ? data.path : '/inbox'
  event.waitUntil(self.registration.showNotification(data.title || 'WACRM handoff', {
    body: data.body || 'A conversation needs your attention', icon: '/handoff-icon.png',
    data: { path }
  }))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = event.notification.data?.path || '/inbox'
  event.waitUntil(clients.openWindow(path))
})

