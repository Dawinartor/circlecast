// Admin area of the circle
//   GET  /api/manage                  admin page (static HTML, no data without the key)
//   GET  /api/manage/overview         devices with online state, queue, history, rules (?fresh=1: firmware facts read again)
//   POST /api/manage/cancel           { rowKey }  remove a queued or parked message
//   POST /api/manage/send-now         { rowKey }  send a queued or parked message to all pagers right now
//   POST /api/manage/queue-settings   { mode, gap }  order of the queue and gap in minutes (15/30/45/60, lib/queue.js)
//   POST /api/manage/move             { rowKey, direction: "up" | "down" }  change the queue order
//   POST /api/manage/park             { rowKey, until }  hold one of the admin's own queued messages back, until a time (ISO) or null
//   POST /api/manage/unpark           { rowKey }  put a parked message back, at the front of the queue
//   POST /api/manage/broadcast        { text, park }  queue a message from the admin (shown like any message);
//                                     park = { until: ISO | null } holds it back right away
//   POST /api/manage/instant          { text }    show an announcement on all pagers right now, for 3 minutes
//   POST /api/manage/reset-limit      { deviceId }  give a pager its full daily limit again
//   POST /api/manage/remove           { deviceId }  remove a pager from the circle (remote reset, IoT Hub + table)
//   POST /api/manage/reset            { scope: "pagers" | "circle", confirm }  remove all pagers, or reset the whole circle
//   POST /api/manage/cleanup          run the daily cleanup right away (defined in cleanup.js, for testing with curl)
//   POST /api/manage/rollout          offer the current firmware release to all official pagers, tidy old offers
//   POST /api/manage/send-link        { deviceId }  the pager's send page link (developer tools on the admin page)
// The API routes use the function key (header x-functions-key), like /api/pairing.
// For now they all work on the default circle "inner" (lib/circles.js); the operator and
// moderator pages take over once there are several circles.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { table, registry, getOrNull, deleteWhere } = require('../lib/clients');
const { deliverToAll, sendCircleMessage } = require('../lib/delivery');
const { removeDevice, unpairDevices, onlineFromSeen } = require('../lib/devices');
const { htmlHeaders } = require('../lib/security');
const { loadManifest, otaFor, firmwareInfo } = require('../lib/firmware');
const { queryTwins, cached } = require('../lib/twins');
const { checkText, RULES, berlinParts, isQuiet, sentTodayCount, retentionCutoff, sendToken } = require('../lib/rules');
const queueLib = require('../lib/queue');
const { runHealthChecks } = require('../lib/health-checks');
const { queueSettings, queuedMessages, parkedMessages, lastSent, lastSentKey, nextSlot, predictedOrder, schedule, sortKey, frontOrder } = queueLib;
const { DEFAULT_CIRCLE, getCircle, resetCircle } = require('../lib/circles');
const CIRCLE = DEFAULT_CIRCLE;       // the circle this page manages (see above)

const WAITING = ['queued', 'parked'];   // messages the admin can still cancel or send now

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'web', 'manage.html'), 'utf8');
const PAGE_HEADERS = htmlHeaders(PAGE);
const ADMIN_SENDER = 'admin';        // "from" value of admin messages, never a device ID
const ADMIN_LABEL = 'CircleCast';    // shown on the admin page instead of a device ID
// Sender as the admin page shows it: the device ID, or CircleCast for the admin's own messages
const senderOf = (m) => (m.from === ADMIN_SENDER ? ADMIN_LABEL : m.from);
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

// Firmware facts of all pagers in one twin query (lib/twins.js: a few hundred bytes instead
// of one 3.7 KB getTwin per pager). Kept for 10 minutes; the admin page asks for fresh ones
// while the Wartung tab is open, and the rollout always reads fresh.
const FIRMWARE_SQL = 'SELECT deviceId, properties.reported.firmware AS firmware, properties.reported.chip AS chip, ' +
  'properties.reported.channel AS channel, properties.reported.ota AS ota, properties.desired.ota.version AS offered FROM devices';
const firmwareRows = cached(10 * 60_000, () => queryTwins(FIRMWARE_SQL));

