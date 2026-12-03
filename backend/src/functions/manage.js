// Admin area of the circle
//   GET  /api/manage                  admin page (static HTML, no data without the key)
//   GET  /api/manage/overview         devices with online state, queue, history, rules
//   POST /api/manage/cancel           { rowKey }  remove a queued or parked message
//   POST /api/manage/send-now         { rowKey }  send a queued or parked message to all pagers right now
//   POST /api/manage/queue-settings   { mode, gap }  order of the queue and gap in minutes (15/30/45/60, lib/queue.js)
//   POST /api/manage/move             { rowKey, direction: "up" | "down" }  change the queue order
//   POST /api/manage/park             { rowKey, until }  hold one of the admin's own queued messages back, until a time (ISO) or null
//   POST /api/manage/unpark           { rowKey }  put a parked message back, at the front of the queue
//   POST /api/manage/broadcast        { text, park }  queue a message from the admin (shown like any message);
//                                     park = { until: ISO | null } holds it back right away
//   POST /api/manage/instant          { text }    show an announcement on all pagers right now, for 3 minutes
//   POST /api/manage/rename           { deviceId, name } or { deviceId, random: true }  change a display name
//   POST /api/manage/reset-limit      { deviceId }  give a pager its full daily limit again
//   POST /api/manage/remove           { deviceId }  remove a pager from the circle (IoT Hub + table)
//   POST /api/manage/cleanup          run the daily cleanup right away (defined in cleanup.js, for testing with curl)
//   POST /api/manage/rollout          offer the current firmware release to all official pagers, tidy old offers
//   POST /api/manage/send-link        { deviceId }  the pager's send page link (developer tools on the admin page)
// The API routes use the function key (header x-functions-key), like /api/pairing.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { deliverToAll, sendCircleMessage } = require('../lib/delivery');
const { removeDevice } = require('../lib/devices');
const { clean, randomName, checkName } = require('../lib/names');
const { htmlHeaders } = require('../lib/security');
const { loadManifest, otaFor, firmwareInfo } = require('../lib/firmware');
const { checkText, RULES, berlinParts, isQuiet, sentTodayCount, retentionCutoff, sendToken } = require('../lib/rules');
const queueLib = require('../lib/queue');
const { queueSettings, queuedMessages, parkedMessages, lastSent, nextSlot, predictedOrder, schedule, sortKey, frontOrder } = queueLib;

const WAITING = ['queued', 'parked'];   // messages the admin can still cancel or send now

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'web', 'manage.html'), 'utf8');
const PAGE_HEADERS = htmlHeaders(PAGE);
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

// Firmware facts from each pager's twin. A twin that can't be read leaves them unknown.
async function firmwareStates(deviceIds) {
  const states = new Map();
  await Promise.all(deviceIds.map(async (deviceId) => {
    try {
      const { responseBody: twin } = await registry.getTwin(deviceId);
      const info = firmwareInfo(twin.properties?.reported);
      const offered = twin.properties?.desired?.ota;
      info.offered = offered && typeof offered.version === 'string' ? offered.version : null;
      states.set(deviceId, info);
    } catch {
      // unknown
    }
  }));
  return states;
}

