// Phone alerts. Loaded by the app's service worker.
self.addEventListener('push', (event) => {
  let n = {};
  try { n = event.data ? event.data.json() : {}; } catch { /* show a plain alert */ }
  event.waitUntil(self.registration.showNotification(n.title || 'Orion Aquatics', {
    body: n.body || 'You have a new notification.', icon: '/pwa-192x192.png', badge: '/pwa-192x192.png', tag: n.tag, data: { url: n.url || '/parent/notifications' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (open) => {
    const app = open[0];
    if (!app) return self.clients.openWindow(url.href);
    await app.focus();
    return app.navigate(url.href).catch(() => self.clients.openWindow(url.href));
  }));
});
