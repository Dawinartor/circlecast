// Service worker of the CircleCast app: keeps the app shell for offline starts and shows the
// notifications. API answers are never cached.
'use strict';
const CACHE = 'circlecast-app-v28';
const SHELL = [
  '/api/app/start', '/api/app/app.js', '/api/app/app.webmanifest',
  '/api/assets/circle-layout.js?v=8', '/api/assets/image-crop.js?v=1', '/api/assets/image-editor.js?v=2', '/api/assets/send-choice.js?v=5', '/api/assets/target-picker.js?v=3', '/api/assets/composer.js?v=1', '/api/assets/pager-display.js?v=2', '/api/assets/tips.js?v=11', '/api/assets/tip-sheet.js?v=13', '/api/assets/orbits.js?v=2', '/api/assets/shell.js?v=4', '/api/assets/help.js?v=2', '/api/assets/circles.js?v=1', '/api/assets/JetBrainsMono-SemiBold.woff2', '/api/assets/CircleCastEmoji.woff2',
  '/api/assets/icon-192.png',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// App shell and assets: network first (updates arrive at once), the cache when offline
self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || url.origin !== location.origin) return;
  if (!url.pathname.startsWith('/api/app/') && !url.pathname.startsWith('/api/assets/')) return;
  ev.respondWith(fetch(ev.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(ev.request, copy)); }
    return res;
  }).catch(() => caches.match(ev.request)));
});

// { type: "message", id, text, own, circle? } or { type: "announce", id, text, until, circle? }
self.addEventListener('push', (ev) => {
  let data = {};
  try { data = ev.data ? ev.data.json() : {}; } catch {}
  const announce = data.type === 'announce';
  // A circle the app reads along in: its tag (or name) in the title
  const from = data.circle ? ' · ' + (data.circle.tag || data.circle.name) : '';
  const title = (announce ? 'Durchsage' : data.own ? 'Deine Nachricht ist raus' : 'CircleCast') + from;
  ev.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body: data.text || 'Neue Nachricht im Circle',
      tag: 'circlecast',          // only the newest, like on the pager
      renotify: !data.own,
      silent: !!data.own,
      icon: '/api/assets/icon-192.png',
      badge: '/api/assets/icon-192.png',
      data: { url: '/api/app/start' },
    }),
    self.clients.matchAll({ type: 'window' }).then((list) => list.forEach((c) => c.postMessage('refresh'))),
  ]));
});

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).pathname.startsWith('/api/app/'));
    return open ? open.focus() : self.clients.openWindow('/api/app/start');
  }));
});