// Only messages within the retention period: older ones are deleted by the daily cleanup,
// and the row key range keeps the query small until then
async function recentHistory() {
  const messages = await table('Messages');
  const list = [];
  const filter = `PartitionKey eq 'msg' and RowKey ge '${retentionCutoff()}' and status eq 'sent'`;
  for await (const m of messages.listEntities({ queryOptions: { filter } })) list.push(m);
  return list
    .sort((a, b) => b.rowKey.localeCompare(a.rowKey))   // newest first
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
    const rows = [];
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) rows.push(d);
    const firmware = await firmwareStates(rows.map((d) => d.rowKey));
    const devices = [];
    for (const d of rows) {
      const state = states.get(d.rowKey);
      devices.push({
        deviceId: d.rowKey,
        name: d.name,
        nameSource: d.nameSource ?? 'custom',
        createdAt: d.createdAt,
        connected: state?.connected ?? null,
        enabled: state?.enabled ?? null,
        sentToday: await sentTodayCount(d.rowKey),
        firmware: firmware.get(d.rowKey) ?? null,
      });
    }
    devices.sort((a, b) => a.name.localeCompare(b.name, 'de'));

    const names = new Map(devices.map((d) => [d.deviceId, d.name]));
    const settings = await queueSettings();
    const queue = await queuedMessages();
    const last = await lastSent();
    // Shown in the order they will go out; in random mode that's unknown, so in queue order
    const ordered = predictedOrder(queue, settings, last.turns) ?? queue;
    const etas = schedule(ordered, settings, last);
    const parked = await parkedMessages();
    const manifest = loadManifest();
    const shown = (m) => ({
      rowKey: m.rowKey,
      from: m.from,
      fromName: m.fromName || names.get(m.from) || m.from,
      text: m.text,
      createdAt: m.createdAt,
    });

    return {
      jsonBody: {
        rules: RULES,
        quietNow: isQuiet(),
        lastSentAt: last.at ? last.at.toISOString() : null,
        nextSlot: last.at ? new Date(nextSlot(last, settings)).toISOString() : null,
        queueSettings: settings,
        queueOptions: { gapChoices: queueLib.GAP_CHOICES, guaranteeHours: queueLib.GUARANTEE_HOURS },
        devices,
        release: manifest ? { version: manifest.version, createdAt: manifest.createdAt ?? null, chips: Object.keys(manifest.builds) } : null,
        queue: ordered.map((m, i) => ({ ...shown(m), eta: etas[i].eta })),
        parked: parked.map((m) => ({ ...shown(m), parkedUntil: m.parkedUntil || null })),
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
    if (!msg || !WAITING.includes(msg.status)) {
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
    if (!msg || !WAITING.includes(msg.status)) {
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
      await messages.updateEntity({ partitionKey: 'msg', rowKey, status: msg.status, kind: '', sentAt: '' }, 'Merge');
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
    const parked = body.park && typeof body.park === 'object';
    const until = parked ? parseUntil(body.park.until) : { value: '' };
    if (until.error) return { status: 400, jsonBody: { error: until.error } };

    // Announcements go through the same queue, so gap and quiet hours apply to them too
    const messages = await table('Messages');
    const now = new Date();
    await messages.createEntity({
      partitionKey: 'msg',
      rowKey: `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`,
      from: ADMIN_SENDER,
      fromName: ADMIN_NAME,
      text,
      status: parked ? 'parked' : 'queued',
      ...(parked ? { parkedUntil: until.value, parkedAt: now.toISOString() } : {}),
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
    });
    context.log(parked ? `Admin parked a message${until.value ? ' until ' + until.value : ''}` : 'Admin queued a message');
    return { status: 202, jsonBody: { ok: true, parked, parkedUntil: until.value || null } };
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
// Removes a pager from the circle, e.g. before it is given away or thrown out (see lib/devices.js).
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

    let cancelled;
    try {
      cancelled = await removeDevice(deviceId);
    } catch (err) {
      context.error(`Could not remove ${deviceId}: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Pager konnte nicht entfernt werden. Bitte gleich erneut versuchen.' } };
    }

    context.log(`Admin removed ${deviceId} (${device.name}), cancelled ${cancelled} queued message(s)`);
    return { jsonBody: { ok: true, deviceId, name: device.name, cancelled } };
  },
});

// POST /api/manage/rollout
// Puts the current release (backend/firmware, see lib/firmware.js) into the desired property
// "ota" of every official pager that runs another version. Pagers with self-built firmware
// (channel "dev") get nothing, and neither do pagers that don't report their firmware yet.
// The pagers pick it up right away if online, otherwise on their next connect.
// Also tidies up offers that are out of date, e.g. a release that was withdrawn or a pager
// that fell back: current pagers get the current release as offer (a no-op for them), so the
// admin page stops showing an old failure, and pagers with their own firmware lose the offer.
app.http('manage-rollout', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/rollout',
  handler: async (request, context) => {
    const manifest = loadManifest();
    if (!manifest) return { status: 404, jsonBody: { error: 'Kein Firmware-Release im Backend. Erst release.py ausführen und deployen.' } };

    const devicesTable = await table('Devices');
    const result = { version: manifest.version, started: 0, current: 0, custom: 0, unknown: 0, failed: 0, tidied: 0 };
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      try {
        const { responseBody: twin } = await registry.getTwin(d.rowKey);
        const info = firmwareInfo(twin.properties?.reported);
        const offered = twin.properties?.desired?.ota?.version ?? null;
        const setOffer = (ota) => registry.updateTwin(d.rowKey, { properties: { desired: { ota } } }, '*');   // null removes it

        if (info.channel === 'dev') {
          result.custom++;
          if (offered) { await setOffer(null); result.tidied++; }
          continue;
        }
        const ota = info.channel === 'official' ? otaFor(manifest, info.chip) : null;
        if (!ota) { result.unknown++; continue; }   // old firmware or a chip without a build
        if (info.version === manifest.version) {
          result.current++;
          if (offered !== manifest.version) { await setOffer(ota); result.tidied++; }
          continue;
        }
        await setOffer(ota);
        result.started++;
      } catch (err) {
        result.failed++;
        context.warn(`Rollout: ${d.rowKey} not updated: ${err.message}`);
      }
    }
    context.log(`Admin rolled out ${manifest.version}: ${JSON.stringify(result)}`);
    return { jsonBody: { ok: true, ...result } };
  },
});

// POST /api/manage/send-link  { deviceId }
// The link the pager's send QR points to, so the admin can pass it on (e.g. to someone whose
// pager is out of reach). It carries the pager's send token: whoever has it can send as this
// pager, until the pager is removed. Never logged.
app.http('manage-send-link', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/send-link',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const entry = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!entry) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
    let device;
    try {
      ({ responseBody: device } = await registry.get(deviceId));
    } catch (err) {
      context.warn(`Send link for ${deviceId}: device not readable: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Pager im IoT Hub nicht gefunden.' } };
    }
    const token = sendToken(device.authentication.symmetricKey.primaryKey);
    const origin = new URL(request.url).origin;   // same host as the admin page, like the pager's BACKEND_BASE
    context.log(`Admin copied the send link of ${deviceId} (${entry.name})`);
    return { jsonBody: { ok: true, name: entry.name, url: `${origin}/api/compose#${deviceId}.${token}` } };
  },
});

// ---------- Queue order, gap and parking ----------
// Release time for parking: { value: ISO or '' (no time) } or { error }
function parseUntil(raw) {
  if (raw == null || raw === '') return { value: '' };
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return { error: 'Ungültiger Zeitpunkt.' };
  if (t <= Date.now()) return { error: 'Der Zeitpunkt liegt in der Vergangenheit.' };
  return { value: new Date(t).toISOString() };
}
app.http('manage-queue-settings', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/queue-settings',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const gap = Number(body.gap);
    if (!queueLib.QUEUE_MODES.includes(body.mode) || !queueLib.GAP_CHOICES.includes(gap)) {
      return { status: 400, jsonBody: { error: 'Ungültige Einstellung.' } };
    }
    const settings = { mode: body.mode, gap };
    await queueLib.saveQueueSettings(settings);
    context.log(`Admin set the queue to ${settings.mode}, gap ${settings.gap} min`);
    return { jsonBody: { ok: true, settings } };
  },
});

