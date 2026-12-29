// Sending to the circle
//   POST /api/status      { device, token, details }   -> limits, queue; with details: true also settings and device info
//   POST /api/send        { device, token, text }      -> put a message in the queue
//                         { ..., circles: [ids] }      -> one copy per circle (pager or app with write
//                                                         rights there, Patch 91; operator pager with
//                                                         its key in the header x-operator-key, Patch 88)
//                         { ..., image: <base64 JPEG> } -> a picture instead of a text (Patch 93, lib/images.js)
//                         { ..., secret: { theme, variation, order } } -> a secret message (Patch 133,
//                                                         lib/vault.js): order "random" or the socket of
//                                                         every cable, in one circle only
//   POST /api/withdraw    { device, token, sendId }    -> takes back every waiting copy of one send (Patch 89)
//                         { device, token, id, circleId? } -> only this waiting message (Patch 105)
//   POST /api/brightness  { device, token, percent }   -> backlight of this pager (5-100 %)
//   POST /api/rotation    { device, token, degrees }   -> turns this pager's display: 0, 90, 180, 270 (Patch 89c, firmware v0.8.1)
//   POST /api/standby     { device, token, parts, clock, date, brightness } -> what this pager shows during the quiet hours
//   POST /api/standby/preview { device, token }        -> shows that standby on this pager for 15 s
//   POST /api/settings    { device, token, channels: { <channelId>: { subscribed, important } } }
//                         -> the device's channel subscriptions (Patch 78, lib/channel-subs.js)
//                         { ..., tipsSeen: [ids] }     -> tips this device need not see again (Patch 94, lib/tips.js)
// Delivery does not happen here but in the timer in dispatch.js.
// status and send also take an app or Home Assistant device: header "Authorization: Bearer
// <deviceId>:<token>" instead of device/token in the body (lib/auth.js). Brightness and standby
// are pager settings.
// A guest send link (lib/guests.js, Patch 73) sends like a pager's send page; no settings.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, registry } = require('../lib/clients');
const { queryTwins, quoteId } = require('../lib/twins');
const { deliverTo, deviceRows } = require('../lib/delivery');
const { checkText, RULES, quietTwin, berlinParts, sentTodayCount } = require('../lib/rules');
const { authenticateDevice, GUEST_ID } = require('../lib/auth');
const { queueSettings, queuedMessages, lastSent, predictedOrder } = require('../lib/queue');
const { circleOf, getCircle } = require('../lib/circles');
const { createMessage, listMessages, updateMessage, WAITING } = require('../lib/messages');
const { ALL, CAN_WRITE, allMemberships, audienceCircles, listenOf, listenSince, restingIn } = require('../lib/memberships');
const { joinedAtOf } = require('../lib/joined');
const { countdownOf } = require('../lib/countdown');
const { activeChannelsFor } = require('../lib/channels');
const { getAddons } = require('../lib/addons');
const { circlesOf } = require('../lib/my-circles');
const { subsOf, withChoice } = require('../lib/channel-subs');
const { keyFrom, operatorKeyValid, isOperatorPager, sendTargets, newSendId, createSendState } = require('../lib/send-targets');
const { LABEL, readImage, saveImage } = require('../lib/images');
const vault = require('../lib/vault');
const { missingFor } = require('../lib/vault-play');
const { themes } = require('../lib/riddles');
const { planOf, ready } = require('../lib/rings-plan');
const { sinceOf, today } = require('../lib/rings-store');
const { tipsFor, markSeen } = require('../lib/tips');

const BRIGHTNESS_MIN = 5;
const BRIGHTNESS_DEFAULT = 60;   // same as the firmware
// Standby during the quiet hours (firmware/src/standby.h): any of logo, clock, date and the
// circle's countdown (Patch 74; none at all = display dark), the clock format, the date format
// and its own brightness. Pagers before v0.7.0 ignore "countdown".
// "parts" came with the date; the old "show" is only still read from twins that have it.
const STANDBY_PARTS = ['logo', 'clock', 'date', 'countdown'];
const STANDBY_SHOW = ['logo', 'clock', 'both'];        // old firmware: logo, clock or both
const STANDBY_CLOCK = ['24h', '24h-seconds', '12h'];
const STANDBY_DATE = ['short', 'weekday', 'full'];     // 24.12. / Do, 24. Dez. / 24.12.2026
const STANDBY_DEFAULT = { parts: ['logo', 'clock'], clock: '24h', date: 'short', brightness: 20 };   // same as the firmware
const PREVIEW_SECONDS = 15;
const ROTATIONS = [0, 90, 180, 270];   // clockwise; the panel turns itself in these steps (firmware lib/display_logic/rotation.h)

