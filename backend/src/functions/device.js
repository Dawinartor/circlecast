// Devices without hardware (app, Home Assistant), signed in with "Authorization: Bearer
// <deviceId>:<token>" (token from POST /api/claim, see lib/auth.js). Since Patch 92 latest,
// image and push also take a pager's send token (the "Pager" tab of its send page):
//   GET  /api/device/latest   newest message of the circle (and of the circles it reads along
//                             in, those with "circle") and a running announcement.
//                             ETag/If-None-Match: 304 without body while nothing changed, so
//                             Home Assistant can ask every minute for almost nothing.
//                             ?after=<at>: also "items", the messages sent since (max. 5).
//                             A device that joined its circle (paired or moved there) after the
//                             newest message gets the circle's welcome text instead (Patch 73);
//                             once per circle, and its id stays the same until the next move.
//   GET  /api/device/image    the JPEG of a picture message (functions/image.js, Patch 93)
//   POST /api/device/leave    the device leaves the circle (row and token gone)
//   POST /api/device/iot      only Home Assistant (Patch 80): its own IoT Hub identity, created on
//                             the first call -> { host, deviceId, key }. Home Assistant keeps an
//                             MQTT connection with it and fetches "latest" when its twin's desired
//                             "nudge" changes, instead of asking every minute.
//   GET  /api/device/push     { publicKey } for PushManager.subscribe (null: push not set up)
//   POST /api/device/push     { subscription }  Web Push subscription of the app, or of a pager's
//                             send page (Patch 92: its owner gets a notification like the app)
//   DELETE /api/device/push   no more notifications
// Sending and the daily limit go through POST /api/send and /api/status like a pager's send page.
// None of these calls count against IoT Hub's 8,000 messages a day; a nudge counts 1 per message.
const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { table, getOrNull } = require('../lib/clients');
const { authenticateDevice } = require('../lib/auth');
const { circleOf, getCircle } = require('../lib/circles');
const { audienceCircles } = require('../lib/memberships');
const { listMessages } = require('../lib/messages');
const { retentionCutoff } = require('../lib/rules');
const { removeDevice, createOrGetDevice } = require('../lib/devices');
const { registry } = require('../lib/clients');
const push = require('../lib/push');
const { readLatest, readChannelLatest } = require('../lib/latest');
const { sourceOf } = require('../lib/messages');
const { pickForDisplay } = require('../lib/priority');
const { subsOf } = require('../lib/channel-subs');
const { activeChannelsFor } = require('../lib/channels');
const { appContent } = require('../lib/images');

const NOT_IN_CIRCLE = { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };

const MAX_ITEMS = 5;   // missed messages per call (?after=)

// The circle's announcement while it is still shown on the pagers (State "announce-<circleId>",
// written by the instant announcement), or null
async function announceFor(circleId) {
  const row = await getOrNull(await table('State'), 'state', `announce-${circleId}`);
  if (!row || !(Date.parse(row.until) > Date.now())) return null;
  return { id: row.id, text: row.text, until: row.until, circleId };
}

// So the pages notice a cable that was plugged: how many characters of the ETag change with it
const vaultMark = (vault) => (vault ? `:${vault.state}:${String(vault.seats).split(',').map((s) => s.split(':')[2]).join('')}` : '');

// The circle of a message from a circle the device reads along in (null for its home)
async function circleField(circleId, home) {
  if (circleId === home) return null;
  const c = await getCircle(circleId);
  return c ? { id: c.id, name: c.name, tag: c.tag, color: c.color } : { id: circleId, name: circleId, tag: '', color: '' };
}

