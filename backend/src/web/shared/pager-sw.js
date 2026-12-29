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
    const from = data.circle ? ' · ' + (data.circle.tag || data.circle.name) : '';
    // A secret message (Patch 133): that there is one, its text once cracked, or that it is lost
    const vault = data.vault ? data.vault.state : '';
    const title = (announce ? say('Durchsage') : vault === 'cracked' ? say('Geknackt') : vault === 'lost' ? say('Kurzschluss im Tresor') : data.own ? say('Deine Nachricht ist raus') : 'CircleCast') + from;
    return Promise.all([
      self.registration.showNotification(title, {
        body: vault === 'lost' ? say('Die geheime Nachricht ist verloren.') : data.text === 'Neues Bild' || vault === 'open' ? say(data.text) : data.text || say('Neue Nachricht im Circle'),
        tag: 'circlecast-pager',    // only the newest, like on the pager
        renotify: !data.own,
        silent: !!data.own,
        icon: '/api/assets/icon-192.png',
        badge: '/api/assets/icon-192.png',
      }),
      self.clients.matchAll({ type: 'window' }).then((list) => list.filter((c) => isPage(c.url)).forEach((c) => c.postMessage('refresh'))),
    ]);
  }));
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
