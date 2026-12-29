// Service worker of the CircleCast app: keeps the app shell for offline starts and shows the
// notifications. API answers are never cached.
'use strict';
const CACHE = 'circlecast-app-v42';
const SHELL = [
  '/api/app/start', '/api/app/app.js', '/api/app/app.webmanifest',
  '/api/assets/i18n.js?v=2', '/api/assets/lang.js?v=10', '/api/assets/circle-layout.js?v=12', '/api/assets/image-crop.js?v=2', '/api/assets/image-editor.js?v=3', '/api/assets/send-choice.js?v=8', '/api/assets/target-picker.js?v=5', '/api/assets/composer.js?v=4', '/api/assets/pager-display.js?v=4', '/api/assets/tips.js?v=19', '/api/assets/tip-sheet.js?v=20', '/api/assets/orbits.js?v=4', '/api/assets/rings.js?v=3', '/api/assets/rings-setup.js?v=2', '/api/assets/shell.js?v=8', '/api/assets/vault-view.js?v=2', '/api/assets/help.js?v=3', '/api/assets/circles.js?v=3', '/api/assets/JetBrainsMono-SemiBold.woff2', '/api/assets/CircleCastEmoji.woff2',
  '/api/assets/icon-192.png',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('circlecast-app-') && k !== CACHE)   // the pager's send page and the language have their own
      .map((k) => caches.delete(k))))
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

// The language the pages wrote down (web/shared/i18n.js); German until one was opened
const WORDS = {
  en: { 'Durchsage': 'Announcement', 'Deine Nachricht ist raus': 'Your message is out', 'Neue Nachricht im Circle': 'New message in the circle', 'Neues Bild': 'New picture', 'Geheime Nachricht': 'Secret message', 'Geknackt': 'Cracked', 'Kurzschluss im Tresor': 'Short circuit in the vault', 'Die geheime Nachricht ist verloren.': 'The secret message is lost.' },
  tr: { 'Durchsage': 'Duyuru', 'Deine Nachricht ist raus': 'Mesajın gönderildi', 'Neue Nachricht im Circle': 'Circle’da yeni mesaj', 'Neues Bild': 'Yeni resim', 'Geheime Nachricht': 'Gizli mesaj', 'Geknackt': 'Çözüldü', 'Kurzschluss im Tresor': 'Kasada kısa devre', 'Die geheime Nachricht ist verloren.': 'Gizli mesaj kayboldu.' },
};
const language = () => caches.open('circlecast-language').then((c) => c.match('/api/assets/language')).then((r) => (r ? r.text() : 'de')).catch(() => 'de');

// { type: "message", id, text, own, circle?, vault? } or { type: "announce", id, text, until, circle? }
self.addEventListener('push', (ev) => {
  let data = {};
  try { data = ev.data ? ev.data.json() : {}; } catch {}
  ev.waitUntil(language().then((lang) => {
    const say = (text) => (WORDS[lang] && WORDS[lang][text]) || text;
    const announce = data.type === 'announce';
    // A circle the app reads along in: its tag (or name) in the title
    const from = data.circle ? ' · ' + (data.circle.tag || data.circle.name) : '';
    // A secret message (Patch 133): that there is one, its text once cracked, or that it is lost
    const vault = data.vault ? data.vault.state : '';
    const title = (announce ? say('Durchsage') : vault === 'cracked' ? say('Geknackt') : vault === 'lost' ? say('Kurzschluss im Tresor') : data.own ? say('Deine Nachricht ist raus') : 'CircleCast') + from;
    return Promise.all([
      self.registration.showNotification(title, {
        body: vault === 'lost' ? say('Die geheime Nachricht ist verloren.') : data.text === 'Neues Bild' || vault === 'open' ? say(data.text) : data.text || say('Neue Nachricht im Circle'),
        tag: 'circlecast',          // only the newest, like on the pager
        renotify: !data.own,
        silent: !!data.own,
        icon: '/api/assets/icon-192.png',
        badge: '/api/assets/icon-192.png',
        data: { url: '/api/app/start' },
      }),
      self.clients.matchAll({ type: 'window' }).then((list) => list.forEach((c) => c.postMessage('refresh'))),
    ]);
  }));
});

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).pathname.startsWith('/api/app/'));
    return open ? open.focus() : self.clients.openWindow('/api/app/start');
  }));
});
