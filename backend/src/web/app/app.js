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
// The new look (Patch 95, web/shared/shell.js) while the add-on is on in the circle. This phone
// remembers it, so the app doesn't open in the old look first.
const LOOK = 'circlecast-look';
let part = 'more';       // new look: the list "Mehr" or one card of the settings
let circleParts = {};    // which of the cards "Deine Circles" and "Circle beitreten" there are
let pushState = 'none';  // 'on', 'off' (can be switched on) or 'none' (not possible, the card says why)
const shell = Shell.create({
  settings: document.querySelector('[data-view="settings"]'),
  onGo(place) {
    previewing = false;
    if (place === 'pager') show('home');
    else if (place === 'send') show('send');
    else { part = place; show('settings'); }
  },
  groups: () => [
    { title: 'Handy', rows: [
      pushState === 'none' ? { part: 'push', label: 'Mitteilungen', value: 'nicht möglich' }
        : { part: 'push', label: 'Mitteilungen', toggle: { on: pushState === 'on', set: setPush } },
      { part: 'standby', label: 'Anzeige in der Nachtruhe' },
      status && (status.channels || []).length ? { part: 'channels', label: 'Kanäle' } : null,
    ] },
    { title: 'Circles', rows: [
      circleParts.list ? { part: 'circles', label: 'Deine Circles', value: String(status.circles.length) } : null,
      circleParts.join ? { part: 'join', label: 'Circle beitreten' } : null,
    ] },
    { title: 'Hilfe', rows: [
      status && status.addons && status.addons.help ? { part: 'faq', label: 'Fragen und Antworten' } : null,
      status && status.addons && status.addons.help ? { part: 'requests', label: 'Deine Anfragen', note: status.helpNews ? 'Neue Antwort' : '' } : null,
      $('tipsAgain').classList.contains('hidden') ? null : { label: 'Tipps nochmal ansehen', onClick: () => $('tipsAgain').click() }] },
    { title: 'Gerät', rows: [
      { part: 'info', label: 'Geräteinfo' },
      { label: 'Circle verlassen', danger: true, onClick: () => $('leave').click() },
    ] },
  ],
});
const placeOf = (name) => ({ home: 'pager', send: 'send', settings: part })[name] ?? null;
function applyLook() {
  const on = !!(status && status.addons && status.addons.ui);
  write(LOOK, on);
  if (!shell.enable(on)) return;
  composer.enable(on);
  if (!on) kind = 'text';
  part = 'more';
  shell.sync(placeOf(view));
}

function show(name) {
  view = name;
  if (name !== 'home') previewing = false;
  for (const s of document.querySelectorAll('section[data-view]')) s.classList.toggle('hidden', s.dataset.view !== name);
  $('toSettings').classList.toggle('hidden', name !== 'home');
  $('back').classList.toggle('hidden', !['send', 'settings'].includes(name));
  $('who').textContent = me && me.circle ? me.circle : '';
  if (name === 'home') drawPager();
  // In the new look the keyboard only comes with a tap on the field: camera and circles are in reach
  if (name === 'send') { renderSend(); if (!asImage() && !shell.on) $('text').focus(); }
  if (name === 'settings') renderSettings();
  shell.sync(placeOf(name));
  if (name === 'settings') renderHelp();
}
$('back').addEventListener('click', () => show('home'));
$('toSettings').addEventListener('click', () => { part = 'more'; show('settings'); });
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
  try { localStorage.removeItem(STORE); localStorage.removeItem(LOOK); } catch {}
  shell.enable(false);
  composer.enable(false);
  shell.offline(false);
  show('gone');
}

async function refresh({ details = false, tips = false } = {}) {
  if (!me) return;
  let reached = false;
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
      // Targets and copies come with every status while it may write elsewhere (Patch 91/92): gone means gone
      status.targets = s.data.targets;
      status.copies = s.data.copies;
    }
    reached = s.res.ok;
    if (l.res.status === 200) { latest = l.data; etag = l.res.headers.get('ETag'); }
  } catch (err) {
    if (err.message === 'gone') return;
  }
  shell.offline(!reached);
  if (reached) applyLook();
  if (view === 'home') drawPager();
  if (view === 'send') renderSend();
  if (view === 'settings') { renderInfo(); renderCircles(); shell.refresh(); }
  if (tips) offerTips();
}

