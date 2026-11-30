// Admin area of the circle
//   GET  /api/manage                  admin page (static HTML, no data without the key)
//   GET  /api/manage/overview         devices with online state, queue, history, rules
//   POST /api/manage/cancel           { rowKey }  remove a queued message
//   POST /api/manage/send-now         { rowKey }  send a queued message to all pagers right now
//   POST /api/manage/broadcast        { text }    queue a message from the admin (shown like any message)
//   POST /api/manage/instant          { text }    show an announcement on all pagers right now, for 3 minutes
//   POST /api/manage/rename           { deviceId, name } or { deviceId, random: true }  change a display name
//   POST /api/manage/reset-limit      { deviceId }  give a pager its full daily limit again
//   POST /api/manage/remove           { deviceId }  remove a pager from the circle (IoT Hub + table)
// The API routes use the function key (header x-functions-key), like /api/pairing.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { deliverToAll, sendCircleMessage } = require('../lib/delivery');
const { clean, randomName, checkName } = require('../lib/names');
const { htmlHeaders } = require('../lib/security');
const { checkText, RULES, berlinParts, isQuiet, queuedMessages, schedule, sentTodayCount, lastSentAt } = require('../lib/rules');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'web', 'manage.html'), 'utf8');
const PAGE_HEADERS = htmlHeaders(PAGE);
const HISTORY_LIMIT = 20;
const ADMIN_SENDER = 'admin';        // "from" value of admin messages, never a device ID
const ADMIN_NAME = 'CircleCast';     // sender name shown on the pagers
const INSTANT_SECONDS = 180;         // how long an instant announcement stays on the pagers

app.http('manage-page', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'manage',
  handler: async () => ({ headers: PAGE_HEADERS, body: PAGE }),
});

// Online state for all devices in one call to the IoT Hub registry
async function connectionStates() {
  const states = new Map();
  try {
    const { responseBody } = await registry.list();
    for (const d of responseBody) {
      states.set(d.deviceId, {
        connected: d.connectionState === 'Connected',
        enabled: d.status === 'enabled',
      });
    }
  } catch {
    // Registry not reachable: the page still works, just without online state
  }
  return states;
}

async function recentHistory() {
  const messages = await table('Messages');
  const list = [];
  const filter = "PartitionKey eq 'msg' and status eq 'sent'";
  for await (const m of messages.listEntities({ queryOptions: { filter } })) list.push(m);
  return list
    .sort((a, b) => b.rowKey.localeCompare(a.rowKey))   // newest first
    .slice(0, HISTORY_LIMIT)
    .map((m) => ({
      fromName: m.fromName,
      text: m.text,
      sentAt: m.sentAt,
      delivered: m.delivered ?? null,
      recipients: m.recipients ?? null,
      instant: m.kind === 'instant',
      admin: m.from === ADMIN_SENDER,
      priority: m.kind === 'priority',
    }));
}

app.http('manage-overview', {
  methods: ['GET'],
  authLevel: 'function',
  route: 'manage/overview',
  handler: async () => {
    const devicesTable = await table('Devices');
    const states = await connectionStates();
    const devices = [];
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      const state = states.get(d.rowKey);
      devices.push({
        deviceId: d.rowKey,
        name: d.name,
        nameSource: d.nameSource ?? 'custom',
        createdAt: d.createdAt,
        connected: state?.connected ?? null,
        enabled: state?.enabled ?? null,
        sentToday: await sentTodayCount(d.rowKey),
      });
    }
    devices.sort((a, b) => a.name.localeCompare(b.name, 'de'));

    const names = new Map(devices.map((d) => [d.deviceId, d.name]));
    const queue = await queuedMessages();
    const etas = await schedule(queue);
    const last = await lastSentAt();

    return {
      jsonBody: {
        rules: RULES,
        quietNow: isQuiet(),
        lastSentAt: last ? last.toISOString() : null,
        devices,
        queue: queue.map((m, i) => ({
          rowKey: m.rowKey,
          from: m.from,
          fromName: m.fromName || names.get(m.from) || m.from,
          text: m.text,
          createdAt: m.createdAt,
          eta: etas[i].eta,
        })),
        history: await recentHistory(),
      },
    };
  },
});

