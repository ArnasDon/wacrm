self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {}
  event.waitUntil(
    self.registration.showNotification(data.title || 'New message', {
      body: data.body,
      tag: data.tag,
      renotify: !!data.tag,
      icon: '/icon',
      data: { url: data.url || '/inbox' },
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/inbox'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => 'navigate' in c)
      return open ? open.navigate(url).then((c) => c && c.focus()) : self.clients.openWindow(url)
    }),
  )
})