// The waiting messages around the display in the new look (Patch 105)
const orbits = Orbits.create({
  canvas: $('pager'), hint: $('pagerHint'),
  onPick(c) { if (c.id !== 'home') picker.pick(c.id, targets()); show('send'); },
  onWithdraw: (which) => withdraw(which),
});

// ---------- The round display (web/shared/pager-display.js, Patch 92) ----------
const display = PagerDisplay.create($('pager'), {
  authHeader: () => 'Bearer ' + me.deviceId + ':' + me.token,
  onChange: () => { if (view === 'home') drawDisplay(); },
});
// What the pager would show now: announcement, the newest message, or the logo
function drawDisplay() {
  $('pagerHint').textContent = display.draw({
    latest,
    settings: status && status.settings,
    standby: { parts: read(STANDBY, ['logo', 'clock']), countdown: status && status.countdown },
  });
}
// The eye in the settings (Patch 98): the standby on the round display for 15 seconds, then back
let previewing = false;   // still where the eye led to
$('standbyPeek').addEventListener('click', () => {
  show('home');
  scrollTo(0, 0);
  previewing = true;
  display.preview(15, () => {
    if (previewing && view === 'home') { part = 'standby'; show('settings'); if (!shell.on) $('standbyPeek').scrollIntoView({ block: 'center' }); }
    previewing = false;
  });
});
function drawPager() {
  drawDisplay();
  if (status) {
    $('today').textContent = 'Heute ' + status.sentToday + ' von ' + status.rules.maxPerDay + ' gesendet';
    renderWaiting();
    shell.dot(!!status.helpNews);
    if (shell.on) orbits.render(status);
  }
}