app.http('manage-cancel', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/cancel',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const rowKey = String(body.rowKey ?? '');
    const messages = await table('Messages');
    const msg = rowKey ? await getOrNull(messages, 'msg', rowKey) : null;
    if (!msg || msg.status !== 'queued') {
      return { status: 404, jsonBody: { error: 'Diese Nachricht wartet nicht mehr.' } };
    }
    try {
      // ETag: don't cancel a message that the timer is delivering right now
      await messages.updateEntity(
        { partitionKey: 'msg', rowKey, status: 'cancelled', cancelledAt: new Date().toISOString() },
        'Merge',
        { etag: msg.etag }
      );
    } catch (err) {
      if (err.statusCode === 412) return { status: 409, jsonBody: { error: 'Die Nachricht wurde gerade verschickt.' } };
      throw err;
    }
    context.log(`Admin cancelled queued message ${rowKey} from ${msg.fromName}`);
    return { jsonBody: { ok: true } };
  },
});

// Sends a queued message now, like the timer would, but skips gap and quiet hours.
// The pagers store and show it as a normal circle message (handy for debugging).
// Does not touch lastSent: the rest of the queue keeps its own rhythm.
app.http('manage-send-now', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/send-now',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const rowKey = String(body.rowKey ?? '');
    const messages = await table('Messages');
    const msg = rowKey ? await getOrNull(messages, 'msg', rowKey) : null;
    if (!msg || msg.status !== 'queued') {
      return { status: 404, jsonBody: { error: 'Diese Nachricht wartet nicht mehr.' } };
    }

    // Claim it first (ETag), so it can't be cancelled or sent twice from the admin page meanwhile
    const sentAt = new Date().toISOString();
    try {
      await messages.updateEntity(
        { partitionKey: 'msg', rowKey, status: 'sent', kind: 'priority', sentAt },
        'Merge',
        { etag: msg.etag }
      );
    } catch (err) {
      if (err.statusCode === 412) return { status: 409, jsonBody: { error: 'Die Nachricht wurde gerade verschickt.' } };
      throw err;
    }

    let result;
    try {
      result = await sendCircleMessage(msg, context);
    } catch (err) {
      // Nothing went out: put it back into the queue
      await messages.updateEntity({ partitionKey: 'msg', rowKey, status: 'queued', kind: '', sentAt: '' }, 'Merge');
      context.error(`Send now failed for ${rowKey}: ${err.message}`);
      return { status: 502, jsonBody: { error: 'Senden fehlgeschlagen, die Nachricht wartet weiter.' } };
    }

    const { delivered, recipients, twins } = result;
    await messages.updateEntity({ partitionKey: 'msg', rowKey, delivered, recipients }, 'Merge');
    context.log(`Admin sent queued message ${rowKey} from ${msg.fromName} now to ${delivered}/${recipients} pagers, twin updated on ${twins}`);
    return { jsonBody: { ok: true, delivered, recipients } };
  },
});

app.http('manage-broadcast', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/broadcast',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { text, error } = checkText(body.text);
    if (error) return { status: 400, jsonBody: { error } };

    // Announcements go through the same queue, so gap and quiet hours apply to them too
    const messages = await table('Messages');
    const now = new Date();
    await messages.createEntity({
      partitionKey: 'msg',
      rowKey: `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`,
      from: ADMIN_SENDER,
      fromName: ADMIN_NAME,
      text,
      status: 'queued',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
    });
    context.log('Admin queued a message');
    return { status: 202, jsonBody: { ok: true } };
  },
});

