/* Shows notices when the app is closed. It keeps no pages or data on the device. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* An empty push still has to show something, or the browser shows its own message. */ }
  e.waitUntil(self.registration.showNotification(m.title || 'New notice', { body: m.body || 'Open the app to read it.', tag: m.id, ...(m.icon && { icon: m.icon }), data: { link: m.link } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const to = new URL(e.notification.data?.link || '/notices', self.location.origin);
  if (to.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (!open) return self.clients.openWindow(to.href);
    await open.focus();
    open.postMessage({ go: to.pathname + to.search });
  })());
});