// Every waiting message of this device with its place in the queue (Patch 85, like the send
// page: the place shows on a tap, none when the circle draws by chance)
let placeShown = false;
function renderWaiting() {
  const w = $('waiting');
  w.replaceChildren();
  if (shell.on) return;   // there they circle around the display
  // Copies of a send into several circles (Patch 92): one card per send with "Zurückziehen"
  const several = !!(status && status.targets && status.targets.length > 1);
  if (several) TargetPicker.renderCopies(w, status.copies, withdraw);
  const list = ((status && (status.waitingList || (status.waiting ? [status.waiting] : []))) || []).filter((m) => !(several && m.sendId));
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

// which: { id, circleId? } for one message, or the sendId of a send into several circles
async function withdraw(which) {
  try {
    const { res, data } = await call('withdraw', { body: typeof which === 'string' ? { sendId: which } : which });
    if (data && data.status) status = { ...status, ...data.status, targets: data.status.targets, copies: data.status.copies, device: { ...(status.device || {}), ...(data.status.device || {}) } };
    toast(res.ok ? 'Zurückgezogen' : (data && data.error) || 'Zurückziehen fehlgeschlagen');
  } catch (err) {
    if (err.message !== 'gone') toast('Keine Verbindung');
  }
  drawPager();
}

// ---------- Joining ----------
function start() {
  if (me) { show('home'); refresh({ details: true, tips: true }); return; }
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
$('pushOn').addEventListener('click', () => setPush(true));
$('pushOff').addEventListener('click', () => setPush(false));
// On and off in the settings. What went wrong stays on the card (its own line), and the new look
// opens that card.
async function setPush(on) {
  $('pushMsg').classList.add('hidden');
  let ok = true;
  if (on) ok = await allow('pushMsg');
  else {
    try {
      const { res } = await call('device/push', { method: 'DELETE' });
      if (!res.ok) throw new Error('push');
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch (err) {
      if (err.message === 'gone') return;
      ok = false;
      message('pushMsg', 'Ausschalten hat nicht geklappt. Bitte gleich nochmal versuchen.', false);
    }
  }
  await renderSettings();
  if (!ok && shell.on) { part = 'push'; show('settings'); }
}

// ---------- Sending ----------
const chars = (s) => CircleLayout.length(CircleLayout.normalize(s));
CircleLayout.emojiPicker($('text'), () => renderSend());
CircleLayout.loadEmojis(() => { if (view === 'home') drawPager(); if (view === 'send') renderSend(); });
if (document.fonts) document.fonts.ready.then(() => { if (view === 'home') drawPager(); if (view === 'send') renderSend(); });

// "Text" or "Bild" (Patch 93); pictures also where only another circle it writes into has them on
let kind = 'text';
const targets = () => (status && status.targets && status.targets.length > 1 ? status.targets : null);
const imagesOn = () => !!status && (status.images || (targets() || []).some((t) => t.images));
const asImage = () => kind === 'image' && imagesOn();
// The "@" choice (Patch 92, like the pager's send page): chips before the text, the list
const picker = TargetPicker.create({
  chips: $('targetChips'), menu: $('targetMenu'),
  onChange: () => renderSend(), onDone: () => { if (!asImage() && !shell.on) $('text').focus(); },
});
const editor = ImageEditor.create($('imagePart'), { onChange: () => renderSend(), onPhoto: () => { kind = 'image'; } });
// The new look's layout (Patch 104): takes the elements above into one bar under the display
const composer = Composer.create({
  section: document.querySelector('[data-view="send"]'), editor, picker,
  onKind(next) { kind = next; $('sendMsg').classList.add('hidden'); }, onChange: () => renderSend(),
});
if (me && read(LOOK, false)) { shell.enable(true); composer.enable(true); }
for (const r of document.querySelectorAll('input[name="kind"]')) r.addEventListener('change', () => { kind = r.value; picker.close(); $('sendMsg').classList.add('hidden'); renderSend(); });

function renderSend() {
  if (!status) return;
  picker.render(targets(), { image: asImage(), always: shell.on });
  const chosen = picker.chosen;
  $('kind').classList.toggle('hidden', !imagesOn());
  for (const id of ['textPart', 'previewBox', 'count']) $(id).classList.toggle('hidden', asImage());
  $('imagePart').classList.toggle('hidden', !asImage());
  $('text').placeholder = shell.on ? 'Nachricht' : targets() ? 'Nachricht an deinen Circle, @ für andere' : 'Nachricht an die Runde';
  const r = chosen.length ? { ...status.rules, maxLength: SendChoice.maxLength(chosen, targets()) } : status.rules;
  const n = chars($('text').value);
  $('limit').textContent = status.remainingToday === 1 ? 'Heute noch 1 Nachricht' : 'Heute noch ' + status.remainingToday + ' Nachrichten';
  $('count').textContent = n + '/' + r.maxLength;
  $('count').className = asImage() ? 'hidden' : n > r.maxLength ? 'over' : '';
  const preview = CircleLayout.render($('preview'), { text: $('text').value, kind: 'own' });
  $('previewNote').textContent = preview.fits ? 'So sehen es die anderen'
    : preview.unsupported ? 'Kann der Pager nicht zeigen: ' + preview.unsupported.join(' ') + '. Emojis gehen nur über das Smiley im Textfeld.'
    : 'Passt so nicht aufs Display, bitte kürzer fassen';
  $('previewNote').className = preview.fits ? '' : 'over';
  const content = asImage() ? !editor.jpeg() : !n || n > r.maxLength || !preview.fits;
  if (chosen.length) {
    // Into several circles: each chosen circle's own limits (send-choice.js)
    const block = SendChoice.blocked(chosen, targets(), { image: asImage() });
    $('limit').textContent = block || (chosen.length > 1 ? 'An ' + chosen.length + ' Circles' : shell.on ? SendChoice.left(targets().find((t) => t.id === chosen[0])) : 'An 1 Circle');
    $('send').textContent = SendChoice.buttonText(chosen, targets());
    $('send').disabled = content || !!block;
    compose(block, $('limit').textContent);
    return;
  }
  const waitingFull = status.waitingCount >= r.maxWaiting;
  // Pictures only in another circle: that one has to be chosen first
  const notHere = asImage() && !status.images;
  if (notHere) $('limit').textContent = 'In deinem Circle sind Bilder aus, bitte einen anderen wählen';
  $('send').disabled = content || notHere || waitingFull || status.remainingToday <= 0;
  $('send').textContent = waitingFull ? 'Deine Nachricht wartet noch' : asImage() ? 'Bild senden' : 'Senden';
  compose(notHere ? $('limit').textContent : waitingFull ? 'Deine letzte Nachricht wartet noch' : status.remainingToday <= 0 ? 'Für heute hast du alles gesendet' : '', $('limit').textContent);

  function compose(block, left) {
    composer.update({
      targets: targets(), images: imagesOn(), image: asImage(), busy: editor.busy, error: editor.error, n, max: r.maxLength,
      unfit: preview.fits ? '' : $('previewNote').textContent, block, left,
    });
  }
}
$('text').addEventListener('input', () => {
  // "@" as the very first character opens the circle list (only with targets); the @ goes away
  if (targets() && SendChoice.opensList($('text').value)) {
    $('text').value = SendChoice.withoutAt($('text').value);
    picker.openList();
  }
  renderSend();
});
$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  try {
    const image = asImage() ? editor.jpeg() : null;
    const circles = picker.chosen.length ? picker.chosen : null;
    const content = image ? { image: ImageEditor.base64(image.bytes) } : { text: $('text').value };
    const { res, data } = await call('send', { body: { ...content, ...(circles ? { circles } : {}) } });
    // Targets and copies come with every status: gone means gone (like the send page)
    if (data && data.status) status = { ...status, ...data.status, targets: data.status.targets, copies: data.status.copies, device: { ...(status.device || {}), ...(data.status.device || {}) } };
    if (res.ok) {
      if (image) { editor.clear(); if (shell.on) kind = 'text'; } else $('text').value = '';
      picker.reset();
      $('sendMsg').classList.add('hidden');
      const line = circles ? SendChoice.statusLine((status && status.copies) || [], data.sendId) : '';
      if (shell.on) orbits.expect();   // the way onto the orbit says it all
      else toast(line || (circles ? 'Kommt in die Warteschlangen' : 'Kommt in die Warteschlange'));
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
  renderCircles();
  tipSheet.any(status && status.tips).then((any) => $('tipsAgain').classList.toggle('hidden', !any)).then(shell.refresh);

  let state = 'Dieses Handy kann keine Mitteilungen bekommen. Neue Nachrichten siehst du beim Öffnen.';
  let offer = false;
  pushState = 'none';
  if (canPush) {
    const sub = Notification.permission === 'granted' ? await navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).catch(() => null) : null;
    if (sub) { state = 'An: Du bekommst eine Mitteilung bei neuen Nachrichten.'; pushState = 'on'; }
    else if (Notification.permission === 'denied') state = 'Blockiert. In den Einstellungen des Handys für CircleCast erlauben.';
    else { state = 'Aus.'; offer = true; pushState = 'off'; }
  } else if (isIOS && !standalone) {
    state = 'Nur in der App vom Home-Bildschirm.';
  }
  $('pushState').textContent = state;
  $('pushOn').classList.toggle('hidden', !offer);
  $('pushOff').classList.toggle('hidden', pushState !== 'on');
  shell.refresh();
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
  const several = status && (status.circles || []).length > 1;   // the device itself goes, so all of them
  if (!confirm((several ? 'Alle deine Circles verlassen? Einen einzelnen verlässt du unter „Deine Circles“.' : 'Circle verlassen?') + ' Für einen neuen Beitritt brauchst du wieder eine PIN.')) return;
  try {
    await call('device/leave');
    const reg = canPush ? await navigator.serviceWorker.ready : null;
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch {}
  me = null;
  status = latest = etag = null;
  try { localStorage.removeItem(STORE); localStorage.removeItem(LOOK); } catch {}
  shell.enable(false);
  composer.enable(false);
  shell.offline(false);
  show('join');
});

// ---------- Several circles (Patch 116, web/shared/circles.js) ----------
const circles = Circles.create({
  list: $('circlesCard'), join: $('joinCard'),
  call: async (path, body) => { const { res, data } = await call(path, { body }); return { ok: res.ok, data }; },
  openJoin() { part = 'join'; show('settings'); },
  onChange(list, joined) {
    status.circles = list;
    if (joined) part = shell.on ? 'circles' : 'more';
    if (view === 'settings') show('settings');
    refresh({ details: true });   // where it may write, and the circle's newest message
  },
});
function renderCircles() { circleParts = circles.render(status && status.circles, !!(status && status.addons && status.addons.join)); }

// ---------- Help (Patch 96, web/shared/help.js), only while the add-on is on in the circle ----------
const help = Help.create({
  faq: $('faqCard'), own: $('askCard'),
  call: async (body) => { const { res, data } = await call('help', { body }); return { ok: res.ok, data }; },
  openOwn() { if (shell.on) { part = 'requests'; show('settings'); } else $('askCard').scrollIntoView({ behavior: 'smooth' }); },
});
async function renderHelp() {
  const on = !!(status && status.addons && status.addons.help);
  for (const id of ['faqCard', 'askCard']) $(id).classList.toggle('hidden', !on);
  if (!on || (shell.on && !['faq', 'requests'].includes(part))) return;
  await help.load();
  // The answer is on screen now: the dot goes away
  if (status.helpNews && (!shell.on || part === 'requests') && await help.seen()) { status.helpNews = false; shell.dot(false); }
}

// ---------- Tips "Neu in CircleCast" (Patch 94, web/shared/tips.js) ----------
// Only when the app opens or comes back to the start view, never while someone is doing something
const tipSheet = TipSheet.create({
  storageKey: 'circlecast-app-tips',
  here: () => ({ view, part }),
  back(place) {
    previewing = false;   // a running preview of the quiet hours doesn't lead away again
    picker.close();
    if (kind === 'image' && !editor.jpeg()) {   // looked at "Bild" without choosing one
      kind = 'text';
      document.querySelector('input[name="kind"][value="text"]').checked = true;
    }
    part = place.part;
    show(place.view);
  },
  context: () => ({ images: imagesOn(), targets: (targets() || []).length, ui: shell.on, help: !!(status.addons && status.addons.help), join: !!(status.addons && status.addons.join), push: 'none' }),
  save: async (tipsSeen) => (await call('settings', { body: { tipsSeen } })).res.ok,
  // "Ausprobieren": goes there and returns what to mark
  actions: {
    nightPreview() { part = 'standby'; show('settings'); return $('standbyPeek'); },
    helpDesk() { part = shell.on ? 'faq' : 'more'; show('settings'); return $('faqCard'); },
    ideas() { part = shell.on ? 'requests' : 'more'; show('settings'); help.choose('idea'); return $('askCard'); },
    joinCircle() { part = shell.on ? 'join' : 'more'; show('settings'); return $('joinCard'); },
    newLook() { show('home'); return [...document.querySelectorAll('.cc-gear, .cc-bar button')]; },
    orbits() { show('home'); return orbits.element; },
    composer() { show('send'); return $('text').closest('.cmp-bar'); },
    pictures() {
      if (shell.on) { show('send'); return composer.photoButton; }
      kind = 'image';
      document.querySelector('input[name="kind"][value="image"]').checked = true;
      show('send');
      return $('kind');
    },
    severalCircles() {
      kind = 'text';
      document.querySelector('input[name="kind"][value="text"]').checked = true;
      picker.openList();
      show('send');
      $('text').blur();   // no keyboard over the list
      return $('targetMenu');
    },
  },
});
function offerTips() {
  if (me && status && view === 'home' && !document.hidden) tipSheet.offer(status.tips);
}
$('tipsAgain').addEventListener('click', () => tipSheet.replay(status && status.tips));

// ---------- Keeping it current ----------
setInterval(() => { if (!document.hidden && me) refresh(); }, 60_000);
setInterval(() => { if (!document.hidden && view === 'home' && PagerDisplay.isQuiet(status && status.settings)) drawPager(); }, 30_000);   // the clock
addEventListener('offline', () => { if (me) shell.offline(true); });
addEventListener('online', () => { if (me) refresh(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh({ tips: true }); });
// The service worker says a notification arrived
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => { if (ev.data === 'refresh' && me) refresh(); });

start();
