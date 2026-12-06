// Delivers messages to the devices of a circle. The one place that decides per device type how a
// message gets there:
//   pager  IoT Hub: cloud-to-device message (shown at once) and desired property "lastMessage"
//          in the twin (for pagers that were off longer than IoT Hub keeps the message).
//          With TWIN_ONLY=true pagers from firmware v0.6.0 on get it only through the twin
//          (they handle the twin change live): half the IoT Hub units (measured with Patch 62).
//   app    Web Push (lib/push.js), not through IoT Hub; the app also fetches it when opened
//   ha     nothing: Home Assistant fetches the newest message itself
// Devices that read along in other circles (lib/memberships.js) get those circles' messages as
// listeners: pagers marked with the circle's tag and colour, apps with the circle in the push,
// Home Assistant fetches them. Listeners are not counted in "delivered x/y".
const { Message } = require('azure-iothub/dist/common-core/message');
const { table, registry, iotClient } = require('./clients');
const { queryTwins, cached } = require('./twins');
const { DEFAULT_CIRCLE, circleOf, getCircle } = require('./circles');
const iotUsage = require('./iot-usage');
const { mapLimit } = require('./concurrency');
const { saveLatest } = require('./latest');
const { allMemberships, listenersFor } = require('./memberships');
const push = require('./push');

const TWIN_ONLY_FROM = '0.6.0';   // first firmware that shows "lastMessage" from a live twin change
const PARALLEL = 10;              // deliveries at the same time (IoT Hub, twins, Web Push)
const ALL_CIRCLES = '*';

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
    listeners: listenersFor(circleId, rows, await allMemberships()),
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
      const patch = { properties: { desired: { lastMessage: messageFor(deviceId) } } };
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
  const id = `${Date.now()}-${msg.rowKey}`;
  const { members, listeners } = await recipientsFor(circleId, { devices });
  const listenerIds = new Set(listeners.map((d) => d.rowKey));
  // No sender name: the pager only marks its own messages (dot on top). Listeners also learn the circle.
  const messageFor = (deviceId) => ({
    id,
    text: msg.text,
    own: deviceId === msg.from,
    ...(listenerIds.has(deviceId) ? { circle: { tag: circle.tag, color: circle.color } } : {}),
  });

  const memberPagers = members.filter(isPager).map((d) => d.rowKey);
  const pagers = [...memberPagers, ...listeners.filter(isPager).map((d) => d.rowKey)];
  const twinOnly = await twinOnlyPagers(pagers, context);
  const viaC2D = pagers.filter((p) => !twinOnly.has(p));
  const { deliveredIds } = await deliverTo(viaC2D, (deviceId) => JSON.stringify(messageFor(deviceId)), context, { bucket: circleId });
  // Also in the device twin: for every pager, for those with twin-only it is the delivery itself
  const storedIds = new Set();
  const twins = await storeLastMessage(pagers, messageFor, context, { bucket: circleId, storedIds });

  // Apps: a push; for listeners with the circle's name (title "CircleCast · <tag>")
  const memberApps = members.filter((d) => typeOf(d) === 'app');
  const apps = [...memberApps, ...listeners.filter((d) => typeOf(d) === 'app')];
  const appsReached = await deliverApps(apps, (deviceId) => ({ type: 'message', ...appCircle(messageFor(deviceId), circle, listenerIds.has(deviceId)) }), context);

  // The circle's newest message for app and Home Assistant (GET /api/device/latest)
  await saveLatest(circleId, { rowKey: msg.rowKey, text: msg.text, from: msg.from }, context);

  const reached = (p) => (twinOnly.has(p) ? storedIds.has(p) : deliveredIds.has(p));
  const delivered = memberPagers.filter(reached).length + memberApps.filter((d) => appsReached.has(d.rowKey)).length;
  return {
    delivered, recipients: memberPagers.length + memberApps.length, twins, twinOnly: twinOnly.size, listeners: listenerIds.size,
    reachedIds: [...members, ...listeners].map((d) => d.rowKey),
  };
}

// The app also gets the circle's name for a listener's push
const appCircle = (payload, circle, listener) => (listener ? { ...payload, circle: { name: circle.name, tag: circle.tag, color: circle.color } } : payload);

// Sends a payload to the pagers of a circle (circleId "*" = all circles) and to its listeners,
// e.g. an instant announcement. appPayload: also a push to the circle's apps (what they show),
// listeners' apps with the circle. delivered/recipients count only the circle's own pagers and apps.
async function deliverToAll(payloadFor, context, { circleId = DEFAULT_CIRCLE, expiresInMs, appPayload } = {}) {
  const { members, listeners } = await recipientsFor(circleId);
  const own = members.filter(isPager).map((d) => d.rowKey);
  const listenerIds = new Set(listeners.map((d) => d.rowKey));
  const ids = [...own, ...listeners.filter(isPager).map((d) => d.rowKey)];
  const bucket = circleId === ALL_CIRCLES ? iotUsage.SYSTEM : circleId;
  // Listeners also learn the circle, like with queued messages: tag and colour
  const circle = listenerIds.size ? (await getCircle(circleId)) ?? { name: circleId, tag: '', color: '' } : null;
  const payload = (deviceId) => {
    const p = payloadFor(deviceId);
    if (!listenerIds.has(deviceId)) return p;
    try { return JSON.stringify({ ...JSON.parse(p), circle: { tag: circle.tag, color: circle.color } }); } catch { return p; }
  };
  const { deliveredIds } = await deliverTo(ids, payload, context, { expiresInMs, bucket });
  const memberApps = appPayload ? members.filter((d) => typeOf(d) === 'app') : [];
  const apps = appPayload ? [...memberApps, ...listeners.filter((d) => typeOf(d) === 'app')] : [];
  const ttlSeconds = expiresInMs ? Math.ceil(expiresInMs / 1000) : undefined;
  const appsReached = await deliverApps(apps, (deviceId) => appCircle(appPayload, circle, listenerIds.has(deviceId)), context, { ttlSeconds });
  return {
    delivered: own.filter((p) => deliveredIds.has(p)).length + memberApps.filter((d) => appsReached.has(d.rowKey)).length,
    recipients: own.length + memberApps.length,
  };
}

module.exports = {
  ALL_CIRCLES, TWIN_ONLY_FROM,
  deliverTo, deliverToAll, deviceRows, pairedDeviceIds, recipientsFor, storeLastMessage, sendCircleMessage, versionAtLeast,
};