const partsFromShow = (show) => (show === 'both' ? ['logo', 'clock'] : [show]);
// Valid parts in a fixed order, or null
function cleanParts(parts) {
  if (!Array.isArray(parts) || parts.some((p) => !STANDBY_PARTS.includes(p))) return null;
  return STANDBY_PARTS.filter((p) => parts.includes(p));
}

function standbyFrom(desired) {
  const s = desired.standby ?? {};
  return {
    parts: cleanParts(s.parts) ?? (STANDBY_SHOW.includes(s.show) ? partsFromShow(s.show) : STANDBY_DEFAULT.parts),
    clock: STANDBY_CLOCK.includes(s.clock) ? s.clock : STANDBY_DEFAULT.clock,
    date: STANDBY_DATE.includes(s.date) ? s.date : STANDBY_DEFAULT.date,
    brightness: Number.isInteger(s.brightness) ? s.brightness : STANDBY_DEFAULT.brightness,
  };
}

// Settings and device info for the send page, only asked for when it loads (details: true),
// never by its refresh every minute. Settings come from the Devices table, where the send page
// stores them (always current); pagers whose settings were never saved since this table column
// exists fall back to their twin. Wi-Fi and firmware come from the twin. Both twin parts are
// read with one small query (lib/twins.js, ~1 block instead of 8 for a getTwin).
// A twin that can't be read only leaves those parts empty, sending still works.
async function deviceDetails(deviceId, entry) {
  let row = {};
  try {
    const sql = 'SELECT properties.desired.brightness AS brightness, properties.desired.rotation AS rotation, properties.desired.standby AS standby, ' +
      'properties.reported.wifi AS wifi, properties.reported.firmware AS firmware, ' +
      `properties.reported.firmwareBuilt AS firmwareBuilt FROM devices WHERE deviceId = ${quoteId(deviceId)}`;
    row = (await queryTwins(sql))[0] ?? {};
  } catch {
    // twin not readable: defaults below
  }
  let savedStandby = null;
  try { savedStandby = entry.standby ? JSON.parse(entry.standby) : null; } catch {}
  const brightness = Number.isInteger(entry.brightness) ? entry.brightness : row.brightness;
  const rotation = Number.isInteger(entry.rotation) ? entry.rotation : row.rotation;
  return {
    brightness: Number.isInteger(brightness) ? brightness : BRIGHTNESS_DEFAULT,
    rotation: ROTATIONS.includes(rotation) ? rotation : 0,
    standby: standbyFrom({ standby: savedStandby ?? row.standby }),
    wifi: typeof row.wifi === 'string' ? row.wifi : null,
    firmware: typeof row.firmware === 'string' ? row.firmware : null,          // version (build date on old pagers)
    firmwareBuilt: typeof row.firmwareBuilt === 'string' ? row.firmwareBuilt : null,
  };
}

// Keeps a setting in the Devices table, so the send page reads it from there (see deviceDetails)
async function saveSetting(deviceId, values, context) {
  try {
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: deviceId, ...values }, 'Merge');
  } catch (err) {
    context.warn(`Setting of ${deviceId} not kept in Devices: ${err.message}`);   // the twin has it anyway
  }
}

// No send times on purpose: when a message appears stays a surprise.
// Other people's messages are only counted, never shown.
// details: also settings and device info (deviceDetails). Without, "device" only carries the
// online state, which costs nothing (identity registry).
// The pager's circle (sender = its row in Devices): its rules and its queue apply.
// [{ id, name, tag, color, type, subscribed, important }] of the device's home circle
async function channelsOf(circle, sender) {
  const subs = subsOf(sender);
  return (await activeChannelsFor(circle)).map((c) => ({ ...c, subscribed: Object.hasOwn(subs, c.id), important: Boolean(subs[c.id]?.important) }));
}

// The circles a device reads along in, [{ id, name, tag, color, since }]. "*" (every circle,
// also future ones) is one entry "Alle Circles" instead of a list that grows with every circle.
async function listensOf(sender) {
  const listen = await listenOf(sender);
  const since = await listenSince(sender);
  if (listen === ALL) return [{ id: ALL, name: 'Alle Circles', tag: '', color: '', since: since[ALL] ?? null }];
  const resting = await restingIn(sender);
  const list = [];
  for (const id of listen) {
    const c = await getCircle(id);
    if (c && !resting.has(id) && id !== circleOf(sender)) list.push({ id, name: c.name, tag: c.tag, color: c.color, since: since[id] ?? null });
  }
  return list;
}

