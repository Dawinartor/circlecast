// Delivers messages to the devices of a circle. The one place that decides per device type how a
// message gets there:
//   pager  IoT Hub: cloud-to-device message (shown at once) and desired property "lastMessage"
//          in the twin (for pagers that were off longer than IoT Hub keeps the message).
//          With TWIN_ONLY=true pagers from firmware v0.6.0 on get it only through the twin
//          (they handle the twin change live): half the IoT Hub units (measured with Patch 62).
//   app    Web Push (lib/push.js), not through IoT Hub; the app also fetches it when opened
//          Since Patch 92 a pager's send page may ask for the same notifications (its push
//          subscription on the pager's row): a push to such a pager once it got the message, like
//          the app's (pushPagers); not counted as delivered, the pager itself is.
//   ha     a nudge in its device twin (desired "nudge", Patch 80): Home Assistant keeps an MQTT
//          connection to IoT Hub and fetches GET /api/device/latest right when it changes, like
//          the app after a push it gets every message at once (no priority, no held messages).
//          Home Assistant not linked yet (integration before 0.5.0) still asks every minute.
// Devices that read along in other circles (lib/memberships.js) get those circles' messages as
// listeners: pagers marked with the circle's tag and colour, apps with the circle in the push,
// Home Assistant gets the nudge. Listeners are not counted in "delivered x/y".
// Pagers only get a message that may replace the one on their display (lib/priority.js, Patch 75):
// one of a lower rank within the protection time is held back and delivered by dispatch later
// (deliverHeld), counted as "held" on the message.
const { Message } = require('azure-iothub/dist/common-core/message');
const { table, registry, iotClient } = require('./clients');
const { queryTwins, cached } = require('./twins');
const { circleOf, getCircle } = require('./circles');
const iotUsage = require('./iot-usage');
const { mapLimit } = require('./concurrency');
const { saveLatest, changeLatest, saveChannelLatest } = require('./latest');
const { allMemberships, listenersFor } = require('./memberships');
const push = require('./push');
const { decide, rankOf, hold, markShown, heldUntil } = require('./priority');
const { isSubscribed } = require('./channel-subs');
const { twinMessage } = require('./twin-message');
const { getMessage, updateMessage } = require('./messages');
const { isLinkedHa } = require('./devices');
const { servedOf, markServed } = require('./send-targets');
const { PUSH_TEXT } = require('./images');
const { contentOf, openVault } = require('./vault');

const TWIN_ONLY_FROM = '0.6.0';   // first firmware that shows "lastMessage" from a live twin change
const PARALLEL = 10;              // deliveries at the same time (IoT Hub, twins, Web Push)
const ALL_CIRCLES = '*';
const INSTANT_SECONDS = 180;      // how long an instant announcement stays on the pagers

const typeOf = (device) => device.type || 'pager';
const isPager = (device) => typeOf(device) === 'pager';
const twinOnlyEnabled = () => process.env.TWIN_ONLY === 'true';