// Bypasses queue, gap and quiet hours. Pagers that are offline for longer than the
// display time never get it: IoT Hub drops the message when it expires.
app.http('manage-instant', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/instant',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { text, error } = checkText(body.text);
    if (error) return { status: 400, jsonBody: { error } };

    const now = new Date();
    const rowKey = `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;
    const payload = JSON.stringify({ id: rowKey, from: ADMIN_NAME, text, own: false, showSeconds: INSTANT_SECONDS });
    const { delivered, recipients } = await deliverToAll(() => payload, context, { expiresInMs: INSTANT_SECONDS * 1000 });

    // Kept in the history, but does not touch lastSent: the queue keeps its own rhythm
    const messages = await table('Messages');
    await messages.createEntity({
      partitionKey: 'msg',
      rowKey,
      kind: 'instant',
      from: ADMIN_SENDER,
      fromName: ADMIN_NAME,
      text,
      status: 'sent',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
      sentAt: new Date().toISOString(),
      delivered,
      recipients,
    });
    context.log(`Admin sent an instant announcement to ${delivered}/${recipients} pagers`);
    return { jsonBody: { ok: true, delivered, recipients, seconds: INSTANT_SECONDS } };
  },
});

// Only the display name changes, the device ID in IoT Hub stays the same.
// Applies to new messages; queued messages keep the sender name they were written with.
app.http('manage-rename', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/rename',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const device = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!device) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };

    let name;
    let nameSource;
    if (body.random === true) {
      name = await randomName(deviceId);
      nameSource = 'random';
    } else {
      name = clean(body.name);
      const problem = await checkName(name, deviceId);
      if (problem) return { status: 409, jsonBody: { error: problem } };
      nameSource = 'custom';
    }

    await devices.updateEntity(
      { partitionKey: 'device', rowKey: deviceId, name, nameSource, renamedAt: new Date().toISOString() },
      'Merge'
    );
    context.log(`Admin renamed ${deviceId}: ${device.name} -> ${name} (${nameSource})`);
    return { jsonBody: { ok: true, deviceId, oldName: device.name, name, nameSource } };
  },
});

// POST /api/manage/reset-limit  { deviceId }
// Gives the pager its full daily limit again. Today's messages stay in the history,
// they just stop counting (see sentTodayCount). The next day starts fresh anyway.
app.http('manage-reset-limit', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/reset-limit',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const device = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!device) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
    await devices.updateEntity(
      { partitionKey: 'device', rowKey: deviceId, limitResetAt: new Date().toISOString() },
      'Merge'
    );
    context.log(`Admin reset the daily limit of ${deviceId} (${device.name})`);
    return { jsonBody: { ok: true } };
  },
});

// POST /api/manage/remove  { deviceId }
// Removes a pager from the circle, e.g. before it is given away or thrown out:
//   - deletes the device in IoT Hub, so its key (and anything derived from it) stops working:
//     MQTT is refused and the send link fails, because verifySender looks the device up there
//   - deletes the row in Devices, so dispatch and the delivery count skip it
//   - cancels its queued messages; sent messages stay in the history under the old name
// The pager itself keeps its Wi-Fi and key until it is reset in the setup portal.
app.http('manage-remove', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/remove',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const device = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!device) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };

    try {
      await registry.delete(deviceId);
    } catch (err) {
      if (err.name !== 'DeviceNotFoundError') {
        context.error(`Could not delete ${deviceId} in IoT Hub: ${err.message}`);
        return { status: 503, jsonBody: { error: 'Pager konnte nicht entfernt werden. Bitte gleich erneut versuchen.' } };
      }
    }
    await devices.deleteEntity('device', deviceId);

    // Cancel what it still has waiting. ETag: skip a message the timer is delivering right now.
    const messages = await table('Messages');
    const filter = `PartitionKey eq 'msg' and status eq 'queued' and from eq '${deviceId}'`;
    let cancelled = 0;
    for await (const m of messages.listEntities({ queryOptions: { filter } })) {
      try {
        await messages.updateEntity(
          { partitionKey: 'msg', rowKey: m.rowKey, status: 'cancelled', cancelledAt: new Date().toISOString() },
          'Merge',
          { etag: m.etag }
        );
        cancelled++;
      } catch (err) {
        if (err.statusCode !== 412) throw err;
      }
    }

    context.log(`Admin removed ${deviceId} (${device.name}), cancelled ${cancelled} queued message(s)`);
    return { jsonBody: { ok: true, deviceId, name: device.name, cancelled } };
  },
});