// Secret messages in a circle (Patch 133), for the lock on the send page: { perDay, left, seats } with a
// place and colour per cable, in the order "secret.order" counts them. null: not in this circle, or it
// has too few or too many players
async function vaultFor(circle, deviceId, sender) {
  if (!circle.vaultAllowed || !CAN_WRITE.includes(sender.type || 'pager')) return null;
  const cables = vault.cables(circle, await deviceRows(), await allMemberships(), deviceId);
  if (!cables) return null;
  const sent = await sentTodayCount(deviceId, { circleId: circle.id, vault: true });
  return { perDay: circle.vaultPerDay, left: Math.max(0, circle.vaultPerDay - sent), seats: cables.seats };
}

// The circles a device may send to (lib/send-targets.js), each with this device's
// numbers there: [{ id, name, tag, color, home, waiting, sentToday, maxPerDay, maxWaiting, maxLength }]
async function targetsOf(deviceId, sender, operatorKey) {
  const home = circleOf(sender);
  const list = [];
  for (const id of await sendTargets(sender, { operatorKey })) {
    const c = await getCircle(id);
    if (!c) continue;
    const mine = (await queuedMessages(id)).filter((m) => m.from === deviceId);
    const waiting = mine.length;
    const waitingToday = mine.filter((m) => !m.vault && m.day === berlinParts().day).length;   // these count in sentToday too
    const sentToday = await sentTodayCount(deviceId, { circleId: id });
    list.push({
      id, name: c.name, tag: c.tag, color: c.color, home: id === home, waiting, waitingToday, sentToday,
      maxPerDay: c.maxPerDay, maxWaiting: c.maxWaiting, maxLength: c.maxLength, images: c.imagesAllowed, vault: await vaultFor(c, deviceId, sender),
    });
  }
  return list;
}