// true if version (e.g. "v0.6.1") is at least min ("0.6.0"); unknown versions are not
function versionAtLeast(version, min) {
  const parse = (v) => String(v ?? '').match(/^v?(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const a = parse(version);
  const b = parse(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// Firmware per pager from one projection query, kept 10 minutes (only read with TWIN_ONLY on)
const firmwareVersions = cached(10 * 60_000, async () => {
  const rows = await queryTwins('SELECT deviceId, properties.reported.firmware AS firmware FROM devices');
  return new Map(rows.map((r) => [r.deviceId, r.firmware]));
});

// payloadFor(deviceId) returns the JSON payload for that pager.
// expiresInMs: IoT Hub drops the message for pagers that stay offline longer than this.
// bucket: circle the IoT Hub units are counted for (lib/iot-usage.js), default "system".
// Returns { delivered, recipients, deliveredIds }.
async function deliverTo(deviceIds, payloadFor, context, { expiresInMs, bucket } = {}) {
  const deliveredIds = new Set();
  if (!deviceIds.length) return { delivered: 0, recipients: 0, deliveredIds };
  const client = iotClient();
  await client.open();
  let units = 0;
  try {
    // A few at a time on the one connection: one after the other, a few hundred pagers would
    // take most of the minute until the next dispatch run
    await mapLimit(deviceIds, PARALLEL, async (deviceId) => {
      const payload = payloadFor(deviceId);
      const message = new Message(payload);
      // Must be a number (ms since epoch): the AMQP encoder throws on a Date object,
      // and the error gets lost inside the SDK, so the send would never finish
      if (expiresInMs) message.expiryTimeUtc = Date.now() + expiresInMs;
      try {
        await client.send(deviceId, message);
        deliveredIds.add(deviceId);
        units += iotUsage.unitsFor(Buffer.byteLength(payload));
      } catch (err) {
        context.warn(`Not delivered to ${deviceId}: ${err.message}`);
      }
    });
  } finally {
    await client.close();
  }
  await iotUsage.count(bucket, units, context);
  return { delivered: deliveredIds.size, recipients: deviceIds.length, deliveredIds };
}

// All device rows (Devices table)
async function deviceRows() {
  const devices = await table('Devices');
  const rows = [];
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) rows.push(d);
  return rows;
}

// IDs of every paired pager (all circles), e.g. for the twin cleanup
async function pairedDeviceIds() {
  return (await deviceRows()).filter(isPager).map((d) => d.rowKey);
}

// Who gets a circle's messages: its own devices (members) and the devices of other circles that
// read along (listeners, lib/memberships.js: any type but guests). circleId "*" = every device,
// no listeners. devices: the Devices rows if already read (dispatch reads them once per run).
async function recipientsFor(circleId, { devices } = {}) {
  const rows = devices ?? (await deviceRows());
  if (circleId === ALL_CIRCLES) return { members: rows.filter((d) => d.type !== 'guest'), listeners: [] };
  return {
    members: rows.filter((d) => circleOf(d) === circleId && d.type !== 'guest'),
    // Read fresh: a circle that has just become private counts at once
    listeners: listenersFor((await getCircle(circleId, { fresh: true })) ?? { id: circleId }, rows, await allMemberships()),
  };
}

// Keeps the newest circle message in each pager's device twin (desired property "lastMessage").
// Cloud-to-device messages expire in IoT Hub after a while; the twin does not. A pager reads
// its twin on every connect, so it also gets the message after being switched off for days.
// messageFor(deviceId) returns the message object for that pager (null removes it).
// Returns the number stored; storedIds has the pagers that got it.
async function storeLastMessage(deviceIds, messageFor, context, { bucket, storedIds = new Set() } = {}) {
  let units = 0;
  await mapLimit(deviceIds, PARALLEL, async (deviceId) => {
    try {
      const patch = { properties: { desired: { lastMessage: twinMessage(messageFor(deviceId)) } } };
      await registry.updateTwin(deviceId, patch, '*');
      storedIds.add(deviceId);
      units += iotUsage.unitsFor(Buffer.byteLength(JSON.stringify(patch)));
    } catch (err) {
      context.warn(`Twin not updated for ${deviceId}: ${err.message}`);
    }
  });
  await iotUsage.count(bucket, units, context);
  return storedIds.size;
}

// Pagers that get circle messages only through the twin (TWIN_ONLY and firmware >= v0.6.0)
async function twinOnlyPagers(pagerIds, context) {
  if (!twinOnlyEnabled() || !pagerIds.length) return new Set();
  try {
    const versions = await firmwareVersions();
    return new Set(pagerIds.filter((id) => versionAtLeast(versions.get(id), TWIN_ONLY_FROM)));
  } catch (err) {
    context.warn(`Firmware versions not readable, sending C2D to all pagers: ${err.message}`);
    return new Set();
  }
}

// App devices get a Web Push notification. payloadFor(deviceId) gives what the app shows.
// A subscription the push service no longer knows is deleted. Returns the IDs that got it.
async function deliverApps(apps, payloadFor, context, { ttlSeconds } = {}) {
  const reached = new Set();
  if (!apps.length || !push.configured()) return reached;
  const devices = await table('Devices');
  await mapLimit(apps, PARALLEL, async (d) => {
    let subscription = null;
    try { subscription = d.push ? JSON.parse(d.push) : null; } catch {}
    if (!subscription) return;
    const result = await push.send(subscription, payloadFor(d.rowKey), { ttlSeconds }, context);
    if (result === 'ok') reached.add(d.rowKey);
    if (result === 'gone') {
      await devices.updateEntity({ partitionKey: 'device', rowKey: d.rowKey, push: '' }, 'Merge')
        .catch((err) => context.warn(`Old push subscription of ${d.rowKey} not removed: ${err.message}`));
    }
  });
  return reached;
}

// Pagers whose send page asked for notifications (Patch 92): those of these rows that got the
// message now (reached) and have a push subscription. Same payload as for the app.
async function pushPagers(rows, reached, payloadFor, context, opts) {
  return deliverApps(rows.filter((d) => isPager(d) && d.push && reached.has(d.rowKey)), payloadFor, context, opts);
}

// Home Assistant linked to IoT Hub (Patch 80): a new value in the desired property "nudge" of
// its twin. Home Assistant hears it at once over MQTT and asks GET /api/device/latest (which has
// the message, the announcement and what it missed). A string, so a twin patch replaces it whole.
// rows: Devices rows (others than linked Home Assistant are skipped). Returns the IDs reached.
async function nudgeHa(rows, context, { bucket } = {}) {
  const reached = new Set();
  const ha = rows.filter(isLinkedHa);
  if (!ha.length) return reached;
  const nudge = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const patch = { properties: { desired: { nudge } } };
  await mapLimit(ha, PARALLEL, async (d) => {
    try {
      await registry.updateTwin(d.rowKey, patch, '*');
      reached.add(d.rowKey);
    } catch (err) {
      context.warn(`Home Assistant ${d.rowKey} not nudged: ${err.message}`);
    }
  });
  await iotUsage.count(bucket, reached.size * iotUsage.unitsFor(Buffer.byteLength(JSON.stringify(patch))), context);
  return reached;
}

// Priority (lib/priority.js): which of these pager rows get the message now. Held ones go into
// their device's held place, dropped ones get nothing. Returns { deliver, held, dropped } (rows).
async function applyPriority(pagerRows, msg, context, now = Date.now()) {
  const out = { deliver: [], held: [], dropped: [] };
  for (const d of pagerRows) {
    const decision = decide(d, msg, now);
    out[decision === 'deliver' ? 'deliver' : decision === 'hold' ? 'held' : 'dropped'].push(d);
  }
  await mapLimit(out.held, PARALLEL, (d) => hold(d.rowKey, msg, rankOf(msg, d), context));
  return out;
}

// After a delivery: the protection time of the message on each pager it reached
async function protect(rows, msg, context, now = Date.now()) {
  await mapLimit(rows, PARALLEL, (d) => markShown(d.rowKey, rankOf(msg, d), context, now));
}

// A circle message to these pagers: cloud-to-device message (unless twin-only) and the twin.
// Returns { reached: Set of pager IDs, twins, twinOnly }.
async function sendToPagers(ids, messageFor, context, bucket) {
  const twinOnly = await twinOnlyPagers(ids, context);
  const viaC2D = ids.filter((p) => !twinOnly.has(p));
  const { deliveredIds } = await deliverTo(viaC2D, (deviceId) => JSON.stringify(messageFor(deviceId)), context, { bucket });
  // Also in the device twin: for every pager, for those with twin-only it is the delivery itself
  const storedIds = new Set();
  const twins = await storeLastMessage(ids, messageFor, context, { bucket, storedIds });
  const reached = new Set(ids.filter((p) => (twinOnly.has(p) ? storedIds.has(p) : deliveredIds.has(p))));
  // Which message its display shows now, for the changes of a secret one (sendVaultUpdate)
  const devices = await table('Devices');
  await mapLimit([...reached], PARALLEL, (deviceId) => devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, shownKey: messageFor(deviceId).id }, 'Merge')
    .catch((err) => context.warn(`Message shown on ${deviceId} not kept: ${err.message}`)));
  return { reached, twins, twinOnly: twinOnly.size };
}

// Sends a circle message from the queue to the devices of its circle and to the listeners.
// Used by the timer and by the admin's "send now". devices: the Devices rows if already read.
// delivered/recipients count only the circle's own pagers and apps, not listeners or Home Assistant.
// reachedIds: every device the message was meant for (members and listeners), for dispatch's
// "one message per device and run".
async function sendCircleMessage(msg, context, { devices } = {}) {
  const circleId = circleOf(msg);
  const circle = (await getCircle(circleId)) ?? { name: circleId, tag: '', color: '' };
  // "own" marks the message on the sender's pager, "id" lets the pager recognize a message it already shows.
  // The id starts with the send time, not the time the message was written: the pager ignores a message
  // whose id is older than the one it shows (late redelivery), and since messages can be moved, released
  // after being put aside or sent right away, the order of writing is no longer the order of sending.
  // The pager also counts the retention period from it, so a message put aside for weeks doesn't expire on arrival.
  const now = Date.now();
  const id = `${now}-${msg.rowKey}`;
  if (msg.vault) await openVault(circleId, msg.rowKey, now);   // its 24 hours start (Patch 133)
  const content = await contentOf(msg, circleId);   // a picture: its reference (Patch 93), a secret message: noise
  const all = await recipientsFor(circleId, { devices });
  // One copy of a message into several circles (Patch 88): a device that already got another
  // copy (in, or reading along in, several of the circles) gets nothing from this one
  const skip = msg.sendId ? await servedOf(msg.sendId) : new Set();
  const members = all.members.filter((d) => !skip.has(d.rowKey));
  const listeners = all.listeners.filter((d) => !skip.has(d.rowKey));
  const listenerIds = new Set(listeners.map((d) => d.rowKey));
  // No sender name: the pager only marks its own messages (dot on top). Listeners also learn the circle.
  const messageFor = (deviceId) => ({
    id,
    ...content,
    own: deviceId === msg.from,
    ...(listenerIds.has(deviceId) ? { circle: { tag: circle.tag, color: circle.color } } : {}),
  });

  const memberPagers = members.filter(isPager).map((d) => d.rowKey);
  const memberIds = new Set(memberPagers);
  // Only pagers whose display this message may take now (Patch 75); the others hold it or drop it
  const { deliver, held, dropped } = await applyPriority([...members, ...listeners].filter(isPager), msg, context, now);
  const pagers = deliver.map((d) => d.rowKey);
  const { reached: reachedPagers, twins, twinOnly } = await sendToPagers(pagers, messageFor, context, circleId);
  await protect(deliver.filter((d) => reachedPagers.has(d.rowKey)), msg, context, now);

  // Apps: a push; for listeners with the circle's name (title "CircleCast · <tag>")
  const memberApps = members.filter((d) => typeOf(d) === 'app');
  const apps = [...memberApps, ...listeners.filter((d) => typeOf(d) === 'app')];
  const pushFor = (deviceId) => ({
    type: 'message', ...appCircle(messageFor(deviceId), circle, listenerIds.has(deviceId)), ...(msg.image ? { text: PUSH_TEXT } : {}),
    ...(msg.vault ? { text: msg.text, vault: { state: 'open' } } : {}),   // only that there is one
  });
  const appsReached = await deliverApps(apps, pushFor, context);
  await pushPagers(deliver, reachedPagers, pushFor, context);

  // The circle's newest message for app and Home Assistant (GET /api/device/latest), then the
  // nudge so Home Assistant fetches it (after saving, or it would find the one before)
  await saveLatest(circleId, { rowKey: msg.rowKey, text: content.vault ? content.text : msg.text, from: msg.from, image: msg.image === true, vault: content.vault }, context);
  const memberHa = members.filter(isLinkedHa);
  const haReached = await nudgeHa([...members, ...listeners], context, { bucket: circleId });

  const delivered = memberPagers.filter((p) => reachedPagers.has(p)).length + memberApps.filter((d) => appsReached.has(d.rowKey)).length
    + memberHa.filter((d) => haReached.has(d.rowKey)).length;
  if (msg.sendId) await markServed(msg.sendId, [...members, ...listeners].map((d) => d.rowKey), context);
  return {
    delivered, recipients: memberPagers.length + memberApps.length + memberHa.length, twins, twinOnly, listeners: listenerIds.size,
    held: held.filter((d) => memberIds.has(d.rowKey)).length,       // own pagers that get it later
    heldUntil: heldUntil(held.filter((d) => memberIds.has(d.rowKey))),
    dropped: dropped.filter((d) => memberIds.has(d.rowKey)).length,
    reachedIds: [...members, ...listeners].map((d) => d.rowKey),
  };
}

// The app also gets the circle's name for a listener's push
const appCircle = (payload, circle, listener) => (listener ? { ...payload, circle: { name: circle.name, tag: circle.tag, color: circle.color } } : payload);

// Sends a payload to the pagers of a circle (circleId "*" = all circles) and to its listeners,
// e.g. an instant announcement. appPayload: also a push to the circle's apps (what they show),
// listeners' apps with the circle. delivered/recipients count only the circle's own pagers and apps.
// msg: the message ({ rowKey, kind, by, circleId }) for the priority on the pagers (Patch 75):
// pagers within a higher protection hold it, dispatch delivers it later (deliverHeld).
// With appPayload also a nudge to linked Home Assistant (Patch 80): keep the announcement in
// State "announce-<circleId>" before calling this, so Home Assistant finds it.
async function deliverToAll(payloadFor, context, { circleId, expiresInMs, appPayload, msg } = {}) {
  const { members, listeners } = await recipientsFor(circleId);
  const own = members.filter(isPager).map((d) => d.rowKey);
  const ownIds = new Set(own);
  const listenerIds = new Set(listeners.map((d) => d.rowKey));
  const now = Date.now();
  const pagerRows = [...members, ...listeners].filter(isPager);
  const { deliver, held } = msg ? await applyPriority(pagerRows, msg, context, now) : { deliver: pagerRows, held: [] };
  const ids = deliver.map((d) => d.rowKey);
  const bucket = circleId === ALL_CIRCLES ? iotUsage.SYSTEM : circleId;
  // Listeners also learn the circle, like with queued messages: tag and colour
  const circle = listenerIds.size ? (await getCircle(circleId)) ?? { name: circleId, tag: '', color: '' } : null;
  const payload = (deviceId) => {
    const p = payloadFor(deviceId);
    if (!listenerIds.has(deviceId)) return p;
    try { return JSON.stringify({ ...JSON.parse(p), circle: { tag: circle.tag, color: circle.color } }); } catch { return p; }
  };
  const { deliveredIds } = await deliverTo(ids, payload, context, { expiresInMs, bucket });
  if (msg) await protect(deliver.filter((d) => deliveredIds.has(d.rowKey)), msg, context, now);
  const memberApps = appPayload ? members.filter((d) => typeOf(d) === 'app') : [];
  const apps = appPayload ? [...memberApps, ...listeners.filter((d) => typeOf(d) === 'app')] : [];
  const ttlSeconds = expiresInMs ? Math.ceil(expiresInMs / 1000) : undefined;
  const pushFor = (deviceId) => appCircle(appPayload, circle, listenerIds.has(deviceId));
  const appsReached = await deliverApps(apps, pushFor, context, { ttlSeconds });
  if (appPayload) await pushPagers(deliver, deliveredIds, pushFor, context, { ttlSeconds });
  // Home Assistant fetches it (the caller keeps it in State "announce-<circleId>" before this)
  const memberHa = appPayload ? members.filter(isLinkedHa) : [];
  const haReached = appPayload ? await nudgeHa([...members, ...listeners], context, { bucket }) : new Set();
  return {
    delivered: own.filter((p) => deliveredIds.has(p)).length + memberApps.filter((d) => appsReached.has(d.rowKey)).length
      + memberHa.filter((d) => haReached.has(d.rowKey)).length,
    recipients: own.length + memberApps.length + memberHa.length,
    held: held.filter((d) => ownIds.has(d.rowKey)).length,
    heldUntil: heldUntil(held.filter((d) => ownIds.has(d.rowKey))),
  };
}

// The marks of a channel message for a pager: "channel" for firmware v0.8.0 on (feed symbol, no
// ring), "circle" for older firmware, which ignores "channel" (Patch 79)
const channelMarks = (ch) => ({ circle: { tag: ch.tag || '', color: ch.color || '' }, channel: { tag: ch.tag || '', color: ch.color || '', type: ch.type || 'manual' } });

// The circle's own devices that subscribed to the channel (Patch 78)
const subscribersOf = (rows, circleId, channelId) => rows.filter((d) => circleOf(d) === circleId && d.type !== 'guest' && isSubscribed(d, channelId));

// A channel message (Patch 76) to the circle's own devices that subscribed to the channel
// (Patch 78): no listeners, no guests. Pagers get "channel" { tag, color, type } and show the
// feed symbol before the tag (firmware v0.8.0, Patch 79); older ones read "circle" and show it
// like another circle's message. The app gets the channel in the push.
// msg: its Messages row (source "channel", channelId, channelTag, ...).
// Returns { delivered, recipients, held, dropped, twins, reachedIds }.
async function sendChannelMessage(msg, channel, context, { devices } = {}) {
  const circleId = circleOf(msg);
  const rows = devices ?? (await deviceRows());
  const members = subscribersOf(rows, circleId, channel.id);
  const now = Date.now();
  const id = `${now}-${msg.rowKey}`;
  const mark = { tag: channel.tag, color: channel.color };
  const message = { id, text: msg.text, own: false, ...channelMarks(channel) };
  const { deliver, held, dropped } = await applyPriority(members.filter(isPager), msg, context, now);
  const { reached, twins } = await sendToPagers(deliver.map((d) => d.rowKey), () => message, context, circleId);
  await protect(deliver.filter((d) => reached.has(d.rowKey)), msg, context, now);
  const apps = members.filter((d) => typeOf(d) === 'app');
  const channelInfo = { id: channel.id, name: channel.name, ...mark };
  const pushFor = () => ({ type: 'message', id, text: msg.text, own: false, circle: { name: channel.name, ...mark }, channel: channelInfo });
  const appsReached = await deliverApps(apps, pushFor, context);
  await pushPagers(deliver, reached, pushFor, context);
  await saveChannelLatest(circleId, {
    messageKey: msg.rowKey, text: msg.text, sentAt: new Date(now).toISOString(),
    channelId: channel.id, channelName: channel.name, channelTag: channel.tag, channelColor: channel.color,
  }, context);
  const haReached = await nudgeHa(members, context, { bucket: circleId });
  const pagers = members.filter(isPager);
  return {
    delivered: reached.size + appsReached.size + haReached.size, recipients: pagers.length + apps.length + members.filter(isLinkedHa).length,
    held: held.length, dropped: dropped.length,
    twins, reachedIds: members.map((d) => d.rowKey),
  };
}

// Delivers a message a pager held back (lib/priority.js takeHeld) now that its protection is
// over: an announcement again for its full time, a circle message like from the queue (with the
// circle's tag and colour if the pager only reads along). Counts it as delivered on the message.
// Returns true if it reached the pager, false if it is gone (deleted meanwhile) or failed.
async function deliverHeld(device, held, context) {
  const msg = await getMessage(held.circleId, held.rowKey);
  if (!msg || msg.status !== 'sent') return false;
  const deviceId = device.rowKey;
  const all = msg.circleId === ALL_CIRCLES || msg.partitionKey === ALL_CIRCLES;
  const listener = !all && circleOf(device) !== circleOf(msg);
  const circle = listener ? (await getCircle(circleOf(msg))) ?? { tag: '', color: '' } : null;
  // A channel message carries its channel's tag and colour (Patch 76, "channel" from Patch 79)
  const mark = msg.source === 'channel' ? channelMarks({ tag: msg.channelTag || '', color: msg.channelColor || '', type: msg.channelType || '' })
    : circle ? { circle: { tag: circle.tag, color: circle.color } } : {};
  const bucket = all ? iotUsage.SYSTEM : circleOf(msg);
  const now = Date.now();
  let ok;
  if (msg.kind === 'instant') {
    const payload = JSON.stringify({ id: msg.rowKey, text: msg.text, own: false, showSeconds: INSTANT_SECONDS, ...mark });
    ok = (await deliverTo([deviceId], () => payload, context, { expiresInMs: INSTANT_SECONDS * 1000, bucket })).delivered > 0;
  } else {
    const message = { id: `${now}-${msg.rowKey}`, ...(await contentOf(msg, circleOf(msg))), own: deviceId === msg.from, ...mark };
    ok = (await sendToPagers([deviceId], () => message, context, bucket)).reached.has(deviceId);
  }
  if (!ok) return false;
  await markShown(deviceId, held.rank, context, now);
  // Its send page's notification (Patch 92), now that the pager shows it
  if (device.push) {
    const instant = msg.kind === 'instant';
    const listenerCircle = circle ? { circle: { name: circle.name, tag: circle.tag, color: circle.color } } : {};
    await pushPagers([device], new Set([deviceId]), () => ({
      type: instant ? 'announce' : 'message', id: msg.rowKey, text: msg.image ? PUSH_TEXT : msg.text, own: deviceId === msg.from, ...listenerCircle, ...(msg.vault ? { vault: { state: 'open' } } : {}),
    }), context, instant ? { ttlSeconds: INSTANT_SECONDS } : undefined);
  }
  if (!listener) {
    await updateMessage(msg, { delivered: (Number(msg.delivered) || 0) + 1, held: Math.max(0, (Number(msg.held) || 0) - 1) })
      .catch((err) => context.warn(`Count of ${msg.rowKey} not updated: ${err.message}`));
  }
  return true;
}

// A secret message changed (Patch 133): a cable is in, one burnt out, or the game is over. msg: its
// Messages row, over: null while it runs, else "cracked" | "lost" | "late" (24 hours, nobody is
// notified). Only pagers that still show it get the change, a newer message stays.
//   running  the same message id: firmware v0.10.0 on changes letters and dots without an animation,
//            older firmware takes it for a repetition and keeps the noise
//   over     a new id, so older firmware shows the text like a new message
// App and send page: the newest message for GET /api/device/latest, a notification once it is over.
async function sendVaultUpdate(msg, over, context) {
  const circleId = circleOf(msg);
  const circle = (await getCircle(circleId)) ?? { name: circleId, tag: '', color: '' };
  const { members, listeners } = await recipientsFor(circleId);
  const listenerIds = new Set(listeners.map((d) => d.rowKey));
  const all = [...members, ...listeners];
  const content = await contentOf(msg, circleId);   // read again: two cables at once both send the newest
  const now = Date.now();
  const showing = new Map(all.filter((d) => isPager(d) && String(d.shownKey ?? '').endsWith(`-${msg.rowKey}`)).map((d) => [d.rowKey, d.shownKey]));
  const messageFor = (deviceId) => ({
    id: over ? `${now}-${msg.rowKey}` : showing.get(deviceId), ...content, own: deviceId === msg.from,
    ...(listenerIds.has(deviceId) ? { circle: { tag: circle.tag, color: circle.color } } : {}),
  });
  const { reached } = await sendToPagers([...showing.keys()], messageFor, context, circleId);
  await changeLatest(circleId, msg.rowKey, content, context);
  if (over) await nudgeHa(all, context, { bucket: circleId });
  if (over === 'cracked' || over === 'lost') {
    const pushFor = (deviceId) => appCircle({
      type: 'message', id: msg.rowKey, text: over === 'cracked' ? content.text : msg.text, own: false, vault: { state: over },
    }, circle, listenerIds.has(deviceId));
    await deliverApps(all.filter((d) => typeOf(d) === 'app' || (isPager(d) && d.push)), pushFor, context);
  }
  return reached.size;
}

// Every linked Home Assistant of a circle and its listeners ("*": of every circle), e.g. after
// an announcement was kept for them or a device moved. Returns the IDs reached.
async function nudgeCircle(circleId, context) {
  const { members, listeners } = await recipientsFor(circleId);
  return nudgeHa([...members, ...listeners], context, { bucket: circleId === ALL_CIRCLES ? iotUsage.SYSTEM : circleId });
}

module.exports = {
  subscribersOf, nudgeHa, nudgeCircle,
  ALL_CIRCLES, TWIN_ONLY_FROM, INSTANT_SECONDS,
  deliverTo, deliverToAll, deliverHeld, sendChannelMessage, deviceRows, pairedDeviceIds, recipientsFor, storeLastMessage, sendCircleMessage, sendVaultUpdate, versionAtLeast,
};
