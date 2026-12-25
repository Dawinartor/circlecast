// CircleCast app (PWA): a virtual pager. Shows only the newest message of the circle, sends like
// the pager's send page (same daily limit and queue) and gets a notification for new messages.
// No history, no replies, no read receipts: it behaves like the pager, not like a messenger.
// The access (device ID + token from POST /api/claim) stays on this phone (localStorage of the
// installed app); on the iPhone that is why joining only happens in the app on the home screen.
'use strict';
const STORE = 'circlecast-app';          // { deviceId, token, circle }
const STANDBY = 'circlecast-app-standby';
const TZ = 'Europe/Berlin';
const $ = (id) => document.getElementById(id);

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };

let me = read(STORE, null);
let status = null;      // POST /api/status
let latest = null;      // GET /api/device/latest
let etag = null;
let view = null;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/api/app/sw.js', { scope: '/api/app/' }).catch(() => {});

// ---------- Views ----------
function show(name) {
  view = name;
  for (const s of document.querySelectorAll('section[data-view]')) s.classList.toggle('hidden', s.dataset.view !== name);
  $('toSettings').classList.toggle('hidden', name !== 'home');
  $('back').classList.toggle('hidden', !['send', 'settings'].includes(name));
  $('who').textContent = me && me.circle ? me.circle : '';
  if (name === 'home') drawPager();
  if (name === 'send') { renderSend(); if (!asImage()) $('text').focus(); }
  if (name === 'settings') renderSettings();
}
$('back').addEventListener('click', () => show('home'));
$('toSettings').addEventListener('click', () => show('settings'));
$('toSend').addEventListener('click', () => show('send'));

let toastTimer = null;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 3500);
}
function message(id, text, ok) {
  $(id).textContent = text;
  $(id).className = 'msg ' + (ok ? 'ok' : 'bad');
}

// ---------- API ----------
async function call(path, { method = 'POST', body, headers = {} } = {}) {
  const res = await fetch('/api/' + path, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + me.deviceId + ':' + me.token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { gone(); throw new Error('gone'); }
  const data = res.status === 304 ? null : await res.json().catch(() => ({}));
  return { res, data };
}

function gone() {
  me = null;
  status = latest = etag = null;
  try { localStorage.removeItem(STORE); } catch {}
  show('gone');
}

async function refresh({ details = false } = {}) {
  if (!me) return;
  try {
    const [s, l] = await Promise.all([
      call('status', { body: details || !status ? { details: true } : {} }),
      call('device/latest', { method: 'GET', headers: etag ? { 'If-None-Match': etag } : {} }),
    ]);
    // Without details the answer has a short device ({ deviceId, connected }): keep what the
    // last answer with details brought (joinedAt, listens, …), else the device info says
    // "unbekannt" after the first refresh (fixed in Patch 80)
    if (s.res.ok) {
      const before = status || {};
      status = { ...before, ...s.data, settings: s.data.settings || before.settings, device: { ...(before.device || {}), ...(s.data.device || {}) } };
    }
    if (l.res.status === 200) { latest = l.data; etag = l.res.headers.get('ETag'); }
  } catch (err) {
    if (err.message === 'gone') return;
  }
  if (view === 'home') drawPager();
  if (view === 'send') renderSend();
  if (view === 'settings') renderInfo();
}

// ---------- The round display ----------
const berlin = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { hour: get('hour'), minute: get('minute') };
};
function isQuiet() {
  const st = status && status.settings;
  if (!st || st.quietFrom === st.quietUntil) return false;
  const { hour } = berlin();
  return st.quietFrom > st.quietUntil ? hour >= st.quietFrom || hour < st.quietUntil : hour >= st.quietFrom && hour < st.quietUntil;
}

// The CircleCast logo (ring of dots, the sender in amber), like on the pager
function drawLogo(ctx, cx, cy, size, color = '#1D9E75') {
  const k = size / 240;
  const at = (x, y) => [cx + (x - 120) * k, cy + (y - 120) * k];
  ctx.strokeStyle = color;
  ctx.lineWidth = 7 * k;
  ctx.beginPath();
  ctx.arc(cx, cy, 96 * k, 0, Math.PI * 2);
  ctx.stroke();
  const dots = [[72, 36.86, 22, '#EF9F27'], [168, 36.86, 16], [216, 120, 16], [168, 203.14, 16], [72, 203.14, 16], [24, 120, 16]];
  for (const [x, y, r, c] of dots) {
    ctx.fillStyle = c || color;
    ctx.beginPath();
    ctx.arc(...at(x, y), r * k, 0, Math.PI * 2);
    ctx.fill();
  }
}