// This device's waiting copies in the circles it may send to (Patch 89), each with its place:
// [{ id, circleId, tag, name, color, text, sendId, position }], oldest first
async function copiesOf(deviceId, targets) {
  const list = [];
  for (const t of targets) {
    const queue = await queuedMessages(t.id);
    const ordered = predictedOrder(queue, await queueSettings(t.id), (await lastSent(t.id)).turns);
    for (const m of (ordered ?? queue)) {
      if (m.from !== deviceId || !m.sendId) continue;
      list.push({ id: m.rowKey, circleId: t.id, tag: t.tag, name: t.name, color: t.color, text: m.text, image: m.image === true, vault: m.vault === true, sendId: m.sendId, position: ordered ? ordered.indexOf(m) + 1 : null });
    }
  }
  return list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

// A device that may send into several circles (operator pager with its key, Patch 88/89, or write
// rights in other circles, Patch 91): the circles and its waiting copies; for every other device
// nothing changes. An operator key that no longer works (revoked, renewed) is reported, so the
// page can forget it.
async function addTargets(status, deviceId, sender, operatorKey) {
  const type = sender.type || 'pager';
  if (operatorKey && type === 'pager' && !operatorKeyValid(sender, operatorKey)) status.operatorKeyRejected = true;
  if (!CAN_WRITE.includes(type)) return;
  if ((await sendTargets(sender, { operatorKey })).length < 2) return;
  const targets = await targetsOf(deviceId, sender, operatorKey);
  if (targets.length < 2) return;
  status.targets = targets;
  status.copies = await copiesOf(deviceId, targets);
}

async function statusFor(deviceId, sender, { details = false, operatorKey = '' } = {}) {
  const circle = await getCircle(circleOf(sender));
  const queue = await queuedMessages(circle.id);
  const settings = await queueSettings(circle.id);
  // Place in line as it will go out; in random mode there is none
  const ordered = predictedOrder(queue, settings, (await lastSent(circle.id)).turns);
  const sentToday = await sentTodayCount(deviceId);
  // Every waiting message of this device with its place (Patch 85: until then only the first)
  const mine = (ordered ?? queue).filter((m) => m.from === deviceId)
    .map((m) => ({ id: m.rowKey, position: ordered ? ordered.indexOf(m) + 1 : null, text: m.text, ...(m.image ? { image: true } : {}), ...(m.vault ? { vault: true } : {}), ...(m.sendId ? { sendId: m.sendId } : {}) }));
  const status = {
    rules: { maxLength: circle.maxLength, maxPerDay: circle.maxPerDay, maxWaiting: circle.maxWaiting },
    sentToday,
    remainingToday: Math.max(0, circle.maxPerDay - sentToday),
    // No place in line when the circle draws by chance
    waiting: mine[0] ?? null,   // the next one (Home Assistant reads this)
    waitingList: mine,          // all of them, in the order they go out
    waitingCount: queue.filter((m) => m.from === deviceId).length,
    queueLength: queue.length,
    // Pictures (Patch 93): the add-on is on in the home circle and this device may send them
    images: circle.imagesAllowed && CAN_WRITE.includes(sender.type || 'pager'),
    device: { deviceId, connected: sender.connected ?? null },
  };
  await addTargets(status, deviceId, sender, operatorKey);
  // Tips for new functions (Patch 94); an operator pager with its key also gets the drafts.
  // Never a reason for the status to fail.
  // Only while the add-on is on in the home circle (Patch 95).
  const drafts = Boolean(operatorKey) && operatorKeyValid(sender, operatorKey);
  const tips = circle.tipsAllowed || drafts ? await tipsFor(sender, { drafts }).catch(() => null) : null;
  if (tips) status.tips = tips;
  // What the pages show differently in this circle (Patch 95)
  if (CAN_WRITE.includes(sender.type || 'pager')) {
    // join: the add-on is on at all. Whether it is allowed is up to the circle someone joins (Patch 115)
    // ui: only for an app or a send page that was open before Patch 117, else it falls back to the old look
    status.addons = { ui: true, help: circle.helpAllowed, join: (await getAddons()).join, rings: circle.ringsAllowed };
    // The vault (Patch 133): sending in the home circle, and how many wait for this device's cable
    // (null: none of its circles has it). Never a reason for the status to fail
    const missing = await missingFor({ ...sender, rowKey: deviceId }).catch(() => null);
    // An operator pager may send one where it doesn't read along, so its other circles count too
    if (missing !== null || status.targets?.some((t) => t.vault)) status.vault = { missing: missing ?? 0, themes: themes(), send: await vaultFor(circle, deviceId, sender).catch(() => null) };
    const circles = await circlesOf({ ...sender, rowKey: deviceId }).catch(() => null);
    if (circles) status.circles = circles;
    if (circle.helpAllowed) status.helpNews = sender.helpNews === true;   // an answer not seen yet (Patch 96)
    status.waitingToday = queue.filter((m) => m.from === deviceId && !m.vault && m.day === berlinParts().day).length;
  }
  if (!details) return status;
  if (sender.type === 'guest') {
    // Only sending: no settings, the page hides that tab
    Object.assign(status.device, { type: 'guest', label: sender.label ?? null, expiresAt: sender.expiresAt ?? null });
    return status;
  }
  // The home circle's countdown for the standby while it runs (Patch 74), null: none
  status.countdown = countdownOf(circle);
  // The channels the device can subscribe to, with its choice (Patch 78); the pages show the card
  // only if there are some
  status.channels = await channelsOf(circle, sender);
  status.channelsActive = status.channels.length > 0;
  if (sender.type !== 'pager') {
    // App and Home Assistant: no twin, no brightness; the standby choice stays on the phone
    status.settings = { quietFrom: RULES.quietFrom, quietUntil: RULES.quietUntil };
    if (circle.ringsAllowed) status.settings.rings = { style: planOf(sender).style };   // only the style (Patch 132)
    // Since when it is in its home circle and which circles it reads along in, each with the
    // date (Patch 72b, dates since Patch 80): the app's device info, attributes in Home Assistant
    const joinedAt = joinedAtOf(sender);
    Object.assign(status.device, { type: sender.type, circle: circle.name, joinedAt, pairedAt: joinedAt, listens: await listensOf(sender) });
    return status;
  }
  const info = await deviceDetails(deviceId, sender);
  status.settings = {
    brightness: info.brightness,
    brightnessMin: BRIGHTNESS_MIN,
    rotation: info.rotation,   // display turned by 0, 90, 180 or 270 degrees (Patch 89c)
    standby: info.standby,
    quietFrom: RULES.quietFrom,
    quietUntil: RULES.quietUntil,
  };
  // When it shows the growth rings by itself (Patch 131), and whether its firmware can
  if (circle.ringsAllowed) status.settings.rings = { ...planOf(sender), since: await audienceCircles({ ...sender, rowKey: deviceId }).then(sinceOf).catch(() => null) ?? today(), ready: ready(info.firmware) };
  Object.assign(status.device, {
    circle: circle.name,   // the home circle's name for "Geräteinfo" (Patch 83)
    // "Im Circle seit": the same source as for the app and Home Assistant (lib/joined.js)
    joinedAt: joinedAtOf(sender),
    pairedAt: joinedAtOf(sender),   // name the page used until Patch 80
    wifi: info.wifi,
    firmware: info.firmware,
    firmwareBuilt: info.firmwareBuilt,
  });
  return status;
}

// Tells the sending pager that the message is queued, so it can leave the send QR.
// Short expiry: a confirmation that arrives minutes later would only confuse.
// Failures are logged but never fail the request, the message is queued either way.
async function confirmToPager(deviceId, circleId, context) {
  try {
    const payload = JSON.stringify({ type: 'queued' });   // no time on purpose: when it appears stays a surprise
    await deliverTo([deviceId], () => payload, context, { expiresInMs: 60_000, bucket: circleId });
  } catch (err) {
    context.warn(`Confirmation to ${deviceId} failed: ${err.message}`);
  }
}

// body.device is set to the caller's device ID for every type, so the handlers below don't care
async function readSender(request, context) {
  const body = await request.json().catch(() => ({}));
  const auth = await authenticateDevice(request, body, context);
  if (!auth) {
    const forbidden = request.headers?.get?.('authorization') ? NOT_IN_CIRCLE
      : GUEST_ID.test(String(body.device ?? '')) ? GUEST_EXPIRED : FORBIDDEN;
    return { body, sender: null, forbidden };
  }
  // Guest links rest while the add-on is off for the platform or the circle (Patch 86)
  if (auth.sender.type === 'guest' && !(await getCircle(circleOf(auth.sender)))?.guestsAllowed) {
    return { body, sender: null, forbidden: GUESTS_OFF };
  }
  body.device = auth.deviceId;
  return { body, sender: auth.sender };
}

const FORBIDDEN = { status: 403, jsonBody: { error: 'Dieser Sende-Link ist ungültig. Bitte den QR-Code am Pager neu scannen.' } };
// App / Home Assistant with a token that no longer works: removed from the circle
const NOT_IN_CIRCLE = { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };
// Guest link past its time, revoked or wrong
const GUEST_EXPIRED = { status: 401, jsonBody: { error: 'Dieser Link ist abgelaufen.' } };
// Guest links turned off (operator page, Add-Ons): the link works again once they are back on
const GUESTS_OFF = { status: 403, jsonBody: { error: 'Gäste-Links sind gerade ausgeschaltet.' } };
const PAGER_ONLY = { status: 400, jsonBody: { error: 'Diese Einstellung gibt es nur für Pager.' } };

app.http('status', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'status',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    return { jsonBody: await statusFor(body.device, sender, { details: body.details === true, operatorKey: keyFrom(request) }) };
  },
});