// deviceId -> { version, chip, channel, otaState, otaTarget, otaError, offered }. Unknown pagers are missing.
async function firmwareStates({ fresh = false, context } = {}) {
  const states = new Map();
  try {
    for (const row of await firmwareRows({ fresh })) {
      const info = firmwareInfo(row);   // the aliases match the reported property names
      info.offered = typeof row.offered === 'string' ? row.offered : null;
      states.set(row.deviceId, info);
    }
  } catch (err) {
    context?.warn?.(`Firmware query failed: ${err.message}`);   // the page shows "unknown"
  }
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
      sender: senderOf(m),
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
  handler: async (request, context) => {
    const devicesTable = await table('Devices');
    const states = await connectionStates();
    const rows = [];
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) rows.push(d);
    const firmware = await firmwareStates({ fresh: request.query.get('fresh') === '1', context });
    const devices = [];
    for (const d of rows) {
      const type = d.type || 'pager';
      const state = states.get(d.rowKey);
      devices.push({
        deviceId: d.rowKey,
        type,
        createdAt: d.createdAt,
        // Pagers: IoT Hub. App and Home Assistant: when they last called (lib/devices.js)
        connected: type === 'pager' ? state?.connected ?? null : onlineFromSeen(d),
        enabled: type === 'pager' ? state?.enabled ?? null : true,
        sentToday: await sentTodayCount(d.rowKey),
        firmware: firmware.get(d.rowKey) ?? null,
      });
    }
    devices.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));   // in pairing order

    const circle = await getCircle(CIRCLE);
    const settings = await queueSettings(CIRCLE);
    const queue = await queuedMessages(CIRCLE);
    const last = await lastSent(CIRCLE);
    // Shown in the order they will go out; in random mode that's unknown, so in queue order
    const ordered = predictedOrder(queue, settings, last.turns) ?? queue;
    const etas = schedule(ordered, settings, last);
    const parked = await parkedMessages(CIRCLE);
    const manifest = loadManifest();
    const shown = (m) => ({
      rowKey: m.rowKey,
      from: m.from,
      sender: senderOf(m),
      text: m.text,
      createdAt: m.createdAt,
    });

    return {
      jsonBody: {
        // The circle's own values over the global ones (quiet hours and retention stay global)
        rules: { ...RULES, maxLength: circle.maxLength, maxPerDay: circle.maxPerDay, maxWaiting: circle.maxWaiting, gapMinutes: circle.gap },
        quietNow: isQuiet(),
        lastSentAt: last.at ? last.at.toISOString() : null,
        nextSlot: last.at ? new Date(nextSlot(last, settings)).toISOString() : null,
        queueSettings: settings,
        appsAllowed: circle.appsAllowed || process.env.APPS_ALLOWED === 'true',   // app / Home Assistant may join with a PIN
        queueOptions: { gapChoices: queueLib.GAP_CHOICES, guaranteeHours: queueLib.GUARANTEE_HOURS },
        devices,
        release: manifest ? { version: manifest.version, createdAt: manifest.createdAt ?? null, chips: Object.keys(manifest.builds) } : null,
        queue: ordered.map((m, i) => ({ ...shown(m), eta: etas[i].eta })),
        parked: parked.map((m) => ({ ...shown(m), parkedUntil: m.parkedUntil || null })),
        history: await recentHistory(),
        health: await runHealthChecks(context, { summary: false }),   // traffic light; same checks as GET /api/health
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
    context.log(`Admin cancelled queued message ${rowKey} from ${msg.from}`);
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
    context.log(`Admin sent queued message ${rowKey} from ${msg.from} now to ${delivered}/${recipients} pagers, twin updated on ${twins}`);
    return { jsonBody: { ok: true, delivered, recipients } };
  },
});

