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
const T = I18n.t;        // the words in the page's language (web/shared/i18n.js)
I18n.page();
I18n.display = true;     // the round display is the app's own, so its words are translated too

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
// Bar, gear and the list behind it: web/shared/shell.js
let part = 'more';       // the list "Mehr" or one card of the settings
let circleParts = {};    // which of the cards "Deine Circles" and "Circle beitreten" there are
let pushState = 'none';  // 'on', 'off' (can be switched on) or 'none' (not possible, the card says why)
const PARENTS = { rings: 'tab', 'rings-setup': (from) => (from === 'rings' ? 'rings' : 'more'), vault: 'tab', 'vault-play': 'vault', 'vault-setup': 'send' };
const shell = Shell.create({
  settings: document.querySelector('[data-view="settings"]'),
  parents: PARENTS, titles: { rings: T('Jahresringe'), vault: T('Tresor'), 'vault-setup': T('Kabel und Rätsel'), 'vault-play': T('Dein Kabel') },
  // The ring in the middle of the bar (Patch 134): so far only the vault
  ring: () => (status && status.vault ? [{ place: 'vault', label: T('Tresor'), icon: 'vault', badge: status.vault.missing, note: status.vault.missing ? T('{0} wartet auf dein Kabel', status.vault.missing) : T('Kein Kabel fehlt') }] : []),
  onGo(place) {
    previewing = false;
    if (place === 'pager') show('home');
    else if (place === 'send') show('send');
    else { part = place; show('settings'); }
  },
  groups: () => [
    { title: T('Handy'), rows: [
      pushState === 'none' ? { part: 'push', label: T('Mitteilungen'), value: T('nicht möglich') }
        : { part: 'push', label: T('Mitteilungen'), toggle: { on: pushState === 'on', set: setPush } },
      { part: 'standby', label: T('Anzeige in der Nachtruhe') },
      status && status.addons && status.addons.rings && ringsSetting() ? { part: 'rings-setup', label: T('Jahresringe'), value: RingsSetup.summary(ringsSetting()) } : null,
      status && (status.channels || []).length ? { part: 'channels', label: T('Kanäle') } : null,
    ] },
    { title: T('Circles'), rows: [
      circleParts.list ? { part: 'circles', label: T('Deine Circles'), value: String(status.circles.length) } : null,
      circleParts.join ? { part: 'join', label: T('Circle beitreten') } : null,
    ] },
    { title: T('Hilfe'), rows: [
      status && status.addons && status.addons.help ? { part: 'faq', label: T('Fragen und Antworten') } : null,
      status && status.addons && status.addons.help ? { part: 'requests', label: T('Deine Anfragen'), note: status.helpNews ? T('Neue Antwort') : '' } : null,
      $('tipsAgain').classList.contains('hidden') ? null : { label: T('Tipps nochmal ansehen'), onClick: () => $('tipsAgain').click() }] },
    { title: T('Gerät'), rows: [
      { part: 'language', label: T('Sprache'), value: I18n.name },
      { part: 'info', label: T('Geräteinfo') },
      { label: T('Circle verlassen'), danger: true, onClick: () => $('leave').click() },
    ] },
  ],
});
const placeOf = (name) => ({ home: 'pager', send: 'send', settings: part })[name] ?? null;
function show(name) {
  view = name;
  if (name !== 'home') previewing = false;
  for (const s of document.querySelectorAll('section[data-view]')) s.classList.toggle('hidden', s.dataset.view !== name);
  $('who').textContent = me && me.circle ? me.circle : '';
  $('languageJoin').classList.toggle('hidden', !['install', 'join', 'notify', 'gone'].includes(name));   // no gear there
  if (name === 'home') drawPager();
  // The keyboard only comes with a tap on the field: camera and circles are in reach
  if (name === 'send') renderSend();
  if (name === 'settings') renderSettings();
  shell.sync(placeOf(name));
  if (name === 'settings') renderHelp();
  if (name === 'settings') renderVault();
}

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
  const data = res.status === 304 ? null : I18n.answer(await res.json().catch(() => ({})));
  return { res, data };
}

function gone() {
  me = null;
  status = latest = etag = null;
  try { localStorage.removeItem(STORE); } catch {}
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
      status.vault = s.data.vault;
    }
    reached = s.res.ok;
    if (l.res.status === 200) { latest = l.data; etag = l.res.headers.get('ETag'); }
  } catch (err) {
    if (err.message === 'gone') return;
  }
  shell.offline(!reached);
  if (view === 'home') drawPager();
  if (view === 'send') renderSend();
  if (view === 'settings') { renderInfo(); renderCircles(); shell.refresh(); if (part === 'vault' || part === 'vault-play') vault.load(); }
  shell.ring();
  if (tips) offerTips();
}

