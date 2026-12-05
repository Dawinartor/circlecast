// Devices without hardware (app, Home Assistant), signed in with "Authorization: Bearer
// <deviceId>:<token>" (token from POST /api/claim, see lib/auth.js):
//   GET  /api/device/latest   newest message of the circle and a running announcement.
//                             ETag/If-None-Match: 304 without body while nothing changed, so
//                             Home Assistant can ask every minute for almost nothing.
//   POST /api/device/leave    the device leaves the circle (row and token gone)
//   GET  /api/device/push     { publicKey } for PushManager.subscribe (null: push not set up)
//   POST /api/device/push     { subscription }  the app's Web Push subscription (only type "app")
//   DELETE /api/device/push   no more notifications
// Sending and the daily limit go through POST /api/send and /api/status like a pager's send page.
// No IoT Hub involved: none of this counts against its 8,000 messages a day.
const { app } = require('@azure/functions');
const { table, getOrNull } = require('../lib/clients');
const { authenticateDevice } = require('../lib/auth');
const { circleOf } = require('../lib/circles');
const { removeDevice } = require('../lib/devices');
const push = require('../lib/push');

const NOT_IN_CIRCLE = { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };

// Newest message of the circle that went out through the queue (or "send now"); announcements
// are kept apart (announceFor). Sent messages are only kept RETENTION_DAYS, so the list is short.
async function newestSent(circleId) {
  const messages = await table('Messages');
  let newest = null;
  for await (const m of messages.listEntities({ queryOptions: { filter: "PartitionKey eq 'msg' and status eq 'sent'" } })) {
    if (m.kind === 'instant' || circleOf(m) !== circleId) continue;
    if (!newest || String(m.sentAt) > String(newest.sentAt)) newest = m;
  }
  return newest;
}

// The circle's announcement while it is still shown on the pagers (State "announce-<circleId>",
// written by POST /api/manage/instant), or null
async function announceFor(circleId) {
  const row = await getOrNull(await table('State'), 'state', `announce-${circleId}`);
  if (!row || !(Date.parse(row.until) > Date.now())) return null;
  return { id: row.id, text: row.text, until: row.until };
}

app.http('device-latest', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'device/latest',
  handler: async (request, context) => {
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || auth.sender.type === 'pager') return NOT_IN_CIRCLE;
    const circleId = circleOf(auth.sender);
    const [newest, announce] = await Promise.all([newestSent(circleId), announceFor(circleId)]);
    const etag = `"${newest?.rowKey ?? '-'}|${announce?.id ?? '-'}"`;
    const headers = { ETag: etag, 'Cache-Control': 'no-store' };
    if (request.headers.get('if-none-match') === etag) return { status: 304, headers };
    return {
      headers,
      jsonBody: {
        // own: this device sent it (the app marks it like the pager's dot)
        message: newest ? { id: newest.rowKey, text: newest.text, own: newest.from === auth.deviceId, at: newest.sentAt } : null,
        announce,
      },
    };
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

app.http('device-push', {
  methods: ['GET', 'POST', 'DELETE'],
  authLevel: 'anonymous',
  route: 'device/push',
  handler: async (request, context) => {
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const auth = await authenticateDevice(request, {}, context);
    if (!auth || auth.sender.type !== 'app') return NOT_IN_CIRCLE;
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