// Swaps a message with its neighbour in the queue order (only the two rows change)
app.http('manage-move', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/move',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const rowKey = String(body.rowKey ?? '');
    const queue = await queuedMessages();
    const i = queue.findIndex((m) => m.rowKey === rowKey);
    if (i < 0) return { status: 404, jsonBody: { error: 'Diese Nachricht wartet nicht mehr.' } };
    const j = body.direction === 'up' ? i - 1 : body.direction === 'down' ? i + 1 : -1;
    if (j < 0 || j >= queue.length) return { status: 400, jsonBody: { error: 'Weiter geht es nicht.' } };

    const a = queue[i];
    const b = queue[j];
    let orderA = sortKey(b);
    let orderB = sortKey(a);
    if (orderA === orderB) orderA += j < i ? -0.5 : 0.5;   // same position (e.g. same millisecond): nudge
    const messages = await table('Messages');
    await messages.updateEntity({ partitionKey: 'msg', rowKey: a.rowKey, order: orderA }, 'Merge');
    await messages.updateEntity({ partitionKey: 'msg', rowKey: b.rowKey, order: orderB }, 'Merge');
    context.log(`Admin moved ${a.rowKey} ${body.direction}`);
    return { jsonBody: { ok: true } };
  },
});

app.http('manage-park', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/park',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const rowKey = String(body.rowKey ?? '');
    const parsed = parseUntil(body.until);
    if (parsed.error) return { status: 400, jsonBody: { error: parsed.error } };
    const until = parsed.value;
    const messages = await table('Messages');
    const msg = rowKey ? await getOrNull(messages, 'msg', rowKey) : null;
    if (!msg || msg.status !== 'queued') return { status: 404, jsonBody: { error: 'Diese Nachricht wartet nicht mehr.' } };
    // Only the admin's own messages: what friends write is never held back
    if (msg.from !== ADMIN_SENDER) return { status: 403, jsonBody: { error: 'Nur eigene Nachrichten lassen sich vormerken.' } };
    try {
      // ETag: not while the timer is delivering it
      await messages.updateEntity(
        { partitionKey: 'msg', rowKey, status: 'parked', parkedUntil: until, parkedAt: new Date().toISOString() },
        'Merge',
        { etag: msg.etag }
      );
    } catch (err) {
      if (err.statusCode === 412) return { status: 409, jsonBody: { error: 'Die Nachricht wurde gerade verschickt.' } };
      throw err;
    }
    context.log(`Admin parked ${rowKey} from ${msg.fromName}${until ? ' until ' + until : ''}`);
    return { jsonBody: { ok: true, parkedUntil: until || null } };
  },
});

app.http('manage-unpark', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/unpark',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const rowKey = String(body.rowKey ?? '');
    const messages = await table('Messages');
    const msg = rowKey ? await getOrNull(messages, 'msg', rowKey) : null;
    if (!msg || msg.status !== 'parked') return { status: 404, jsonBody: { error: 'Diese Nachricht ist nicht vorgemerkt.' } };
    const order = frontOrder(await queuedMessages());
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey, status: 'queued', order, parkedUntil: '', releasedAt: new Date().toISOString() },
      'Merge'
    );
    context.log(`Admin released parked ${rowKey} from ${msg.fromName}`);
    return { jsonBody: { ok: true } };
  },
});