// The secret part of a request (Patch 133): null for a normal message, { row } for lib/vault.js, or
// { problem }. Its own limit per day counts instead of the normal one
async function readSecret(body, circle, sender, text) {
  if (body.secret === undefined) return null;
  const refuse = (status, error) => ({ problem: { status, error } });
  if (!CAN_WRITE.includes(sender.type || 'pager')) return refuse(403, 'Geheime Nachrichten senden können nur Pager und App.');
  if (!circle.vaultAllowed) return refuse(403, 'Geheime Nachrichten sind in diesem Circle nicht eingeschaltet.');
  if (body.image !== undefined) return refuse(400, 'Geheim geht nur mit Text.');
  if (await sentTodayCount(body.device, { circleId: circle.id, vault: true }) >= circle.vaultPerDay) {
    return refuse(429, 'Heute geht keine geheime Nachricht mehr. Morgen wieder.');
  }
  const { row, error, status } = vault.buildVault({
    circle: await getCircle(circle.id, { fresh: true }), text, secret: body.secret, from: body.device,
    devices: await deviceRows(), memberships: await allMemberships({ fresh: true }),
  });
  return error ? refuse(status, error) : { row };
}

// What a request wants to send into a circle: { text } or { text: "Bild", bytes } (a picture), or
// { problem: { status, error } }
function readContent(body, circle, sender) {
  if (body.image === undefined) {
    const { text, error } = checkText(body.text, { maxLength: circle.maxLength });
    return error ? { problem: { status: 400, error } } : { text };
  }
  if (!CAN_WRITE.includes(sender.type || 'pager')) return { problem: { status: 403, error: 'Bilder senden können nur Pager und App.' } };
  if (!circle.imagesAllowed) return { problem: { status: 403, error: 'Bilder sind in diesem Circle nicht eingeschaltet.' } };
  const { bytes, error } = readImage(body.image);
  return error ? { problem: { status: 400, error } } : { text: LABEL, bytes };
}