async function shown(m, circleId, home, deviceId) {
  // A channel message (Patch 76): the channel's tag and colour where the app shows a circle's
  if (sourceOf(m) === 'channel') {
    const channel = { id: m.channelId, name: m.channelName || '', tag: m.channelTag || '', color: m.channelColor || '' };
    return { id: m.rowKey, text: m.text, own: false, at: m.sentAt, source: 'channel', circle: channel, channel };
  }
  const circle = await circleField(circleId, home);
  // own: this device sent it (the app marks it like the pager's dot)
  // A secret message (Patch 133): "text" is what may be read right now, "vault" its cables
  // A picture (Patch 93): "image" for GET /api/device/image, "text" says that it is one
  return { id: m.rowKey, ...appContent(m, circleId), ...(m.vault ? { vault: typeof m.vault === 'object' ? m.vault : null } : {}), own: m.from === deviceId, at: m.sentAt, source: sourceOf(m), ...(circle ? { circle } : {}) };
}

app.http('device-latest', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'device/latest',
  handler: async (request, context) => {
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || auth.sender.type === 'guest') return NOT_IN_CIRCLE;
    const home = circleOf(auth.sender);
    // Home circle plus the circles it reads along in (Patch 72b); the newest of them wins
    const audience = await audienceCircles(auth.sender);
    const pointers = await Promise.all(audience.map(async (id) => ({ id, latest: await readLatest(id, context) })));
    const newestCircle = pointers.filter((p) => p.latest).sort((a, b) => String(b.latest.sentAt).localeCompare(String(a.latest.sentAt)))[0] ?? null;
    // The newest message of each channel the device subscribed to (Patch 76/78); which one shows
    // follows the priority (an important channel like the circle, the others give way)
    const subs = subsOf(auth.sender);
    const homeCircle = await getCircle(home);
    const chans = (await activeChannelsFor(homeCircle)).filter((c) => Object.hasOwn(subs, c.id));
    const chLatest = (await Promise.all(chans.map((c) => readChannelLatest(home, c.id)))).filter(Boolean);
    const pick = pickForDisplay([
      newestCircle && { sentAt: newestCircle.latest.sentAt, msg: { source: 'member' }, value: newestCircle },
      ...chLatest.map((ch) => ({ sentAt: ch.sentAt, msg: { source: 'channel', channelId: ch.channelId }, value: { id: home, latest: { ...ch, source: 'channel' } } })),
    ], auth.sender);
    const newest = pick?.value ?? null;
    const newestAt = [newestCircle?.latest.sentAt, ...chLatest.map((ch) => ch.sentAt)].filter(Boolean).sort().at(-1) ?? '';
    const announces = (await Promise.all(audience.map(announceFor))).filter(Boolean);
    const announce = announces.sort((a, b) => String(b.id).localeCompare(String(a.id)))[0] ?? null;

    // Welcome text of the home circle while nothing came after joining it (claim.js, or moved
    // by the operator: welcomeAt, lib/operator.js)
    // welcomeAt "" = moved into a circle it had been in before: no welcome again
    const joined = (auth.sender.welcomeAt !== undefined ? auth.sender.welcomeAt : auth.sender.createdAt) || '';
    const welcome = Boolean(homeCircle?.welcomeText && joined) && !(newestAt && String(newestAt) > joined)
      ? { id: `welcome-${auth.deviceId}-${Date.parse(joined)}`, text: homeCircle.welcomeText, own: false, at: joined } : null;

    const etag = `"${welcome ? `welcome-${crypto.createHash('sha256').update(welcome.text).digest('hex').slice(0, 8)}` : newest ? newest.latest.rowKey + vaultMark(newest.latest.vault) : '-'}|${announce?.id ?? '-'}"`;
    const headers = { ETag: etag, 'Cache-Control': 'no-store' };
    if (request.headers.get('if-none-match') === etag) return { status: 304, headers };

    const jsonBody = {
      message: welcome ?? (newest ? await shown({ ...newest.latest, rowKey: newest.latest.rowKey }, newest.id, home, auth.deviceId) : null),
      announce: announce ? { id: announce.id, text: announce.text, until: announce.until, ...(announce.circleId !== home ? { circle: await circleField(announce.circleId, home) } : {}) } : null,
    };

    // ?after=<at of the last message seen>: the ones sent since, oldest first (Home Assistant
    // fires one event each). Too old or not a time: the newest few.
    const after = request.query?.get?.('after');
    if (after !== null && after !== undefined) {
      const since = Date.parse(after);
      const cutoff = retentionCutoff();
      const sent = (await listMessages({ circleIds: audience, status: 'sent', rowKeyGe: cutoff }))
        .filter((m) => m.kind !== 'instant' && m.sentAt &&
          (sourceOf(m) !== 'channel' || (circleOf(m) === home && Object.hasOwn(subs, m.channelId))));   // channels: home, subscribed only
      const newer = Number.isFinite(since) && since >= cutoff ? sent.filter((m) => Date.parse(m.sentAt) > since) : sent;
      const items = newer.sort((a, b) => String(a.sentAt).localeCompare(String(b.sentAt))).slice(-MAX_ITEMS);
      jsonBody.items = await Promise.all(items.map((m) => shown(m, circleOf(m), home, auth.deviceId)));
    }
    return { headers, jsonBody };
  },
});