// The waiting messages around the display (Patch 105)
const orbits = Orbits.create({
  canvas: $('pager'), hint: $('pagerHint'),
  onPick(c) { if (c.id !== 'home') picker.pick(c.id, targets()); show('send'); },
  onWithdraw: (which) => withdraw(which),
});

// ---------- The growth rings (Patch 130, web/shared/rings.js) ----------
const rings = RingsView.create({
  box: $('ringsView'), above: orbits.element,
  on: () => !!(status && status.addons && status.addons.rings),
  get: async (span) => { const { res, data } = await call('device/rings?span=' + span, { method: 'GET' }); return { ok: res.ok, data }; },
  open() { part = 'rings'; show('settings'); },
  style: () => (ringsSetting() || {}).style,
});
// Only the style here, the time belongs to a pager (Patch 132, web/shared/rings-setup.js)
const ringsSetting = () => (status && status.settings && status.settings.rings) || null;
const ringsSetup = RingsSetup.create({
  box: $('ringsSetup'), get: ringsSetting,
  save: async (change) => {
    const { res, data } = await call('rings', { body: change });
    if (res.ok && ringsSetting()) Object.assign(status.settings.rings, data.rings);
    return { ok: res.ok, data };
  },
  onChange: () => shell.refresh(), draw: RingsView.draw,
});

// ---------- The vault (Patch 134, web/shared/vault-view.js) ----------
const vault = VaultView.create({
  list: $('vaultList'), play: $('vaultPlay'), setup: $('vaultSetup'), home: $('pagerHint'), store: 'circlecast-app-vault',
  call: async (path, body) => { const { res, data } = await call(path, { body }); return { ok: res.ok, data }; },
  go(place) { if (place === 'send') show('send'); else { part = place; show('settings'); } },
  state: () => status && status.vault,
  info() {   // the circle chosen under "Senden": secret goes into one only
    if (!status || !status.vault || picker.chosen.length > 1) return null;
    return picker.chosen.length ? (targets().find((t) => t.id === picker.chosen[0]) || {}).vault : status.vault.send;
  },
  onMissing(n) { if (status && status.vault) status.vault.missing = n; vault.home(); shell.ring(); },
  changed: () => { if (view === 'send') renderSend(); },
});
vault.onHeadline((text, note) => { if (view === 'settings' && part === 'vault-play') shell.headline(text, note); });
function renderVault() {
  if (part === 'rings') rings.show();
  if (part === 'rings-setup') ringsSetup.render();
  if (part === 'vault' || part === 'vault-play') vault.load();
  if (part === 'vault-setup') vault.renderSetup();
}
// Others plug too: look again while the game is on screen
setInterval(() => { if (!document.hidden && me && view === 'settings' && part === 'vault-play') vault.load(); }, 15_000);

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
    if (previewing && view === 'home') { part = 'standby'; show('settings'); }
    previewing = false;
  });
});
function drawPager() {
  drawDisplay();
  if (status) {
    shell.dot(!!status.helpNews);
    orbits.render(status);
    vault.home();
    rings.home();
  }
}

// which: { id, circleId? } for one message, or the sendId of a send into several circles
async function withdraw(which) {
  try {
    const { res, data } = await call('withdraw', { body: typeof which === 'string' ? { sendId: which } : which });
    if (data && data.status) status = { ...status, ...data.status, targets: data.status.targets, copies: data.status.copies, vault: data.status.vault, device: { ...(status.device || {}), ...(data.status.device || {}) } };
    toast(res.ok ? T('Zurückgezogen') : (data && data.error) || T('Zurückziehen fehlgeschlagen'));
  } catch (err) {
    if (err.message !== 'gone') toast(T('Keine Verbindung'));
  }
  drawPager();
}

// ---------- Joining ----------
let back = I18n.chosen;   // another language was chosen: back to the list it was chosen from
function start() {
  if (me) {
    if (back) { back = false; part = 'more'; show('settings'); } else show('home');
    refresh({ details: true, tips: true });
    return;
  }
  show(isIOS && !standalone ? 'install' : 'join');
}

