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
  const tenantId = Number.isSafeInteger(payload.tenantId) && payload.tenantId > 0
    ? payload.tenantId
    : null;
  const eventId = Number.isSafeInteger(payload.eventId) && payload.eventId > 0
    ? payload.eventId
    : null;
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
      badge: new URL('push-badge-tree-v2.png', self.registration.scope).href,
      tag: tenantId === null || eventId === null
        ? undefined
        : `fewodashboard-tenant-${tenantId}-event-${eventId}`,
      renotify: false,
      data: { count, tenantId, eventId },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const targetUrl = new URL(self.registration.scope);
    const tenantId = Number(event.notification.data?.tenantId);
    if (Number.isSafeInteger(tenantId) && tenantId > 0) {
      targetUrl.searchParams.set('tenant_id', String(tenantId));
    }
    for (const client of windows) {
      if ('focus' in client && new URL(client.url).origin === self.location.origin
        && new URL(client.url).pathname.startsWith(new URL(self.registration.scope).pathname)) {
        if ('navigate' in client) await client.navigate(targetUrl.href);
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(targetUrl.href);
  })());
});