function blank(canvas) {
  const ctx = canvas.getContext('2d');
  const s = canvas.width / 240;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.clearRect(0, 0, 240, 240);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(120, 120, 120, 0, Math.PI * 2);
  ctx.fill();
  return ctx;
}

// Standby like on the pager (Patch 74): the logo as the ring along the edge, clock, date and the
// circle's countdown laid out by the same table as the firmware (CircleLayout.standbyLayout)
function drawStandby(canvas) {
  const ctx = blank(canvas);
  const parts = read(STANDBY, ['logo', 'clock']);
  const now = new Date();
  const cd = status && status.countdown;
  const value = cd ? CircleLayout.countdownText(CircleLayout.daysUntil(cd.date, now)) : null;
  const shown = parts.filter((p) => p !== 'countdown' || value);
  if (parts.includes('logo')) drawLogo(ctx, 120, 120, 240);
  const row = CircleLayout.standbyLayout(shown);
  if (!row) return;
  const line = (text, y, size, color) => {
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + size + 'px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(text, 120, y);
  };
  const muted = '#9a978e';
  if (row.clock) line(now.toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }), row.clock, row.clockFont === 48 ? 40 : 28, '#fff');
  // Day, month and year as "11.12.2026", built from the parts: browsers differ in the trailing dot
  if (row.date) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('de-DE', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' })
      .formatToParts(now).map((x) => [x.type, x.value]));
    line(p.day + '.' + p.month + '.' + p.year, row.date, 18, row.clock || row.value ? muted : '#fff');
  }
  if (row.value) {
    line(value, row.value, 18, '#fff');
    line(cd.label, row.label, 13, muted);
  }
}