const pinDigits = () => $('pin').value.replace(/\D/g, '');
$('pin').addEventListener('input', () => { $('join').disabled = pinDigits().length !== 6; });
$('join').addEventListener('click', async () => {
  $('join').disabled = true;
  $('joinMsg').classList.add('hidden');
  try {
    const res = await fetch('/api/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: pinDigits(), type: 'app' }) });
    const data = I18n.answer(await res.json().catch(() => ({})));
    if (!res.ok) { message('joinMsg', data.error || T('Beitreten fehlgeschlagen.'), false); return; }
    me = { deviceId: data.deviceId, token: data.token, circle: data.circle && data.circle.name };
    write(STORE, me);
    $('pin').value = '';
    if (canPush && Notification.permission !== 'granted') show('notify');
    else { await subscribe(); start(); }
  } catch {
    message('joinMsg', T('Keine Verbindung. Bitte gleich nochmal versuchen.'), false);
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
  if (permission !== 'granted') { message(msgId, T('Mitteilungen sind blockiert. Du kannst sie später in den Einstellungen des Handys erlauben.'), false); return false; }
  if (!(await subscribe())) { message(msgId, T('Mitteilungen konnten nicht eingerichtet werden. Die App zeigt neue Nachrichten trotzdem beim Öffnen.'), false); return false; }
  return true;
}
$('allow').addEventListener('click', async () => { if (await allow('notifyMsg')) start(); });
$('later').addEventListener('click', start);
$('pushOn').addEventListener('click', () => setPush(true));
$('pushOff').addEventListener('click', () => setPush(false));
// On and off in the settings. What went wrong stays on the card (its own line), and that card
// opens.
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
      message('pushMsg', T('Ausschalten hat nicht geklappt. Bitte gleich nochmal versuchen.'), false);
    }
  }
  await renderSettings();
  if (!ok) { part = 'push'; show('settings'); }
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
// The "@" choice (Patch 92, like the pager's send page)
const picker = TargetPicker.create({ menu: $('targetMenu'), onChange: () => renderSend() });
const editor = ImageEditor.create($('imagePart'), { onChange: () => renderSend(), onPhoto: () => { kind = 'image'; } });
// The layout (Patch 104): takes the elements above into one bar under the display
const composer = Composer.create({
  section: document.querySelector('[data-view="send"]'), editor, picker,
  onKind(next) { kind = next; $('sendMsg').classList.add('hidden'); }, onChange: () => renderSend(), lock: vault.lock,
});

function renderSend() {
  if (!status) return;
  picker.render(targets());
  const chosen = picker.chosen;
  for (const id of ['textPart', 'previewBox']) $(id).classList.toggle('hidden', asImage());
  $('imagePart').classList.toggle('hidden', !asImage());
  const r = chosen.length ? { ...status.rules, maxLength: SendChoice.maxLength(chosen, targets()) } : status.rules;
  const n = chars($('text').value);
  let left = status.remainingToday === 1 ? T('Heute noch 1 Nachricht') : T('Heute noch {0} Nachrichten', status.remainingToday);
  const preview = CircleLayout.render($('preview'), { text: $('text').value, kind: 'own' });
  const unfit = preview.fits ? ''
    : preview.unsupported ? CircleLayout.letterHint(preview.unsupported) || T('Kann der Pager nicht zeigen: {0}. Emojis gehen nur über das Smiley im Textfeld.', preview.unsupported.join(' '))
    : T('Passt so nicht aufs Display, bitte kürzer fassen');
  const content = asImage() ? !editor.jpeg() : !n || n > r.maxLength || !preview.fits;
  if (chosen.length) {
    // Into several circles: each chosen circle's own limits (send-choice.js)
    const block = SendChoice.blocked(chosen, targets(), { image: asImage(), secret: vault.secret });
    if (!block) left = chosen.length > 1 ? T('An {0} Circles', chosen.length) : SendChoice.left(targets().find((t) => t.id === chosen[0]));
    $('send').textContent = SendChoice.buttonText(chosen, targets());
    $('send').disabled = content || !!block;
    compose(block);
    return;
  }
  const waitingFull = status.waitingCount >= r.maxWaiting;
  // Pictures only in another circle: that one has to be chosen first
  const notHere = asImage() && !status.images;
  $('send').disabled = content || notHere || waitingFull || (!vault.secret && status.remainingToday <= 0);
  $('send').textContent = waitingFull ? T('Deine Nachricht wartet noch') : asImage() ? T('Bild senden') : T('Senden');
  compose(notHere ? T('In deinem Circle sind Bilder aus, bitte einen anderen wählen') : waitingFull ? T('Deine letzte Nachricht wartet noch') : status.remainingToday <= 0 && !vault.secret ? T('Für heute hast du alles gesendet') : '');

  function compose(block) {
    composer.update({
      targets: targets(), images: imagesOn(), image: asImage(), busy: editor.busy, error: editor.error, n, max: r.maxLength,
      unfit, block, left,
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
    const secret = !image && vault.secret;
    const { res, data } = await call('send', { body: { ...content, ...(circles ? { circles } : {}), ...(secret ? { secret: vault.payload() } : {}) } });
    // Targets and copies come with every status: gone means gone (like the send page)
    if (data && data.status) status = { ...status, ...data.status, targets: data.status.targets, copies: data.status.copies, vault: data.status.vault, device: { ...(status.device || {}), ...(data.status.device || {}) } };
    if (res.ok) {
      if (image) { editor.clear(); kind = 'text'; } else $('text').value = '';
      if (secret) { vault.sent(); toast(T('Geheime Nachricht eingereiht')); }
      picker.reset();
      $('sendMsg').classList.add('hidden');
      orbits.expect();   // the way onto the orbit says it all
      show('home');
    } else {
      if (secret && res.status === 409) vault.refused();
      message('sendMsg', (data && data.error) || T('Senden fehlgeschlagen.'), false);
      renderSend();
    }
  } catch (err) {
    if (err.message !== 'gone') { message('sendMsg', T('Keine Verbindung. Bitte gleich nochmal versuchen.'), false); renderSend(); }
  }
});

// ---------- Settings ----------
const day = (iso) => new Date(iso).toLocaleDateString(I18n.locale, { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });

// Card "Geräteinfo": home circle with "Im Circle seit", the circles it reads along in with
// their date (Patch 80), device ID
function renderInfo() {
  const d = (status && status.device) || {};
  $('infoCircle').textContent = d.circle || (me && me.circle) || '';
  const joined = d.joinedAt || d.pairedAt;
  $('infoPaired').textContent = joined ? day(joined) : T('unbekannt');
  const listens = d.listens || [];
  $('infoListenRow').hidden = !listens.length;
  const list = $('infoListen');
  list.textContent = '';
  for (const c of listens) {
    const row = document.createElement('div');
    row.textContent = (c.id === '*' ? T(c.name) : c.name || c.tag) + (c.since ? T(' · seit {0}', day(c.since)) : '');
    list.append(row);
  }
  $('infoId').textContent = me ? me.deviceId : '';
}

async function renderSettings() {
  const st = status && status.settings;
  $('quietHours').textContent = !st ? '' : st.quietFrom === st.quietUntil ? T('Nachtruhe ist ausgeschaltet') : T('Nachtruhe {0}–{1} Uhr', st.quietFrom, st.quietUntil);
  const parts = read(STANDBY, ['logo', 'clock']);
  for (const c of document.querySelectorAll('input[name="standbyPart"]')) c.checked = parts.includes(c.value);
  // The circle's channels to subscribe to (Patch 78): only once the circle has some
  renderChannels();
  // The circle's countdown (Patch 74): only choosable while one runs
  const cd = status && status.countdown;
  $('cdPart').disabled = !cd && !$('cdPart').checked;
  $('cdInfo').textContent = cd ? cd.label + ' · ' + CircleLayout.countdownText(cd.days, T) : '';
  $('cdInfo').hidden = !cd;
  renderInfo();
  renderCircles();
  tipSheet.any(status && status.tips).then((any) => $('tipsAgain').classList.toggle('hidden', !any)).then(shell.refresh);

  let state = T('Dieses Handy kann keine Mitteilungen bekommen. Neue Nachrichten siehst du beim Öffnen.');
  let offer = false;
  pushState = 'none';
  if (canPush) {
    const sub = Notification.permission === 'granted' ? await navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).catch(() => null) : null;
    if (sub) { state = T('An: Du bekommst eine Mitteilung bei neuen Nachrichten.'); pushState = 'on'; }
    else if (Notification.permission === 'denied') state = T('Blockiert. In den Einstellungen des Handys für CircleCast erlauben.');
    else { state = T('Aus.'); offer = true; pushState = 'off'; }
  } else if (isIOS && !standalone) {
    state = T('Nur in der App vom Home-Bildschirm.');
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
    type.textContent = c.type === 'rss' ? T('Feed') : T('Text');
    head.append(name, type);
    const choice = document.createElement('div');
    choice.className = 'choice';
    choice.setAttribute('role', 'group');
    choice.setAttribute('aria-label', c.name);
    // Not subscribed: "Abonnieren"; subscribed: green "Abonniert". Important: amber.
    const sub = toggle(T('Abonniert'), T('Abonnieren'), c.subscribed);
    const imp = toggle(T('Wichtig'), T('Wichtig'), c.important, 'imp');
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
    if (!res.ok) $('chanMsg').textContent = (data && data.error) || T('Speichern fehlgeschlagen.');
    if (res.ok) refresh();   // the newest message may be another one now
  } catch (err) {
    if (err.message !== 'gone') $('chanMsg').textContent = T('Keine Verbindung.');
  } finally {
    savingChannel = false;
    renderChannels();
  }
}
$('leave').addEventListener('click', async () => {
  const several = status && (status.circles || []).length > 1;   // the device itself goes, so all of them
  if (!confirm(T('{0} Für einen neuen Beitritt brauchst du wieder eine PIN.', several ? T('Alle deine Circles verlassen? Einen einzelnen verlässt du unter „Deine Circles“.') : T('Circle verlassen?')))) return;
  try {
    await call('device/leave');
    const reg = canPush ? await navigator.serviceWorker.ready : null;
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch {}
  me = null;
  status = latest = etag = null;
  try { localStorage.removeItem(STORE); } catch {}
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
    if (joined) part = 'circles';
    if (view === 'settings') show('settings');
    refresh({ details: true });   // where it may write, and the circle's newest message
  },
});
function renderCircles() { circleParts = circles.render(status && status.circles, !!(status && status.addons && status.addons.join)); }

// ---------- Help (Patch 96, web/shared/help.js), only while the add-on is on in the circle ----------
const help = Help.create({
  faq: $('faqCard'), own: $('askCard'),
  call: async (body) => { const { res, data } = await call('help', { body }); return { ok: res.ok, data }; },
  openOwn() { part = 'requests'; show('settings'); },
});
async function renderHelp() {
  const on = !!(status && status.addons && status.addons.help);
  for (const id of ['faqCard', 'askCard']) $(id).classList.toggle('hidden', !on);
  if (!on || !['faq', 'requests'].includes(part)) return;
  await help.load();
  // The answer is on screen now: the dot goes away
  if (status.helpNews && part === 'requests' && await help.seen()) { status.helpNews = false; shell.dot(false); }
}

// ---------- Tips "Neu in CircleCast" (Patch 94, web/shared/tips.js) ----------
// Only when the app opens or comes back to the start view, never while someone is doing something
const tipSheet = TipSheet.create({
  storageKey: 'circlecast-app-tips',
  here: () => ({ view, part }),
  back(place) {
    previewing = false;   // a running preview of the quiet hours doesn't lead away again
    picker.close();
    part = place.part;
    show(place.view);
  },
  context: () => ({ images: imagesOn(), vault: !!(status && status.vault), secret: !!(status && status.vault && status.vault.send), targets: (targets() || []).length, help: !!(status && status.addons && status.addons.help), join: !!(status && status.addons && status.addons.join), rings: !!(status && status.addons && status.addons.rings), push: 'none' }),
  save: async (tipsSeen) => (await call('settings', { body: { tipsSeen } })).res.ok,
  // "Ausprobieren": goes there and returns what to mark
  actions: {
    nightPreview() { part = 'standby'; show('settings'); return $('standbyPeek'); },
    helpDesk() { part = 'faq'; show('settings'); return $('faqCard'); },
    ideas() { part = 'requests'; show('settings'); help.choose('idea'); return $('askCard'); },
    joinCircle() { part = 'join'; show('settings'); return $('joinCard'); },
    language() { part = 'language'; show('settings'); return $('languageCard'); },
    newLook() { show('home'); return [...document.querySelectorAll('.cc-gear, .cc-bar button')]; },
    orbits() { show('home'); return orbits.element; },
    rings() { show('home'); return rings.button; },
    ringsLook() { part = 'rings-setup'; show('settings'); return ringsSetup.looks; },
    vault() { show('send'); return vault.lock.button; },
    vaultRing() { show('home'); return document.querySelector('.cc-ring'); },
    composer() { show('send'); return $('text').closest('.cmp-bar'); },
    pictures() { show('send'); return composer.photoButton; },
    severalCircles() {
      kind = 'text';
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

$('languageCard').append(I18n.choice());
$('languageJoin').append(I18n.choice({ small: true }));
start();