app.http('device-leave', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'device/leave',
  handler: async (request, context) => {
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || auth.sender.type === 'pager') return NOT_IN_CIRCLE;
    const cancelled = await removeDevice(auth.deviceId);
    context.log(`${auth.deviceId} left the circle, cancelled ${cancelled} queued message(s)`);
    return { jsonBody: { ok: true } };
  },
});

app.http('device-iot', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'device/iot',
  handler: async (request, context) => {
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || auth.sender.type === 'pager') return NOT_IN_CIRCLE;
    if (auth.sender.type !== 'ha') return { status: 400, jsonBody: { error: 'Nur für Home Assistant.' } };
    let device;
    try {
      device = await createOrGetDevice(auth.deviceId);
    } catch (err) {
      context.error(`IoT Hub identity for ${auth.deviceId} not created: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Verbindung zu CircleCast konnte nicht eingerichtet werden. Bitte später erneut versuchen.' } };
    }
    if (auth.sender.iot !== true) {
      await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: auth.deviceId, iot: true }, 'Merge');
      // A first nudge value, so a later change is a change (and Home Assistant sees the property)
      await registry.updateTwin(auth.deviceId, { properties: { desired: { nudge: `${Date.now()}-link` } } }, '*')
        .catch((err) => context.warn(`First nudge for ${auth.deviceId} not set: ${err.message}`));
      context.log(`${auth.deviceId} linked to IoT Hub`);
    }
    // Never logged: whoever has the key can connect as this device
    return { jsonBody: { host: process.env.IOTHUB_HOST, deviceId: auth.deviceId, key: device.authentication.symmetricKey.primaryKey } };
  },
});

app.http('device-push', {
  methods: ['GET', 'POST', 'DELETE'],
  authLevel: 'anonymous',
  route: 'device/push',
  handler: async (request, context) => {
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || !['app', 'pager'].includes(auth.sender.type)) return NOT_IN_CIRCLE;
    if (request.method === 'GET') return { jsonBody: { publicKey: push.publicKey() } };

    const devices = await table('Devices');
    if (request.method === 'DELETE') {
      await devices.updateEntity({ partitionKey: 'device', rowKey: auth.deviceId, push: '' }, 'Merge');
      return { jsonBody: { ok: true } };
    }
    const subscription = push.cleanSubscription(body.subscription);
    if (!subscription) return { status: 400, jsonBody: { error: 'Ungültige Anmeldung für Mitteilungen.' } };
    await devices.updateEntity({ partitionKey: 'device', rowKey: auth.deviceId, push: JSON.stringify(subscription) }, 'Merge');
    context.log(`Push subscription saved for ${auth.deviceId}`);
    return { jsonBody: { ok: true } };
  },
});