// What the pager would show now: announcement, the newest message, or the logo
// A picture (Patch 93): fetched once, kept until another one is the newest. Never stored on the phone.
let picture = null;   // { ref, img, failed }
async function loadPicture(ref) {
  const mine = { ref, img: null, failed: false };
  picture = mine;
  try {
    const res = await fetch('/api/device/image?id=' + encodeURIComponent(ref), { cache: 'no-store', headers: { Authorization: 'Bearer ' + me.deviceId + ':' + me.token } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const url = URL.createObjectURL(await res.blob());
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      mine.img = img;
    } finally { URL.revokeObjectURL(url); }
  } catch { mine.failed = true; }
  if (picture === mine && view === 'home') drawPager();
}
// Fills the round display; from another circle with the thin ring in its colour, no dot for own ones
function drawPicture(canvas, msg) {
  const ctx = blank(canvas);
  if (!picture || picture.ref !== msg.image) { loadPicture(msg.image); return 'Bild wird geladen …'; }
  if (!picture.img) return picture.failed ? 'Das Bild lässt sich gerade nicht laden. Tippen zum Wiederholen.' : 'Bild wird geladen …';
  ctx.save();
  ctx.beginPath(); ctx.arc(120, 120, 120, 0, Math.PI * 2); ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture.img, 0, 0, 240, 240);
  if (msg.circle && msg.circle.color) {
    ctx.strokeStyle = msg.circle.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(120, 120, 118, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
  return '';
}
$('pager').addEventListener('click', () => { if (picture && picture.failed) { picture = null; drawPager(); } });

function drawPager() {
  const canvas = $('pager');
  const announce = latest && latest.announce && Date.parse(latest.announce.until) > Date.now() ? latest.announce : null;
  const msg = latest && latest.message;
  let hint = '';
  if (announce) {
    CircleLayout.render(canvas, { text: announce.text, kind: 'announce', circle: announce.circle || null });
  } else if (isQuiet()) {
    drawStandby(canvas);
    hint = 'Nachtruhe – neue Nachrichten kommen danach';
  } else if (msg && msg.image) {
    hint = drawPicture(canvas, msg);
  } else if (msg) {
    // From a circle this app reads along in: tag and colour of that circle, like on the pager.
    // No acknowledging since Patch 74: it stays until the next one, like on the pager.
    CircleLayout.render(canvas, { text: msg.text, kind: msg.own ? 'own' : 'message', circle: msg.circle || null, channel: msg.channel || null });
  } else {
    drawLogo(blank(canvas), 120, 120, 200);
  }
  $('pagerHint').textContent = hint;
  if (status) {
    $('today').textContent = 'Heute ' + status.sentToday + ' von ' + status.rules.maxPerDay + ' gesendet';
    renderWaiting();
  }
}

// Every waiting message of this device with its place in the queue (Patch 85, like the send
// page: the place shows on a tap, none when the circle draws by chance)
let placeShown = false;
function renderWaiting() {
  const w = $('waiting');
  w.replaceChildren();
  const list = (status && (status.waitingList || (status.waiting ? [status.waiting] : []))) || [];
  for (const m of list) {
    const card = document.createElement('div');
    card.className = 'card mine';
    const head = document.createElement('div');
    head.className = 'head';
    const title = document.createElement('b');
    title.textContent = m.image ? 'Dein Bild wartet' : 'Deine Nachricht wartet';
    head.append(title);
    if (m.position) {
      const place = document.createElement('button');
      place.className = 'place';
      place.textContent = placeShown ? 'Auf Platz ' + m.position : 'Platz anzeigen';
      place.setAttribute('aria-pressed', String(placeShown));
      place.addEventListener('click', () => { placeShown = !placeShown; renderWaiting(); });
      head.append(place);
    }
    const quote = document.createElement('span');
    quote.className = 'quote';
    quote.textContent = '„' + m.text + '“';
    card.append(head);
    if (!m.image) card.append(quote);
    w.append(card);
  }
}

// ---------- Joining ----------
function start() {
  if (me) { show('home'); refresh({ details: true }); return; }
  show(isIOS && !standalone ? 'install' : 'join');
}

const pinDigits = () => $('pin').value.replace(/\D/g, '');
$('pin').addEventListener('input', () => { $('join').disabled = pinDigits().length !== 6; });
$('join').addEventListener('click', async () => {
  $('join').disabled = true;
  $('joinMsg').classList.add('hidden');
  try {
    const res = await fetch('/api/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: pinDigits(), type: 'app' }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { message('joinMsg', data.error || 'Beitreten fehlgeschlagen.', false); return; }
    me = { deviceId: data.deviceId, token: data.token, circle: data.circle && data.circle.name };
    write(STORE, me);
    $('pin').value = '';
    if (canPush && Notification.permission !== 'granted') show('notify');
    else { await subscribe(); start(); }
  } catch {
    message('joinMsg', 'Keine Verbindung. Bitte gleich nochmal versuchen.', false);
  } finally {
    $('join').disabled = pinDigits().length !== 6;
  }
});
$('rejoin').addEventListener('click', () => show('join'));

// ---------- Notifications ----------
function urlKey(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
// Registers this phone for notifications. Returns true if it worked.
async function subscribe() {
  if (!canPush || Notification.permission !== 'granted') return false;
  try {
    const { data } = await call('device/push', { method: 'GET' });
    if (!data || !data.publicKey) return false;   // push not set up on the server
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(data.publicKey) });
    const { res } = await call('device/push', { body: { subscription: sub.toJSON() } });
    return res.ok;
  } catch {
    return false;
  }
}
async function allow(msgId) {
  const permission = await Notification.requestPermission();   // must come from the tap (iPhone)
  if (permission !== 'granted') { message(msgId, 'Mitteilungen sind blockiert. Du kannst sie später in den Einstellungen des Handys erlauben.', false); return false; }
  if (!(await subscribe())) { message(msgId, 'Mitteilungen konnten nicht eingerichtet werden. Die App zeigt neue Nachrichten trotzdem beim Öffnen.', false); return false; }
  return true;
}
$('allow').addEventListener('click', async () => { if (await allow('notifyMsg')) start(); });
$('later').addEventListener('click', start);
$('pushOn').addEventListener('click', async () => { await allow('pushState'); renderSettings(); });

// ---------- Sending ----------
const chars = (s) => CircleLayout.length(CircleLayout.normalize(s));
CircleLayout.emojiPicker($('text'), () => renderSend());
CircleLayout.loadEmojis(() => { if (view === 'home') drawPager(); if (view === 'send') renderSend(); });
if (document.fonts) document.fonts.ready.then(() => { if (view === 'home') drawPager(); if (view === 'send') renderSend(); });

// "Text" or "Bild" (Patch 93)
let kind = 'text';
const asImage = () => kind === 'image' && !!(status && status.images);
const editor = ImageEditor.create($('imagePart'), { onChange: () => renderSend() });
for (const r of document.querySelectorAll('input[name="kind"]')) r.addEventListener('change', () => { kind = r.value; $('sendMsg').classList.add('hidden'); renderSend(); });

function renderSend() {
  if (!status) return;
  $('kind').classList.toggle('hidden', !status.images);
  for (const id of ['textPart', 'previewBox', 'count']) $(id).classList.toggle('hidden', asImage());
  $('imagePart').classList.toggle('hidden', !asImage());
  const r = status.rules;
  const n = chars($('text').value);
  $('limit').textContent = status.remainingToday === 1 ? 'Heute noch 1 Nachricht' : 'Heute noch ' + status.remainingToday + ' Nachrichten';
  $('count').textContent = n + '/' + r.maxLength;
  $('count').className = asImage() ? 'hidden' : n > r.maxLength ? 'over' : '';
  const preview = CircleLayout.render($('preview'), { text: $('text').value, kind: 'own' });
  $('previewNote').textContent = preview.fits ? 'So sehen es die anderen'
    : preview.unsupported ? 'Kann der Pager nicht zeigen: ' + preview.unsupported.join(' ') + '. Emojis gehen nur über das Smiley im Textfeld.'
    : 'Passt so nicht aufs Display, bitte kürzer fassen';
  $('previewNote').className = preview.fits ? '' : 'over';
  const waitingFull = status.waitingCount >= r.maxWaiting;
  $('send').disabled = (asImage() ? !editor.jpeg() : !n || n > r.maxLength || !preview.fits) || waitingFull || status.remainingToday <= 0;
  $('send').textContent = waitingFull ? 'Deine Nachricht wartet noch' : asImage() ? 'Bild senden' : 'Senden';
}
$('text').addEventListener('input', renderSend);
$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  try {
    const image = asImage() ? editor.jpeg() : null;
    const { res, data } = await call('send', { body: image ? { image: ImageEditor.base64(image.bytes) } : { text: $('text').value } });
    if (data && data.status) status = { ...status, ...data.status };
    if (res.ok) {
      if (image) editor.clear(); else $('text').value = '';
      $('sendMsg').classList.add('hidden');
      toast('Kommt in die Warteschlange');
      show('home');
    } else {
      message('sendMsg', (data && data.error) || 'Senden fehlgeschlagen.', false);
      renderSend();
    }
  } catch (err) {
    if (err.message !== 'gone') { message('sendMsg', 'Keine Verbindung. Bitte gleich nochmal versuchen.', false); renderSend(); }
  }
});