app.http('manage-broadcast', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/broadcast',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { text, error } = checkText(body.text, { admin: true, maxLength: (await getCircle(CIRCLE)).maxLength });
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
      circleId: CIRCLE,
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
    const { text, error } = checkText(body.text, { admin: true, maxLength: (await getCircle(CIRCLE)).maxLength });
    if (error) return { status: 400, jsonBody: { error } };

    const now = new Date();
    const rowKey = `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;
    const payload = JSON.stringify({ id: rowKey, text, own: false, showSeconds: INSTANT_SECONDS });
    const until = new Date(now.getTime() + INSTANT_SECONDS * 1000).toISOString();
    const { delivered, recipients } = await deliverToAll(() => payload, context, {
      circleId: CIRCLE, expiresInMs: INSTANT_SECONDS * 1000, appPayload: { type: 'announce', id: rowKey, text, until },
    });

    // For app and Home Assistant, which fetch it (GET /api/device/latest) while it is shown
    await (await table('State')).upsertEntity(
      { partitionKey: 'state', rowKey: `announce-${CIRCLE}`, id: rowKey, text, until },
      'Replace'
    ).catch((err) => context.warn(`Announcement not kept for devices without IoT Hub: ${err.message}`));

    // Kept in the history, but does not touch lastSent: the queue keeps its own rhythm
    const messages = await table('Messages');
    await messages.createEntity({
      partitionKey: 'msg',
      rowKey,
      kind: 'instant',
      from: ADMIN_SENDER,
      circleId: CIRCLE,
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
    context.log(`Admin reset the daily limit of ${deviceId}`);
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

    // Remote reset first, while the device still exists in IoT Hub (only pagers, only if online)
    let online = false;
    if ((device.type || 'pager') === 'pager') {
      try {
        online = (await registry.get(deviceId)).responseBody.connectionState === 'Connected';
      } catch {
        // not readable: remove it without the remote reset
      }
    }
    const reset = online && (await unpairDevices([deviceId], context)).has(deviceId);

    let cancelled;
    try {
      cancelled = await removeDevice(deviceId);
    } catch (err) {
      context.error(`Could not remove ${deviceId}: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Pager konnte nicht entfernt werden. Bitte gleich erneut versuchen.' } };
    }

    context.log(`Admin removed ${deviceId}${reset ? ' (remote reset)' : ''}, cancelled ${cancelled} queued message(s)`);
    return { jsonBody: { ok: true, deviceId, reset, cancelled } };
  },
});

// POST /api/manage/reset  { scope, confirm }
// The "Gefahrenzone" in Wartung. The confirm word is checked here as well, so a stray request
// can't wipe the circle.
//   scope "pagers" (confirm "ENTFERNEN"): every pager leaves the circle. Online pagers reset
//     themselves first (unpairDevices: keep Wi-Fi, open the setup portal with the QR code).
//     Then each is removed like with "Entfernen" (IoT Hub, Devices, its waiting messages are
//     cancelled), also devices that are only left in IoT Hub. Open PINs, PIN throttle counters
//     and the turn order of "Reihum" are deleted. The history stays.
//   scope "circle" (confirm "ZURÜCKSETZEN"): the same, plus every message (queue, put aside,
//     history) and the queue settings (back to the defaults). The rules (app settings), the
//     firmware release and the timer heartbeats stay.
const RESET_WORDS = { pagers: 'ENTFERNEN', circle: 'ZURÜCKSETZEN' };