app.http('send', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'send',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (body.circles !== undefined) return sendCopies(request, body, sender, context);

    const circle = await getCircle(circleOf(sender));
    // Paused by the operator: nothing goes out, so nothing new comes in either
    if (circle.status === 'paused') return { status: 403, jsonBody: { error: 'Dieser Circle ist pausiert.' } };
    const { text, bytes, problem } = readContent(body, circle, sender);
    if (problem) return { status: problem.status, jsonBody: { error: problem.error } };

    const status = await statusFor(body.device, sender);
    if (status.waitingCount >= circle.maxWaiting) {
      return { status: 429, jsonBody: { error: 'Deine letzte Nachricht wartet noch. Danach kannst du wieder senden.', status } };
    }
    const secret = await readSecret(body, circle, sender, text);
    if (secret?.problem) return { status: secret.problem.status, jsonBody: { error: secret.problem.error, status } };
    if (!secret && status.remainingToday <= 0) {
      return { status: 429, jsonBody: { error: `Du hast heute schon ${circle.maxPerDay} Nachrichten gesendet.`, status } };
    }

    const now = new Date();
    const rowKey = `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;   // sorted by arrival
    if (bytes) await saveImage(circle.id, rowKey, bytes);
    if (secret) await vault.saveVault(circle.id, rowKey, secret.row);
    await createMessage({
      rowKey,
      from: body.device,
      circleId: circle.id,
      text: secret ? vault.LABEL : text,
      ...(bytes ? { image: true } : {}),
      ...(secret ? { vault: true } : {}),
      status: 'queued',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
      // Guests: marked in queue and history, with the name the operator gave the link
      ...(sender.type === 'guest' ? { source: 'guest', guestLabel: sender.label ?? '' } : {}),
    });

    context.log(`Queued ${bytes ? 'picture' : secret ? 'secret message' : 'message'} from ${body.device}`);
    const after = await statusFor(body.device, sender);
    if (sender.type === 'pager') await confirmToPager(body.device, circle.id, context);
    return { status: 202, jsonBody: { ok: true, status: after } };
  },
});

// POST /api/send with "circles" (Patch 88): one copy per chosen circle, all or nothing. Which
// circles a device may choose: lib/send-targets.js (write rights, or an operator pager's key); the
// home circle is only in when chosen. Each copy is a normal member message of its circle (queue,
// rules, its daily limit and waiting limit), with a shared sendId so a device gets it only once.
async function sendCopies(request, body, sender, context) {
  const chosen = body.circles;
  if (!Array.isArray(chosen) || !chosen.length || chosen.some((id) => typeof id !== 'string') || new Set(chosen).size !== chosen.length) {
    return { status: 400, jsonBody: { error: 'Bitte mindestens einen Circle wählen.' } };
  }
  if (!CAN_WRITE.includes(sender.type || 'pager')) return { status: 403, jsonBody: { error: 'In andere Circles senden können nur Pager und App.' } };
  const allowed = new Set(await sendTargets(sender, { operatorKey: keyFrom(request), fresh: true }));
  if (chosen.some((id) => !allowed.has(id))) {
    // An operator pager whose key no longer works learns it here, the page then forgets the key.
    // The status brings the circles it may still choose (a right was taken away meanwhile)
    const rejected = isOperatorPager(sender) && keyFrom(request) && !operatorKeyValid(sender, keyFrom(request));
    return { status: 403, jsonBody: { error: 'In diesen Circle darfst du nicht senden.', status: await statusFor(body.device, sender, { operatorKey: keyFrom(request) }), ...(rejected ? { operatorKeyRejected: true } : {}) } };
  }
  if (body.secret !== undefined && chosen.length > 1) return { status: 400, jsonBody: { error: 'Eine geheime Nachricht geht nur in einen Circle.' } };
  // Check every circle first: if one says no, nothing is queued
  const copies = [];
  for (const id of chosen) {
    const circle = await getCircle(id);
    const label = circle?.tag || circle?.name || id;
    if (!circle || circle.status === 'paused') return { status: 403, jsonBody: { error: `${label} ist pausiert.`, circleId: id } };
    const { text, bytes, problem } = readContent(body, circle, sender);
    if (problem) return { status: problem.status, jsonBody: { error: `${label}: ${problem.error}`, circleId: id } };
    const waiting = (await queuedMessages(id)).filter((m) => m.from === body.device).length;
    if (waiting >= circle.maxWaiting) {
      return { status: 429, jsonBody: { error: `In ${label} wartet deine letzte Nachricht noch.`, circleId: id } };
    }
    const secret = await readSecret(body, circle, sender, text);
    if (secret?.problem) return { status: secret.problem.status, jsonBody: { error: secret.problem.error, circleId: id } };
    const sentToday = await sentTodayCount(body.device, { circleId: id });
    if (!secret && sentToday >= circle.maxPerDay) {
      return { status: 429, jsonBody: { error: `In ${label} hast du heute schon ${sentToday} von ${circle.maxPerDay}.`, circleId: id } };
    }
    copies.push({ circle, text, bytes, secret });
  }

  const now = new Date();
  const sendId = newSendId();
  await createSendState(sendId, chosen, now);
  for (const { circle, text, bytes, secret } of copies) {
    const rowKey = `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;
    if (bytes) await saveImage(circle.id, rowKey, bytes);
    if (secret) await vault.saveVault(circle.id, rowKey, secret.row);
    await createMessage({
      rowKey,
      from: body.device,
      circleId: circle.id,
      text: secret ? vault.LABEL : text,
      ...(bytes ? { image: true } : {}),
      ...(secret ? { vault: true } : {}),
      status: 'queued',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
      sendId,
    });
  }
  context.log(`Queued message from ${body.device} as ${copies.length} copies (${sendId})`);
  if (sender.type === 'pager') await confirmToPager(body.device, circleOf(sender), context);
  const status = await statusFor(body.device, sender, { operatorKey: keyFrom(request) });
  return { status: 202, jsonBody: { ok: true, sendId, circles: chosen, status } };
}

