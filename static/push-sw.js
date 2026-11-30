self.addEventListener('push', (event) => {
  let payload = {};
  try {
    const data = event.data ? event.data.json() : {};
    payload = data && typeof data === 'object' ? data : {};
  } catch {
    payload = {};
  }

  const count = Number.isSafeInteger(payload.count) && payload.count > 0
    ? Math.min(payload.count, 999)
    : 0;
  const title = typeof payload.title === 'string' ? payload.title.slice(0, 80) : 'FeWoDashboard';
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 160) : 'Es gibt neue Aktivitäten.';
  event.waitUntil((async () => {
    if ('setAppBadge' in self.navigator && 'clearAppBadge' in self.navigator) {
      if (count > 0) await self.navigator.setAppBadge(count).catch(() => undefined);
      else await self.navigator.clearAppBadge().catch(() => undefined);
    }
    await self.registration.showNotification(title, {
      body,
      icon: new URL('android-chrome-192x192.png', self.registration.scope).href,
      badge: new URL('android-chrome-192x192.png', self.registration.scope).href,
      data: { count },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client && new URL(client.url).origin === self.location.origin
        && new URL(client.url).pathname.startsWith(new URL(self.registration.scope).pathname)) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(self.registration.scope);
  })());
});
