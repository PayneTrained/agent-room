// Shows alerts while the page is closed, and opens the right project when you tap one.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* shown with plain words */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Agent Room', { body: d.body || 'They need you.', tag: d.room || 'agent-room', icon: '/icon-180.png', data: { room: d.room || '' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const room = e.notification.data.room;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => { if (all[0]) { all[0].postMessage({ room }); return all[0].focus(); } return self.clients.openWindow('/#' + room); }));
});