// POST /api/withdraw { sendId } (Patch 89): the device takes back every copy of one send that is
// still waiting, in every circle; copies already sent stay. Only its own messages.
app.http('withdraw', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'withdraw',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    const single = typeof body.id === 'string' && /^\d{13}-[\w-]{1,40}$/.test(body.id);
    if (!single && (typeof body.sendId !== 'string' || !/^[0-9a-f]{12}$/.test(body.sendId))) {
      return { status: 400, jsonBody: { error: 'Diese Nachricht gibt es nicht.' } };
    }
    const waiting = (await listMessages({ from: body.device, status: WAITING }))
      .filter((m) => (single ? m.rowKey === body.id && (!body.circleId || circleOf(m) === body.circleId) : m.sendId === body.sendId));
    let withdrawn = 0;
    for (const m of waiting) {
      try {
        await updateMessage(m, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: 'sender' }, { etag: m.etag });
        withdrawn++;
      } catch (err) {
        if (err.statusCode !== 412) throw err;   // the timer is delivering it right now: it goes out
      }
    }
    context.log(`${body.device} withdrew ${withdrawn} ${single ? `message ${body.id}` : `copies of ${body.sendId}`}`);
    const status = await statusFor(body.device, sender, { operatorKey: keyFrom(request) });
    return { jsonBody: { ok: true, withdrawn, status } };
  },
});

// The device's channel subscriptions (Patch 78): which of the channels its circle has turned on
// it gets, and which of them are important (lib/channel-subs.js). Every device type but guests;
// stored in Devices only, the backend decides (nothing goes to the pager). Only the channels
// named in the body change. Home Assistant up to 0.3.0 still sends "priority": accepted, no effect.
app.http('settings', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'settings',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (sender.type === 'guest') return { status: 400, jsonBody: { error: 'Diese Einstellung gibt es für Gäste nicht.' } };
    if (body.tipsSeen !== undefined) {
      if (!(await markSeen(body.device, sender, body.tipsSeen))) return { status: 400, jsonBody: { error: 'Diese Tipps gibt es nicht.' } };
      if (body.channels === undefined) return { jsonBody: { ok: true } };
    }
    const choice = body.channels;
    if (choice === undefined && body.priority !== undefined) return { jsonBody: { ok: true } };
    if (!choice || typeof choice !== 'object' || Array.isArray(choice) || !Object.keys(choice).length) {
      return { status: 400, jsonBody: { error: 'Keine Kanäle angegeben.' } };
    }
    const circle = await getCircle(circleOf(sender));
    const active = new Set((await activeChannelsFor(circle)).map((c) => c.id));
    let subs = subsOf(sender);
    for (const [id, v] of Object.entries(choice)) {
      if (!active.has(id)) return { status: 400, jsonBody: { error: 'Diesen Kanal gibt es in eurem Circle nicht.' } };
      if (!v || typeof v !== 'object' || typeof v.subscribed !== 'boolean' || (v.important !== undefined && typeof v.important !== 'boolean')) {
        return { status: 400, jsonBody: { error: 'Ungültige Auswahl für den Kanal.' } };
      }
      subs = withChoice(subs, id, v);
    }
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: body.device, channelSubs: JSON.stringify(subs) }, 'Merge');
    context.log(`Channels of ${body.device}: ${Object.entries(subs).map(([id, v]) => id + (v.important ? '!' : '')).join(', ') || 'none'}`);
    return { jsonBody: { ok: true, channels: await channelsOf(circle, { ...sender, channelSubs: JSON.stringify(subs) }) } };
  },
});