app.http('manage-reset', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/reset',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const scope = body.scope;
    if (!RESET_WORDS[scope]) return { status: 400, jsonBody: { error: 'Unbekannte Aktion.' } };
    if (String(body.confirm ?? '').trim().toUpperCase() !== RESET_WORDS[scope]) {
      return { status: 400, jsonBody: { error: `Zum Bestätigen bitte „${RESET_WORDS[scope]}“ eintippen.` } };
    }

    // Every pager: the table plus whatever IoT Hub still knows (e.g. old test devices)
    const ids = new Set();
    const online = new Set();
    for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) ids.add(d.rowKey);
    try {
      const { responseBody } = await registry.list();
      for (const d of responseBody) {
        ids.add(d.deviceId);
        if (d.connectionState === 'Connected') online.add(d.deviceId);
      }
    } catch (err) {
      context.warn(`Reset: IoT Hub device list not readable: ${err.message}`);
    }

    const reset = await unpairDevices([...online], context);
    const failed = [];
    for (const deviceId of ids) {
      try {
        await removeDevice(deviceId);
      } catch (err) {
        failed.push(deviceId);
        context.error(`Reset: could not remove ${deviceId}: ${err.message}`);
      }
    }

    const result = { scope, pagers: ids.size - failed.length, reset: reset.size, failed: failed.length };
    try {
      result.pins = await deleteWhere('Pairings', "PartitionKey eq 'pin'");
      await deleteWhere('Throttle', "PartitionKey eq 'claim'");
      await deleteWhere('State', `PartitionKey eq 'state' and (RowKey eq 'lastSent' or RowKey eq '${lastSentKey(CIRCLE)}')`);
      if (scope === 'circle') {
        result.messages = await deleteWhere('Messages', "PartitionKey eq 'msg'");
        // All settings of the circle back to the defaults (the old row from before circles too)
        await deleteWhere('State', "PartitionKey eq 'state' and RowKey eq 'queueSettings'");
        await resetCircle(CIRCLE);
      }
    } catch (err) {
      context.error(`Reset (${scope}) stopped after the pagers: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Die Pager sind entfernt, das Aufräumen der übrigen Daten ist fehlgeschlagen. Bitte nochmal ausführen.', result } };
    }

    context.log(`Admin reset (${scope}): removed ${result.pagers} pager(s), ${result.reset} reset remotely, ${result.failed} failed, ` +
      `deleted ${result.pins} PIN(s)${scope === 'circle' ? `, ${result.messages} message(s), queue settings` : ''}`);
    return { status: failed.length ? 207 : 200, jsonBody: { ok: !failed.length, ...result } };
  },
});

// POST /api/manage/rollout
// Puts the current release (backend/firmware, see lib/firmware.js) into the desired property
// "ota" of every official pager that runs another version. Pagers with self-built firmware
// (channel "dev") get nothing, and neither do pagers that don't report their firmware yet.
// The pagers pick it up right away if online, otherwise on their next connect.
// Also tidies up offers that are out of date: pagers that already run the release and pagers
// with their own firmware lose the offer (it is the biggest field in the twin, and every
// twin read is charged by size), so the admin page also stops showing an old failure.
// The firmware facts come from one fresh twin query instead of a getTwin per pager.
app.http('manage-rollout', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/rollout',
  handler: async (request, context) => {
    const manifest = loadManifest();
    if (!manifest) return { status: 404, jsonBody: { error: 'Kein Firmware-Release im Backend. Erst release.py ausführen und deployen.' } };

    const devicesTable = await table('Devices');
    const result = { version: manifest.version, started: 0, current: 0, custom: 0, unknown: 0, failed: 0, tidied: 0 };
    let facts;
    try {
      facts = await firmwareRows({ fresh: true });
    } catch (err) {
      context.error(`Rollout: firmware query failed: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Firmware-Stand der Pager nicht lesbar. Bitte gleich nochmal versuchen.' } };
    }
    const byId = new Map(facts.map((row) => [row.deviceId, row]));
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      try {
        const row = byId.get(d.rowKey) ?? {};
        const info = firmwareInfo(row);
        const offered = typeof row.offered === 'string' ? row.offered : null;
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
          if (offered) { await setOffer(null); result.tidied++; }
          continue;
        }
        await setOffer(ota);
        result.started++;
      } catch (err) {
        result.failed++;
        context.warn(`Rollout: ${d.rowKey} not updated: ${err.message}`);
      }
    }
    await firmwareRows({ fresh: true }).catch(() => {});   // the page shows the new offers right away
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
    context.log(`Admin copied the send link of ${deviceId}`);
    return { jsonBody: { ok: true, deviceId, url: `${origin}/api/compose#${deviceId}.${token}` } };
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
    const saved = await queueLib.saveQueueSettings(CIRCLE, settings);
    if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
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
    const queue = await queuedMessages(CIRCLE);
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
    context.log(`Admin parked ${rowKey} from ${msg.from}${until ? ' until ' + until : ''}`);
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
    const order = frontOrder(await queuedMessages(CIRCLE));
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey, status: 'queued', order, parkedUntil: '', releasedAt: new Date().toISOString() },
      'Merge'
    );
    context.log(`Admin released parked ${rowKey} from ${msg.from}`);
    return { jsonBody: { ok: true } };
  },
});