// ---------- Settings ----------
const day = (iso) => new Date(iso).toLocaleDateString('de-DE', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });

// Card "Geräteinfo": home circle with "Im Circle seit", the circles it reads along in with
// their date (Patch 80), device ID
function renderInfo() {
  const d = (status && status.device) || {};
  $('infoCircle').textContent = d.circle || (me && me.circle) || '';
  const joined = d.joinedAt || d.pairedAt;
  $('infoPaired').textContent = joined ? day(joined) : 'unbekannt';
  const listens = d.listens || [];
  $('infoListenRow').hidden = !listens.length;
  const list = $('infoListen');
  list.textContent = '';
  for (const c of listens) {
    const row = document.createElement('div');
    row.textContent = (c.name || c.tag) + (c.since ? ' · seit ' + day(c.since) : '');
    list.append(row);
  }
  $('infoId').textContent = me ? me.deviceId : '';
}

async function renderSettings() {
  const st = status && status.settings;
  $('quietHours').textContent = !st ? '' : st.quietFrom === st.quietUntil ? 'Nachtruhe ist ausgeschaltet' : 'Nachtruhe ' + st.quietFrom + '–' + st.quietUntil + ' Uhr';
  const parts = read(STANDBY, ['logo', 'clock']);
  for (const c of document.querySelectorAll('input[name="standbyPart"]')) c.checked = parts.includes(c.value);
  // The circle's channels to subscribe to (Patch 78): only once the circle has some
  renderChannels();
  // The circle's countdown (Patch 74): only choosable while one runs
  const cd = status && status.countdown;
  $('cdPart').disabled = !cd && !$('cdPart').checked;
  $('cdInfo').textContent = cd ? cd.label + ' · ' + CircleLayout.countdownText(cd.days) : '';
  $('cdInfo').hidden = !cd;
  renderInfo();

  let state = 'Dieses Handy kann keine Mitteilungen bekommen. Neue Nachrichten siehst du beim Öffnen.';
  let offer = false;
  if (canPush) {
    const sub = Notification.permission === 'granted' ? await navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).catch(() => null) : null;
    if (sub) state = 'An: Du bekommst eine Mitteilung bei neuen Nachrichten.';
    else if (Notification.permission === 'denied') state = 'Blockiert. In den Einstellungen des Handys für CircleCast erlauben.';
    else { state = 'Aus.'; offer = true; }
  } else if (isIOS && !standalone) {
    state = 'Nur in der App vom Home-Bildschirm.';
  }
  $('pushState').textContent = state;
  $('pushState').className = 'sub';
  $('pushOn').classList.toggle('hidden', !offer);
}
for (const c of document.querySelectorAll('input[name="standbyPart"]')) {
  c.addEventListener('change', () => {
    write(STANDBY, [...document.querySelectorAll('input[name="standbyPart"]:checked')].map((x) => x.value));
  });
}
// ---------- Channels (Patch 78) ----------
// One row per channel the circle turned on: subscribed, and if so important
let savingChannel = false;
function renderChannels() {
  const list = (status && status.channels) || [];
  $('chanCard').hidden = !list.length;
  if (savingChannel) return;
  const box = $('chanList');
  box.replaceChildren();
  for (const c of list) {
    const row = document.createElement('div');
    row.className = 'chan';
    const head = document.createElement('div');
    head.className = 'chan-head';
    if (c.tag) {
      const tag = document.createElement('span');
      tag.className = 'chan-tag';
      tag.textContent = c.tag;
      if (c.color) tag.style.color = c.color;
      head.append(tag);
    }
    const name = document.createElement('span');
    name.textContent = c.name;
    const type = document.createElement('span');
    type.className = 'chan-type';
    type.textContent = c.type === 'rss' ? 'Feed' : 'Text';
    head.append(name, type);
    const choice = document.createElement('div');
    choice.className = 'choice';
    choice.setAttribute('role', 'group');
    choice.setAttribute('aria-label', c.name);
    // Not subscribed: "Abonnieren"; subscribed: green "Abonniert". Important: amber.
    const sub = toggle('Abonniert', 'Abonnieren', c.subscribed);
    const imp = toggle('Wichtig', 'Wichtig', c.important, 'imp');
    imp.input.disabled = !c.subscribed;
    const save = () => saveChannel(c, sub.input.checked, sub.input.checked && imp.input.checked);
    sub.input.addEventListener('change', () => { imp.input.disabled = !sub.input.checked; if (!sub.input.checked) imp.input.checked = false; save(); });
    imp.input.addEventListener('change', save);
    choice.append(sub.label, imp.label);
    row.append(head, choice);
    box.append(row);
  }
}
// A switch as a button: its text says what it is (on) or what a tap does (off)
function toggle(onText, offText, checked, cls) {
  const label = document.createElement('label');
  if (cls) label.className = cls;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  const text = document.createTextNode(checked ? onText : offText);
  input.addEventListener('change', () => { text.textContent = input.checked ? onText : offText; });
  label.append(input, text);
  return { label, input };
}
async function saveChannel(c, subscribed, important) {
  savingChannel = true;
  $('chanMsg').textContent = '';   // the button shows the new state; only a failure gets a line
  try {
    const { res, data } = await call('settings', { body: { channels: { [c.id]: { subscribed, important } } } });
    if (res.ok && status) status.channels = data.channels;
    if (!res.ok) $('chanMsg').textContent = (data && data.error) || 'Speichern fehlgeschlagen.';
    if (res.ok) refresh();   // the newest message may be another one now
  } catch (err) {
    if (err.message !== 'gone') $('chanMsg').textContent = 'Keine Verbindung.';
  } finally {
    savingChannel = false;
    renderChannels();
  }
}
$('leave').addEventListener('click', async () => {
  if (!confirm('Circle verlassen? Für einen neuen Beitritt brauchst du wieder eine PIN.')) return;
  try {
    await call('device/leave');
    const reg = canPush ? await navigator.serviceWorker.ready : null;
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch {}
  me = null;
  status = latest = etag = null;
  try { localStorage.removeItem(STORE); } catch {}
  show('join');
});

// ---------- Keeping it current ----------
setInterval(() => { if (!document.hidden && me) refresh(); }, 60_000);
setInterval(() => { if (!document.hidden && view === 'home' && isQuiet()) drawPager(); }, 30_000);   // the clock
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh(); });
// The service worker says a notification arrived
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => { if (ev.data === 'refresh' && me) refresh(); });

start();