// Writes the brightness into the device twin. The pager gets it within a second if it is
// online, otherwise on its next connect, and keeps it in flash.
app.http('brightness', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'brightness',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (sender.type !== 'pager') return PAGER_ONLY;
    const percent = Number(body.percent);
    if (!Number.isInteger(percent) || percent < BRIGHTNESS_MIN || percent > 100) {
      return { status: 400, jsonBody: { error: `Helligkeit zwischen ${BRIGHTNESS_MIN} und 100 %.` } };
    }
    try {
      await registry.updateTwin(body.device, { properties: { desired: { brightness: percent } } }, '*');
    } catch (err) {
      context.warn(`Brightness for ${body.device} not saved: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Helligkeit konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.' } };
    }
    await saveSetting(body.device, { brightness: percent }, context);
    context.log(`Brightness of ${body.device} set to ${percent} %`);
    return { jsonBody: { ok: true, brightness: percent } };
  },
});

// Turns the pager's display (Patch 89c): for a display mounted the wrong way round or sideways.
// Pagers before firmware v0.8.1 ignore it.
app.http('rotation', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'rotation',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (sender.type !== 'pager') return PAGER_ONLY;
    const degrees = Number(body.degrees);
    if (!ROTATIONS.includes(degrees)) return { status: 400, jsonBody: { error: 'Drehung nur in 90°-Schritten: 0, 90, 180 oder 270.' } };
    try {
      await registry.updateTwin(body.device, { properties: { desired: { rotation: degrees } } }, '*');
    } catch (err) {
      context.warn(`Rotation for ${body.device} not saved: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Drehung konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.' } };
    }
    await saveSetting(body.device, { rotation: degrees }, context);
    context.log(`Rotation of ${body.device} set to ${degrees} degrees`);
    return { jsonBody: { ok: true, rotation: degrees } };
  },
});

// Writes the standby choice into the device twin, together with the current quiet hours, so a
// pager that hasn't had them yet (paired before the standby existed) gets them right away.
app.http('standby', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'standby',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (sender.type !== 'pager') return PAGER_ONLY;
    const brightness = Number(body.brightness);
    // A page loaded before this version still sends "show" and no date
    const parts = body.parts !== undefined ? cleanParts(body.parts)
      : STANDBY_SHOW.includes(body.show) ? partsFromShow(body.show) : null;
    const date = body.date ?? STANDBY_DEFAULT.date;
    if (!parts || !STANDBY_CLOCK.includes(body.clock) || !STANDBY_DATE.includes(date) ||
        !Number.isInteger(brightness) || brightness < BRIGHTNESS_MIN || brightness > 100) {
      return { status: 400, jsonBody: { error: 'Ungültige Auswahl für die Nachtruhe.' } };
    }
    // "show" (logo/clock/both) was only for firmware before v0.4.3: written as null, it leaves the twin
    const standby = { parts, show: null, clock: body.clock, date, brightness };
    try {
      await registry.updateTwin(body.device, { properties: { desired: { standby, quiet: quietTwin() } } }, '*');
    } catch (err) {
      context.warn(`Standby for ${body.device} not saved: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.' } };
    }
    await saveSetting(body.device, { standby: JSON.stringify({ parts, clock: body.clock, date, brightness }) }, context);
    context.log(`Standby of ${body.device} set to [${parts.join(', ')}] / ${standby.clock} / ${standby.date} / ${standby.brightness} %`);
    return { jsonBody: { ok: true, standby: { parts, clock: standby.clock, date, brightness } } };
  },
});

// Shows the standby on this pager for a few seconds, with the choice already saved in the twin,
// also outside the quiet hours. Only a control message: nothing is stored, and a pager that
// doesn't get it within a short time never shows it (a late preview would only confuse).
// Pagers with firmware before the preview ignore it.
app.http('standbyPreview', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'standby/preview',
  handler: async (request, context) => {
    const { body, sender, forbidden } = await readSender(request, context);
    if (!sender) return forbidden;
    if (sender.type !== 'pager') return PAGER_ONLY;
    if (!sender.connected) {
      return { status: 409, jsonBody: { error: 'Dein Pager ist gerade offline.' } };
    }
    try {
      const payload = JSON.stringify({ type: 'standby-preview', seconds: PREVIEW_SECONDS });
      const { delivered } = await deliverTo([body.device], () => payload, context, { expiresInMs: 20_000, bucket: circleOf(sender) });
      if (!delivered) throw new Error('not delivered');
    } catch (err) {
      context.warn(`Standby preview for ${body.device} failed: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Vorschau konnte nicht gesendet werden. Bitte gleich nochmal versuchen.' } };
    }
    context.log(`Standby preview on ${body.device}`);
    return { jsonBody: { ok: true, seconds: PREVIEW_SECONDS } };
  },
});
