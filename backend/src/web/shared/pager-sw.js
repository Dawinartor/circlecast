// Service worker of the pager's send page (Patch 92): only the notifications, nothing cached.
// Served from /api/assets/ with "Service-Worker-Allowed: /api/" and registered with scope /api/,
// so it covers /api/s and /api/compose. It has no fetch handler, so pages it covers load as before.
// The send page keeps its own address (with the send token behind "#") in the cache
// "circlecast-pager" under LINK: a tap on a notification opens exactly that page again.
'use strict';
const LINK_CACHE = 'circlecast-pager';
const LINK = '/api/assets/pager-link';   // only a key in the cache, never requested
const PAGES = ['/api/s', '/api/compose'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));

const isPage = (url) => PAGES.includes(new URL(url).pathname);

// { type: "message", id, text, own, circle? } or { type: "announce", id, text, until, circle? }
self.addEventListener('push', (ev) => {
  let data = {};
  try { data = ev.data ? ev.data.json() : {}; } catch {}
  const announce = data.type === 'announce';
  const from = data.circle ? ' · ' + (data.circle.tag || data.circle.name) : '';
  const title = (announce ? 'Durchsage' : data.own ? 'Deine Nachricht ist raus' : 'CircleCast') + from;
  ev.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body: data.text || 'Neue Nachricht im Circle',
      tag: 'circlecast-pager',    // only the newest, like on the pager
      renotify: !data.own,
      silent: !!data.own,
      icon: '/api/assets/icon-192.png',
      badge: '/api/assets/icon-192.png',
    }),
    self.clients.matchAll({ type: 'window' }).then((list) => list.filter((c) => isPage(c.url)).forEach((c) => c.postMessage('refresh'))),
  ]));
});

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  ev.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = list.find((c) => isPage(c.url));
    if (open) { open.postMessage('show-pager'); return open.focus(); }
    const stored = await caches.open(LINK_CACHE).then((c) => c.match(LINK)).then((r) => (r ? r.text() : null)).catch(() => null);
    return self.clients.openWindow(stored && isPage(stored) ? stored : '/api/s');
  })());
});
