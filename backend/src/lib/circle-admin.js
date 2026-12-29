// Managing one circle: the logic behind the admin page (operator, /api/manage) and the
// moderator link (/api/mod). Both call the same actions; only the circle and the role differ.
//
// Every action gets { circle, body, query, request, context, role } and answers like an HTTP
// handler ({ status?, jsonBody }). role:
//   "operator"   David with the function key: any circle (body.circleId), firmware facts and
//                full health checks in the overview, the two CircleCast circles as emojis
//   "moderator"  the holder of a circle's moderator link: only this circle, everything else
//                answers "not found". Devices of other circles that read along appear only as
//                a number (listeners), those that may write with name and today's count but
//                without their circle (writers, Patch 91); the operator manages both on his page
// Actions only for the operator (firmware rollout, cleanup, send link, moderator link) stay in
// functions/manage.js.
const crypto = require('node:crypto');
const { table, registry, getOrNull } = require('./clients');
const { listMessages, getMessage, createMessage, updateMessage, deleteMessage, sourceOf } = require('./messages');
const { allMemberships, listenersFor, writersFor, setAccess, writesOf, CAN_WRITE, MEMBER, membershipOf, withMember, setMember, dropMember, writingIn } = require('./memberships');
const { deliverToAll, sendCircleMessage, INSTANT_SECONDS, deviceRows, subscribersOf } = require('./delivery');
const { removeDevice, cancelWaiting, unpairDevices, onlineFromSeen, hasHubState } = require('./devices');
const { loadManifest, firmwareInfo } = require('./firmware');
const { queryTwins, cached } = require('./twins');
const { checkText, RULES, berlinParts, isQuiet, sentTodayCount, retentionCutoff } = require('./rules');
const queueLib = require('./queue');
const { runHealthChecks } = require('./health-checks');
const { circleOf, resetCircle, saveCircle, listCircles } = require('./circles');
const CircleLayout = require('../web/shared/circle-layout');
const { createPin, pinStatus, setPinKind } = require('./pins');
const { listGuests, revokeGuest } = require('./guests');
const { countdownOf, pushCountdown } = require('./countdown');
const { loadImage } = require('./images');
const { deleteCircleVaults } = require('./vault');
const { removeRings } = require('./rings-store');
const { modTipsFor } = require('./tips');
const channelsLib = require('./channels');
const { sentToday: channelSentToday, publish } = require('./channel-publish');
const feeds = require('./feeds');
const iotBudget = require('./iot-budget');
const { MAX_DEVICES, FULL, isFull } = require('./circle-size');

const { queueSettings, queuedMessages, parkedMessages, lastSent, lastSentKey, nextSlot, predictedOrder, schedule, sortKey, frontOrder, claimForSending, releaseClaim } = queueLib;

const WAITING = ['queued', 'parked'];   // messages that can still be cancelled or sent now
const ADMIN_SENDER = 'admin';           // "from" of messages written on the admin or moderator page, never a device ID
const ADMIN_LABEL = 'CircleCast';       // shown instead of a device ID
const ALL_CIRCLES = '*';                // circleId of an operator message to every circle (Patch 70)
const GUEST_LABEL = 'Gast';            // a guest link without a name (lib/guests.js)
const senderOf = (m) => (m.from === ADMIN_SENDER ? ADMIN_LABEL : sourceOf(m) === 'guest' ? (m.guestLabel || GUEST_LABEL)
  : sourceOf(m) === 'channel' ? (m.channelName || 'Kanal') : m.from);

const isOperator = (c) => c.role === 'operator';
// Who did it, for the log: "Admin" stays as before for the operator (log queries look for it)
const who = (c) => (isOperator(c) ? 'Admin' : `Moderator of ${c.circle.id}`);
const mine = (c, entity) => circleOf(entity) === c.circle.id;

const NO_MESSAGE = { status: 404, jsonBody: { error: 'Diese Nachricht wartet nicht mehr.' } };
const NO_DEVICE = { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
const JUST_SENT = { status: 409, jsonBody: { error: 'Die Nachricht wurde gerade verschickt.' } };

// ---------- Overview ----------

// Online state for all pagers in one call to the IoT Hub registry
async function connectionStates() {
  const states = new Map();
  try {
    const { responseBody } = await registry.list();
    for (const d of responseBody) {
      states.set(d.deviceId, { connected: d.connectionState === 'Connected', enabled: d.status === 'enabled' });
    }
  } catch {
    // Registry not reachable: the page still works, just without online state
  }
  return states;
}

// Firmware facts of all pagers in one twin query (lib/twins.js: a few hundred bytes instead of
// one 3.7 KB getTwin per pager). Kept for 10 minutes; the admin page asks for fresh ones while
// the Wartung tab is open, and the rollout always reads fresh. Only the operator sees them.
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

// Sent messages of the circle within the retention period (plus operator messages to all
// circles); the row key range keeps the query small until the daily cleanup deletes older ones
async function recentHistory(circleId) {
  const list = await listMessages({ circleIds: [circleId, ALL_CIRCLES], status: 'sent', rowKeyGe: retentionCutoff() });
  return list
    .sort((a, b) => b.rowKey.localeCompare(a.rowKey))   // newest first
    .map((m) => ({
      rowKey: m.rowKey,
      sender: senderOf(m),
      text: m.text,
      vault: m.vault === true,   // a secret message (Patch 133): its text only once it is cracked
      image: m.image === true,   // a picture (Patch 93), its JPEG comes with the action "image"
      sentAt: m.sentAt,
      delivered: m.delivered ?? null,
      recipients: m.recipients ?? null,
      held: Number(m.held) || 0,   // own pagers that get it after a protection time (Patch 75)
      heldUntil: Number(m.held) ? m.heldUntil || null : null,   // when that time is over (Patch 101)
      dropped: Number(m.dropped) || 0,   // channel messages: pagers that skipped it for a higher-ranked one (Patch 76)
      channel: sourceOf(m) === 'channel' ? { name: m.channelName || '', tag: m.channelTag || '', color: m.channelColor || '' } : null,
      instant: m.kind === 'instant',
      admin: m.from === ADMIN_SENDER,
      priority: m.kind === 'priority',
      source: sourceOf(m),   // "member"; later "guest" (73), "channel" (76)
    }));
}

async function overview(c) {
  const { circle, context } = c;
  const operator = isOperator(c);
  const rows = [];
  for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) rows.push(d);
  const states = await connectionStates();
  const firmware = operator ? await firmwareStates({ fresh: c.query?.get?.('fresh') === '1', context }) : null;

  const devices = [];
  for (const d of rows) {
    const type = d.type || 'pager';
    if (!mine(c, d) || type === 'guest') continue;   // guest links are listed on their own
    const state = states.get(d.rowKey);
    // Pagers: IoT Hub. App and Home Assistant: when they last called (lib/devices.js)
    const connected = hasHubState(d) ? state?.connected ?? null : onlineFromSeen(d);
    devices.push({
      deviceId: d.rowKey,
      type,
      createdAt: d.createdAt,
      ...labelOf(d),   // nickname and icon (Patch 81)
      connected,
      enabled: type === 'pager' ? state?.enabled ?? null : true,
      sentToday: await sentTodayCount(d.rowKey),
      ...(operator ? { firmware: firmware.get(d.rowKey) ?? null } : {}),
    });
  }
  devices.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));   // pairing order
  // Devices of other circles that may write here (Patch 91): who and how much today, not from which
  // circle. Those only reading along (Patch 72b): just how many, no IDs, no types
  const memberships = await allMemberships({ fresh: true });
  // (who joined with a PIN and only reads along comes by name too: readers, Patch 115)
  const writers = [];
  const readers = [];
  const writing = new Set(writersFor(circle.id, rows, memberships).map((d) => d.rowKey));
  const listening = listenersFor(circle, rows, memberships);
  for (const d of listening) {
    const writes = writing.has(d.rowKey);
    if (!writes && !membershipOf(d, circle.id, memberships)?.known) continue;
    (writes ? writers : readers).push({
      deviceId: d.rowKey,
      type: d.type || 'pager',
      ...labelOf(d),
      connected: hasHubState(d) ? states.get(d.rowKey)?.connected ?? null : onlineFromSeen(d),
      sentToday: await sentTodayCount(d.rowKey, { circleId: circle.id }),
    });
  }
  for (const l of [writers, readers]) l.sort((a, b) => (a.nickname || a.deviceId).localeCompare(b.nickname || b.deviceId, 'de'));
  const listeners = listening.length - writers.length - readers.length;

  const settings = await queueSettings(circle.id);
  const queue = await queuedMessages(circle.id);
  const last = await lastSent(circle.id);
  // Shown in the order they will go out; in random mode that's unknown, so in queue order
  const ordered = predictedOrder(queue, settings, last.turns) ?? queue;
  const etas = schedule(ordered, settings, last);
  const parked = await parkedMessages(circle.id);
  const shown = (m) => ({ rowKey: m.rowKey, from: m.from, sender: senderOf(m), text: m.text, image: m.image === true, vault: m.vault === true, createdAt: m.createdAt, source: sourceOf(m) });
  const manifest = operator ? loadManifest() : null;
  const health = await runHealthChecks(context, { summary: false });
  // Tips "Neu in CircleCast" (Patch 112): the operator also gets the drafts, to try them
  const tips = operator || circle.tipsAllowed ? await modTipsFor(c.moderator, { drafts: operator }).catch(() => null) : null;

  return {
    jsonBody: {
      circle: { id: circle.id, name: circle.name, status: circle.status, tag: circle.tag, color: circle.color },
      // Countdown in the standby (Patch 74): as saved, and whether it is still running
      countdown: circle.countdownDate ? { label: circle.countdownLabel, date: circle.countdownDate, running: !!countdownOf(circle) } : null,
      countdownMax: { label: CircleLayout.COUNTDOWN_LABEL_MAX, days: CircleLayout.COUNTDOWN_MAX_DAYS },
      role: c.role,
      ...(tips ? { tips } : {}),
      // The circle's own values over the global ones (quiet hours and retention stay global)
      rules: { ...RULES, maxLength: circle.maxLength, maxPerDay: circle.maxPerDay, maxWaiting: circle.maxWaiting, gapMinutes: circle.gap },
      quietNow: isQuiet(),
      lastSentAt: last.at ? last.at.toISOString() : null,
      nextSlot: last.at ? new Date(nextSlot(last, settings)).toISOString() : null,
      queueSettings: settings,
      private: circle.private,   // Patch 120
      appsAllowed: circle.appsAllowed,   // app / Home Assistant may join with a PIN
      queueOptions: { gapChoices: queueLib.GAP_CHOICES, guaranteeHours: queueLib.GUARANTEE_HOURS },
      devices,
      writers,
      readers,
      listeners,
      devicesMax: MAX_DEVICES,
      full: writingIn(circle.id, rows, memberships).length >= MAX_DEVICES,   // no new device (Patch 126)
      joinAllowed: circle.joinAllowed,   // devices of other circles may join with a PIN (add-on, Patch 115)
      // Guest send links that still work (Patch 73), only while the add-on is on (Patch 86)
      guestsAllowed: circle.guestsAllowed,
      guests: circle.guestsAllowed ? await listGuests(circle.id) : [],
      // The circle's channels (Patch 76; since 78b the moderator creates them)
      channelsAllowed: circle.channelsAllowed,
      channels: circle.channelsAllowed ? await circleChannels(circle.id, rows) : [],
      channelsMaxActive: channelsLib.MAX_ACTIVE,
      channelsMax: channelsLib.MAX_CHANNELS,
      channelsMaxPerDay: channelsLib.MAX_PER_DAY,
      release: manifest ? { version: manifest.version, createdAt: manifest.createdAt ?? null, chips: Object.keys(manifest.builds) } : null,
      queue: ordered.map((m, i) => ({ ...shown(m), eta: etas[i].eta })),
      parked: parked.map((m) => ({ ...shown(m), parkedUntil: m.parkedUntil || null })),
      history: await recentHistory(circle.id),
      // Operator: the traffic light with every check. Moderator: only whether CircleCast runs.
      health: operator ? health : { status: health.status },
    },
  };
}

// ---------- Messages ----------

// A waiting message of this circle, or null
async function waitingMessage(c, rowKey, statuses = WAITING) {
  if (!rowKey) return null;
  const msg = await getMessage(c.circle.id, rowKey);
  return msg && statuses.includes(msg.status) && mine(c, msg) ? msg : null;
}

async function cancel(c) {
  const rowKey = String(c.body.rowKey ?? '');
  const msg = await waitingMessage(c, rowKey);
  if (!msg) return NO_MESSAGE;
  try {
    // ETag: don't cancel a message that the timer is delivering right now
    await updateMessage(msg, { status: 'cancelled', cancelledAt: new Date().toISOString() }, { etag: msg.etag });
  } catch (err) {
    if (err.statusCode === 412) return JUST_SENT;
    throw err;
  }
  c.context.log(`${who(c)} cancelled queued message ${rowKey} from ${msg.from}`);
  return { jsonBody: { ok: true } };
}

// { rowKey }: the JPEG of a picture of this circle, waiting or sent (Patch 93), as base64
async function image(c) {
  const msg = await getMessage(c.circle.id, String(c.body.rowKey ?? ''));
  const bytes = msg?.image && msg.status !== 'cancelled' ? await loadImage(c.circle.id, msg.rowKey) : null;
  if (!bytes) return { status: 404, jsonBody: { error: 'Dieses Bild gibt es nicht mehr.' } };
  return { jsonBody: { ok: true, image: bytes.toString('base64') } };
}

// Sends a queued message now, like the timer would, but skips gap and quiet hours.
// The pagers store and show it as a normal circle message. Does not touch lastSent: the rest
// of the queue keeps its own rhythm.
async function sendNow(c) {
  const rowKey = String(c.body.rowKey ?? '');
  const msg = await waitingMessage(c, rowKey);
  if (!msg) return NO_MESSAGE;
  // Claim it first (ETag), so it can't be cancelled or sent twice meanwhile (same as the timer)
  if (!(await claimForSending(msg, { kind: 'priority' }))) return JUST_SENT;

  let result;
  try {
    result = await sendCircleMessage(msg, c.context);
  } catch (err) {
    // Nothing went out: put it back into the queue
    await releaseClaim(msg);
    c.context.error(`Send now failed for ${rowKey}: ${err.message}`);
    return { status: 502, jsonBody: { error: 'Senden fehlgeschlagen, die Nachricht wartet weiter.' } };
  }

  const { delivered, recipients, twins, held, heldUntil } = result;
  await updateMessage(msg, { delivered, recipients, held, heldUntil });
  c.context.log(`${who(c)} sent queued message ${rowKey} from ${msg.from} now to ${delivered}/${recipients} pagers, twin updated on ${twins}${held ? `, ${held} later` : ''}`);
  return { jsonBody: { ok: true, delivered, recipients } };
}

// Release time for parking: { value: ISO or '' (no time) } or { error }
function parseUntil(raw) {
  if (raw == null || raw === '') return { value: '' };
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return { error: 'Ungültiger Zeitpunkt.' };
  if (t <= Date.now()) return { error: 'Der Zeitpunkt liegt in der Vergangenheit.' };
  return { value: new Date(t).toISOString() };
}

// Text check of the page: the operator may also send the two CircleCast circles
const pageText = (c, raw) => checkText(raw, { admin: isOperator(c), maxLength: c.circle.maxLength });
const newRowKey = (now) => `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;

// A message from the page into the circle's queue (shown like any message); body.park holds it back
async function broadcast(c) {
  const { text, error } = pageText(c, c.body.text);
  if (error) return { status: 400, jsonBody: { error } };
  const parked = c.body.park && typeof c.body.park === 'object';
  const until = parked ? parseUntil(c.body.park.until) : { value: '' };
  if (until.error) return { status: 400, jsonBody: { error: until.error } };

  // Through the same queue, so gap and quiet hours apply here too
  const now = new Date();
  await createMessage({
    rowKey: newRowKey(now),
    from: ADMIN_SENDER,
    circleId: c.circle.id,
    text,
    status: parked ? 'parked' : 'queued',
    ...(parked ? { parkedUntil: until.value, parkedAt: now.toISOString() } : {}),
    day: berlinParts(now).day,
    createdAt: now.toISOString(),
  });
  c.context.log(parked ? `${who(c)} parked a message${until.value ? ' until ' + until.value : ''}` : `${who(c)} queued a message`);
  return { status: 202, jsonBody: { ok: true, parked, parkedUntil: until.value || null } };
}

// Shown on every device of the circle right now, for 3 minutes. Bypasses queue, gap and quiet
// hours. Pagers that are offline for longer never get it: IoT Hub drops the message when it expires.
async function instant(c) {
  const { text, error } = checkText(c.body.text, { admin: isOperator(c), maxLength: c.circle.maxLength, announce: true });
  if (error) return { status: 400, jsonBody: { error } };
  const circleId = c.circle.id;
  const now = new Date();
  const rowKey = newRowKey(now);
  const payload = JSON.stringify({ id: rowKey, text, own: false, showSeconds: INSTANT_SECONDS });
  const until = new Date(now.getTime() + INSTANT_SECONDS * 1000).toISOString();
  const by = isOperator(c) ? 'operator' : 'moderator';   // the operator's announcement ranks first (lib/priority.js)
  // For app and Home Assistant, which fetch it (GET /api/device/latest) while it is shown.
  // Before the delivery: Home Assistant fetches it right when it is nudged (Patch 80).
  await (await table('State')).upsertEntity(
    { partitionKey: 'state', rowKey: `announce-${circleId}`, id: rowKey, text, until, by },
    'Replace'
  ).catch((err) => c.context.warn(`Announcement not kept for app and Home Assistant: ${err.message}`));

  // Pagers within a higher protection (e.g. the operator's announcement) get it later (Patch 75)
  const { delivered, recipients, held, heldUntil } = await deliverToAll(() => payload, c.context, {
    circleId, expiresInMs: INSTANT_SECONDS * 1000, appPayload: { type: 'announce', id: rowKey, text, until },
    msg: { rowKey, kind: 'instant', by, circleId },
  });

  // Kept in the history, but does not touch lastSent: the queue keeps its own rhythm
  await createMessage({
    rowKey,
    kind: 'instant',
    by,
    from: ADMIN_SENDER,
    circleId,
    text,
    status: 'sent',
    day: berlinParts(now).day,
    createdAt: now.toISOString(),
    sentAt: new Date().toISOString(),
    delivered,
    recipients,
    held, heldUntil,
  });
  c.context.log(`${who(c)} sent an instant announcement to ${delivered}/${recipients} pagers${held ? `, ${held} later` : ''}`);
  return { jsonBody: { ok: true, delivered, recipients, held, seconds: INSTANT_SECONDS } };
}

// ---------- Queue order, gap and parking ----------

async function queueSettingsAction(c) {
  const gap = Number(c.body.gap);
  if (!queueLib.QUEUE_MODES.includes(c.body.mode) || !queueLib.GAP_CHOICES.includes(gap)) {
    return { status: 400, jsonBody: { error: 'Ungültige Einstellung.' } };
  }
  const settings = { mode: c.body.mode, gap };
  const saved = await queueLib.saveQueueSettings(c.circle.id, settings);
  if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
  c.context.log(`${who(c)} set the queue to ${settings.mode}, gap ${settings.gap} min`);
  return { jsonBody: { ok: true, settings } };
}

// Swaps a message with its neighbour in the queue order (only the two rows change)
async function move(c) {
  const rowKey = String(c.body.rowKey ?? '');
  const queue = await queuedMessages(c.circle.id);
  const i = queue.findIndex((m) => m.rowKey === rowKey);
  if (i < 0) return NO_MESSAGE;
  const j = c.body.direction === 'up' ? i - 1 : c.body.direction === 'down' ? i + 1 : -1;
  if (j < 0 || j >= queue.length) return { status: 400, jsonBody: { error: 'Weiter geht es nicht.' } };

  const a = queue[i];
  const b = queue[j];
  let orderA = sortKey(b);
  const orderB = sortKey(a);
  if (orderA === orderB) orderA += j < i ? -0.5 : 0.5;   // same position (e.g. same millisecond): nudge
  await updateMessage(a, { order: orderA });
  await updateMessage(b, { order: orderB });
  c.context.log(`${who(c)} moved ${a.rowKey} ${c.body.direction}`);
  return { jsonBody: { ok: true } };
}

// Holds one of the page's own queued messages back, until a time or for now
async function park(c) {
  const rowKey = String(c.body.rowKey ?? '');
  const parsed = parseUntil(c.body.until);
  if (parsed.error) return { status: 400, jsonBody: { error: parsed.error } };
  const until = parsed.value;
  const msg = await waitingMessage(c, rowKey, ['queued']);
  if (!msg) return NO_MESSAGE;
  // Only messages from the page: what friends write is never held back
  if (msg.from !== ADMIN_SENDER) return { status: 403, jsonBody: { error: 'Nur eigene Nachrichten lassen sich vormerken.' } };
  try {
    // ETag: not while the timer is delivering it
    await updateMessage(msg, { status: 'parked', parkedUntil: until, parkedAt: new Date().toISOString() }, { etag: msg.etag });
  } catch (err) {
    if (err.statusCode === 412) return JUST_SENT;
    throw err;
  }
  c.context.log(`${who(c)} parked ${rowKey} from ${msg.from}${until ? ' until ' + until : ''}`);
  return { jsonBody: { ok: true, parkedUntil: until || null } };
}

// Puts a parked message back, at the front of the queue
async function unpark(c) {
  const rowKey = String(c.body.rowKey ?? '');
  const msg = await waitingMessage(c, rowKey, ['parked']);
  if (!msg) return { status: 404, jsonBody: { error: 'Diese Nachricht ist nicht vorgemerkt.' } };
  const order = frontOrder(await queuedMessages(c.circle.id));
  await updateMessage(msg, { status: 'queued', order, parkedUntil: '', releasedAt: new Date().toISOString() });
  c.context.log(`${who(c)} released parked ${rowKey} from ${msg.from}`);
  return { jsonBody: { ok: true } };
}

// ---------- Devices ----------

// A device of this circle, or null (other circles' devices, listeners included, are "not found")
async function ownDevice(c) {
  const deviceId = String(c.body.deviceId ?? '');
  const device = deviceId ? await getOrNull(await table('Devices'), 'device', deviceId) : null;
  return device && mine(c, device) ? device : null;
}

// Gives a device its full daily limit again. Today's messages stay in the history, they just
// stop counting (see sentTodayCount). The next day starts fresh anyway.
async function resetLimit(c) {
  const device = await ownDevice(c);
  if (!device) return NO_DEVICE;
  await (await table('Devices')).updateEntity(
    { partitionKey: 'device', rowKey: device.rowKey, limitResetAt: new Date().toISOString() },
    'Merge'
  );
  c.context.log(`${who(c)} reset the daily limit of ${device.rowKey}`);
  return { jsonBody: { ok: true } };
}

// Nickname and icon of a device (Patch 81), only for the device lists of the operator and the
// moderator page: never on the display, the send page or in the app. One value, both can set it.
const NICKNAME_MAX = 24;
const DEVICE_ICONS = ['phone', 'laptop', 'tablet', 'ha', 'pager'];
const defaultIcon = (type) => ({ app: 'phone', ha: 'ha' })[type] || 'pager';
const labelOf = (d) => ({
  nickname: d.nickname || '',
  icon: DEVICE_ICONS.includes(d.icon) ? d.icon : defaultIcon(d.type || 'pager'),
});

// { deviceId, nickname?, icon? }: "" removes the nickname, the icon "" goes back to the default
async function deviceLabel(c) {
  const device = await ownDevice(c);
  if (!device) return NO_DEVICE;
  const patch = {};
  if (c.body.nickname !== undefined) {
    const nickname = String(c.body.nickname ?? '').replace(/\s+/g, ' ').trim();
    if ([...nickname].length > NICKNAME_MAX) return { status: 400, jsonBody: { error: `Der Nickname hat höchstens ${NICKNAME_MAX} Zeichen.` } };
    if (/[\u0000-\u001f\u007f]/.test(nickname)) return { status: 400, jsonBody: { error: 'Der Nickname enthält ungültige Zeichen.' } };
    patch.nickname = nickname;
  }
  if (c.body.icon !== undefined) {
    const icon = String(c.body.icon ?? '');
    if (icon && !DEVICE_ICONS.includes(icon)) return { status: 400, jsonBody: { error: 'Dieses Symbol gibt es nicht.' } };
    patch.icon = icon;
  }
  if (!Object.keys(patch).length) return { status: 400, jsonBody: { error: 'Nichts zu speichern.' } };
  await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: device.rowKey, ...patch }, 'Merge');
  c.context.log(`${who(c)} set ${Object.keys(patch).join(' and ')} of ${device.rowKey}`);
  return { jsonBody: { ok: true, ...labelOf({ ...device, ...patch }) } };
}

// Removes a device from the circle, e.g. before a pager is given away (see lib/devices.js)
async function remove(c) {
  const device = await ownDevice(c);
  if (!device) return NO_DEVICE;
  const deviceId = device.rowKey;

  // Remote reset first, while the device still exists in IoT Hub (only pagers, only if online)
  let online = false;
  if ((device.type || 'pager') === 'pager') {
    try {
      online = (await registry.get(deviceId)).responseBody.connectionState === 'Connected';
    } catch {
      // not readable: remove it without the remote reset
    }
  }
  const reset = online && (await unpairDevices([deviceId], c.context)).has(deviceId);

  let cancelled;
  try {
    cancelled = await removeDevice(deviceId);
  } catch (err) {
    c.context.error(`Could not remove ${deviceId}: ${err.message}`);
    return { status: 503, jsonBody: { error: 'Pager konnte nicht entfernt werden. Bitte gleich erneut versuchen.' } };
  }
  c.context.log(`${who(c)} removed ${deviceId}${reset ? ' (remote reset)' : ''}, cancelled ${cancelled} queued message(s)`);
  return { jsonBody: { ok: true, deviceId, reset, cancelled } };
}

// { deviceId }: a device of another circle may no longer write into this one (Patch 91). What it has
// waiting here is cancelled, it keeps reading along. Only the operator can allow it again.
async function writerRevoke(c) {
  const deviceId = String(c.body.deviceId ?? '');
  const device = deviceId ? await getOrNull(await table('Devices'), 'device', deviceId) : null;
  const writes = device ? await writesOf(device, await allMemberships({ fresh: true })) : [];
  if (!writes.includes(c.circle.id)) return { status: 404, jsonBody: { error: 'Dieses Gerät schreibt hier nicht mit.' } };
  const saved = await setAccess(device, { write: writes.filter((id) => id !== c.circle.id) });
  if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
  const cancelled = await cancelWaiting(deviceId, [c.circle.id]);
  c.context.log(`${who(c)} revoked writing of ${deviceId} in ${c.circle.id}, cancelled ${cancelled} waiting message(s)`);
  return { jsonBody: { ok: true, cancelled } };
}

// ---------- Devices of other circles (Patch 115) ----------

const TOO_MANY = { status: 409, jsonBody: { error: FULL } };
const NOT_HERE = { status: 404, jsonBody: { error: 'Dieses Gerät ist nicht mehr in deinem Circle.' } };

// { deviceId }: a device of another circle the moderator knows by name -> { device, row, rows } or null.
// Those the operator only lets read along stay a number and can't be touched here.
async function knownMember(c) {
  const deviceId = String(c.body.deviceId ?? '');
  const device = deviceId ? await getOrNull(await table('Devices'), 'device', deviceId) : null;
  if (!device || mine(c, device)) return null;
  const rows = await allMemberships({ fresh: true });
  const row = membershipOf(device, c.circle.id, rows);
  return row && (row.known || row.role === MEMBER) ? { device, row, rows } : null;
}

// { deviceId, write }: read and write, or only read along. Giving the right needs the add-on
async function memberSet(c) {
  const m = await knownMember(c);
  if (!m) return NOT_HERE;
  if (typeof c.body.write !== 'boolean') return { status: 400, jsonBody: { error: 'Bitte „Lesen, schreiben“ oder „Nur lesen“ wählen.' } };
  const { write } = c.body;
  const { device, row, rows } = m;
  if (write && row.role !== MEMBER) {
    if (!c.circle.joinAllowed) return { status: 403, jsonBody: { error: 'Das ist für deinen Circle gerade nicht eingeschaltet.' } };
    if (!CAN_WRITE.includes(device.type || 'pager')) return { status: 400, jsonBody: { error: 'Home Assistant kann in anderen Circles nur mitlesen.' } };
    if (await isFull(c.circle.id, { deviceId: device.rowKey, memberships: rows })) return TOO_MANY;
    if (await iotBudget.tooMuch({
      circles: await listCircles(), devices: await deviceRows(), grants: await channelsLib.allGrants(),
      before: rows, after: withMember(rows, device.rowKey, c.circle.id, true),
    })) return { status: 400, jsonBody: { error: 'Damit gingen zu viele Nachrichten über CircleCast. Bitte den Betreiber fragen.' } };
  }
  await setMember(device, c.circle.id, write, row.since);
  const cancelled = !write && row.role === MEMBER ? await cancelWaiting(device.rowKey, [c.circle.id]) : 0;
  c.context.log(`${who(c)} set ${device.rowKey} to ${write ? 'read and write' : 'read'} in ${c.circle.id}${cancelled ? `, cancelled ${cancelled} waiting message(s)` : ''}`);
  return { jsonBody: { ok: true, cancelled } };
}

// { deviceId }: out of this circle. Its home circle and the others stay
async function memberRemove(c) {
  const m = await knownMember(c);
  if (!m) return NOT_HERE;
  await dropMember(m.device.rowKey, c.circle.id);
  const cancelled = await cancelWaiting(m.device.rowKey, [c.circle.id]);
  c.context.log(`${who(c)} removed ${m.device.rowKey} from ${c.circle.id} (not its home), cancelled ${cancelled} waiting message(s)`);
  return { jsonBody: { ok: true, cancelled } };
}

// { join, write } from the page: a PIN for joining needs the add-on. Returns { kind } or { answer }
function pinKind(c) {
  if (c.body?.join !== true) return { kind: { join: false, write: false } };
  if (!c.circle.joinAllowed) return { answer: { status: 403, jsonBody: { error: 'Das ist für deinen Circle gerade nicht eingeschaltet.' } } };
  if (typeof c.body.write !== 'boolean') return { answer: { status: 400, jsonBody: { error: 'Bitte „Lesen, schreiben“ oder „Nur lesen“ wählen.' } } };
  return { kind: { join: true, write: c.body.write } };
}

// { pin, join, write }: what the open PIN is for
async function pairingKind(c) {
  const { kind, answer } = pinKind(c);
  if (answer) return answer;
  if ((!kind.join || kind.write) && await isFull(c.circle.id)) return TOO_MANY;
  return await setPinKind(c.body.pin, c.circle.id, kind) ? { jsonBody: { ok: true } } : { status: 404, jsonBody: { error: 'Diese PIN gilt nicht mehr.' } };
}

// "Gerät hinzufügen": a PIN for this circle, for a new device or with { join, write } for joining
async function pairing(c) {
  const { kind, answer } = pinKind(c);
  if (answer) return answer;
  if (isOperator(c) && c.body?.operator === true && c.circle.private) return { status: 403, jsonBody: { error: 'Dieser Circle ist privat, ein Betreiber-Pager kann nicht dazu.' } };
  // Full (Patch 126): only a PIN to read along still makes sense
  if ((!kind.join || kind.write) && await isFull(c.circle.id)) return TOO_MANY;
  // "Betreiber-Pager" (Patch 88): only from the operator page, never through a moderator link
  const result = await createPin(c.circle.id, { operator: isOperator(c) && c.body?.operator === true, ...kind });
  c.context.log(kind.join ? `${who(c)} created a PIN to join ${c.circle.id}, valid until ${result.expiresAt}` : `${who(c)} created a PIN for ${result.deviceId}, valid until ${result.expiresAt}`);
  return { jsonBody: result };
}

// Whether the PIN was used: the page asks every few seconds while it is shown
async function pairingStatus(c) {
  const status = await pinStatus(c.body.pin, c.circle.id);
  if (!status) return { status: 404, jsonBody: { error: 'PIN nicht gefunden.' } };
  // Who joined from another circle has a name already
  const joined = status.joined && status.deviceId ? await getOrNull(await table('Devices'), 'device', status.deviceId) : null;
  return { jsonBody: { ...status, ...(joined?.nickname ? { nickname: joined.nickname } : {}) } };
}

// ---------- Channels ----------

// The circle's channels (Patch 78b: its moderator runs them): { id, name, tag, color, type, status,
// perDay, maxPerDay, sentToday, subscribers, source, rules, feed }. subscribers (Patch 78): how
// many of the circle's devices get it, never which. feed: last fetch, "Fehler" after 3 failures.
async function circleChannels(circleId, rows = []) {
  const list = [];
  for (const ch of await channelsLib.listChannels({ circleId })) {
    list.push({
      id: ch.id, name: ch.name, tag: ch.tag, color: ch.color, type: ch.type, status: ch.status,
      perDay: ch.perDay, maxPerDay: channelsLib.MAX_PER_DAY,
      sentToday: await channelSentToday(circleId, ch.id),
      subscribers: subscribersOf(rows, circleId, ch.id).length,
      ...(ch.type === 'rss' ? { source: ch.source, rules: ch.rules, feed: await feeds.feedStatus(ch.id) } : {}),
    });
  }
  return list;
}

const CHANNELS_OFF = { status: 403, jsonBody: { error: 'Kanäle sind für euren Circle nicht freigeschaltet.' } };
const NO_CHANNEL = { status: 404, jsonBody: { error: 'Diesen Kanal gibt es in eurem Circle nicht.' } };

// The channel of the request if it belongs to the circle, else an answer
async function ownChannel(c) {
  if (!c.circle.channelsAllowed) return { answer: CHANNELS_OFF };
  const ch = await channelsLib.getChannel(String(c.body.channelId ?? ''));
  return ch && ch.circleId === c.circle.id ? { channel: ch } : { answer: NO_CHANNEL };
}

// How many a day the circle may still turn a channel up to: refused if the IoT Hub could get more
// than its 8,000 messages a day (lib/iot-budget.js). Returns { estimate } or { answer }.
async function checkIot(c, channelId, perDay, current) {
  if (!Number.isInteger(perDay) || perDay <= current) return { estimate: null };
  const estimate = await iotBudget.estimateDaily({
    circles: await listCircles(), devices: await deviceRows(), grants: await channelsLib.allGrants(),
    override: { circleId: c.circle.id, channelId, perDay },
  });
  if (estimate > iotBudget.LIMIT) {
    return { answer: { status: 400, jsonBody: { error: `Damit könnten an einem Tag bis zu ${estimate} IoT-Hub-Nachrichten anfallen, erlaubt sind ${iotBudget.LIMIT}. Bitte weniger wählen.` } } };
  }
  return { estimate };
}
const iotWarning = (estimate) => (estimate > iotBudget.WARN ? `Knapp: bis zu ${estimate} von ${iotBudget.LIMIT} IoT-Hub-Nachrichten am Tag möglich.` : null);

// { channelId, perDay }: how many of the channel's messages the circle gets a day (0 = off)
async function channelSet(c) {
  const { channel, answer } = await ownChannel(c);
  if (answer) return answer;
  const perDay = Number(c.body.perDay);
  const iot = await checkIot(c, channel.id, perDay, channel.perDay);
  if (iot.answer) return iot.answer;
  const { grant: saved, error, status } = await channelsLib.setPerDay(c.circle.id, channel.id, perDay);
  if (error) return { status: status ?? 400, jsonBody: { error } };
  c.context.log(`${who(c)} set channel ${channel.id} to ${saved.perDay} a day`);
  return { jsonBody: { ok: true, perDay: saved.perDay, warning: iotWarning(iot.estimate) } };
}

// { name, tag?, color?, type: "manual" | "rss", source?, rules?, perDay? }: a new channel of the
// circle. perDay (default 3) is set like channel-set; if that is refused, the channel stays off
// and the answer says why ("warning").
async function channelCreate(c) {
  if (!c.circle.channelsAllowed) return CHANNELS_OFF;
  const b = c.body;
  const type = b.type === 'rss' ? 'rss' : 'manual';
  const { channel, error } = await channelsLib.createChannel(c.circle.id, {
    name: b.name, tag: b.tag ?? '', color: b.color ?? '', type,
    ...(type === 'rss' ? { source: b.source ?? '', rules: b.rules ?? {} } : {}),
  });
  if (error) return { status: 400, jsonBody: { error } };
  c.context.log(`${who(c)} created channel ${channel.id} (${type}) in ${c.circle.id}`);
  const perDay = b.perDay === undefined ? 3 : Number(b.perDay);
  if (perDay === 0) return { jsonBody: { ok: true, channel } };
  const set = await channelSet({ ...c, body: { channelId: channel.id, perDay } });
  return { jsonBody: { ok: true, channel: await channelsLib.getChannel(channel.id), warning: set.jsonBody.ok ? set.jsonBody.warning : `Angelegt, aber aus: ${set.jsonBody.error}` } };
}

// { channelId, name?, tag?, color?, status?, source?, rules? }
async function channelUpdate(c) {
  const { channel, answer } = await ownChannel(c);
  if (answer) return answer;
  const patch = Object.fromEntries(['name', 'tag', 'color', 'status', 'source', 'rules'].filter((k) => c.body[k] !== undefined).map((k) => [k, c.body[k]]));
  const { channel: saved, error, status } = await channelsLib.updateChannel(channel.id, patch);
  if (error) return { status: status ?? 400, jsonBody: { error } };
  c.context.log(`${who(c)} updated channel ${channel.id}: ${Object.keys(patch).join(', ')}`);
  return { jsonBody: { ok: true, channel: saved } };
}

// { channelId }: its messages stay in the history until they expire
async function channelDelete(c) {
  const { channel, answer } = await ownChannel(c);
  if (answer) return answer;
  await channelsLib.deleteChannel(channel.id);
  c.context.log(`${who(c)} deleted channel ${channel.id}`);
  return { jsonBody: { ok: true } };
}

// { channelId, text }: a message into a text channel, out with the next dispatch run
async function channelPost(c) {
  const { channel, answer } = await ownChannel(c);
  if (answer) return answer;
  if (channel.type !== 'manual') return { status: 400, jsonBody: { error: 'In diesen Kanal schreibt sein Feed, nicht du.' } };
  if (channel.status !== 'active') return { status: 409, jsonBody: { error: 'Der Kanal ist pausiert.' } };
  const { text, error } = checkText(c.body.text, { maxLength: RULES.maxLength });
  if (error) return { status: 400, jsonBody: { error } };
  const result = await publish(channel.id, { text }, c.context);
  return { jsonBody: { ok: true, queued: result.circles.some((x) => x.queued), reason: result.circles[0]?.reason ?? null } };
}

// { source, rules }: the newest 5 entries of a feed as the pager would show them, before saving
async function channelPreview(c) {
  if (!c.circle.channelsAllowed) return CHANNELS_OFF;
  const { values, error } = channelsLib.validateSource(c.body.source, c.body.rules);
  if (error) return { status: 400, jsonBody: { error } };
  try {
    return { jsonBody: { ok: true, entries: await feeds.previewFeed(values.source, values.rules) } };
  } catch (err) {
    return { status: 400, jsonBody: { error: `Feed nicht lesbar (${err.message}).` } };
  }
}

// ---------- Countdown ----------

// { label, date }: the circle's countdown in the standby; both empty removes it. The pagers of
// the circle get it in their twin, only if it changed.
async function countdownSave(c) {
  const before = { label: c.circle.countdownLabel, date: c.circle.countdownDate };
  const { circle, error } = await saveCircle(c.circle.id, { countdownLabel: c.body.label ?? '', countdownDate: c.body.date ?? '' });
  if (error) return { status: 400, jsonBody: { error } };
  const changed = circle.countdownLabel !== before.label || circle.countdownDate !== before.date;
  const pagers = changed ? await pushCountdown(circle, c.context) : 0;
  c.context.log(`${who(c)} ${circle.countdownDate ? 'set the countdown' : 'removed the countdown'}${changed ? `, sent to ${pagers} pager(s)` : ' (unchanged)'}`);
  return { jsonBody: { ok: true, countdown: circle.countdownDate ? { label: circle.countdownLabel, date: circle.countdownDate, running: !!countdownOf(circle) } : null } };
}

// ---------- Guest links ----------

// { deviceId }: the guest link stops working at once; what it has waiting stays in the queue.
// Creating one is the operator's (functions/manage.js guest-create).
async function guestRevoke(c) {
  const deviceId = String(c.body.deviceId ?? '');
  if (!(await revokeGuest(c.circle.id, deviceId))) return { status: 404, jsonBody: { error: 'Diesen Gäste-Link gibt es nicht.' } };
  c.context.log(`${who(c)} revoked guest link ${deviceId}`);
  return { jsonBody: { ok: true } };
}

// ---------- The circle ----------

// Rules of the circle, the switch for app and Home Assistant, and whether it is private (Patch 120:
// only a moderator, or the operator could open it again). Name, tag, colour and pausing
// are the operator's (operator page, Patch 70). Only the given values change.
const RULE_KEYS = ['maxLength', 'maxPerDay', 'maxWaiting', 'appsAllowed', 'private'];
async function circleSave(c) {
  const patch = Object.fromEntries(RULE_KEYS.filter((k) => c.body[k] !== undefined).map((k) => [k, c.body[k]]));
  if (patch.appsAllowed !== undefined && typeof patch.appsAllowed !== 'boolean') return { status: 400, jsonBody: { error: 'Ungültiger Wert für appsAllowed.' } };
  if (patch.private !== undefined && typeof patch.private !== 'boolean') return { status: 400, jsonBody: { error: 'Ungültiger Wert für private.' } };
  if (patch.private !== undefined && isOperator(c)) return { status: 403, jsonBody: { error: 'Das kann nur der Moderator des Circles ändern.' } };
  if (!Object.keys(patch).length) return { status: 400, jsonBody: { error: 'Nichts zu speichern.' } };
  const { circle, error } = await saveCircle(c.circle.id, patch);
  if (error) return { status: 400, jsonBody: { error } };
  c.context.log(`${who(c)} saved circle rules ${JSON.stringify(patch)}`);
  return { jsonBody: { ok: true, circle } };
}

// "Gefahrenzone": the confirm word is checked here as well, so a stray request can't wipe the circle.
//   scope "pagers" (confirm "ENTFERNEN"): every device of the circle leaves it. Online pagers reset
//     themselves first (unpairDevices: keep Wi-Fi, open the setup portal with the QR code), then
//     each is removed like with "Entfernen" (its waiting messages are cancelled). The circle's
//     open PINs and its "Reihum" turn order are deleted. The history stays. For the default
//     circle the operator also removes devices that are only left in IoT Hub (old test devices).
//   scope "circle" (confirm "ZURÜCKSETZEN"): the same, plus every message of the circle (queue,
//     put aside, history) and its rules and queue settings (back to the defaults). Name, tag,
//     colour and the moderator link stay; so do the app settings, the firmware release and the
//     timer heartbeats.
const RESET_WORDS = { pagers: 'ENTFERNEN', circle: 'ZURÜCKSETZEN' };

// Deletes the rows of a table that belong to this circle
async function deleteOwn(c, tableName, filter) {
  const client = await table(tableName);
  const keys = [];
  for await (const e of client.listEntities({ queryOptions: { filter } })) if (mine(c, e)) keys.push([e.partitionKey, e.rowKey]);
  for (const [pk, rk] of keys) {
    try {
      await client.deleteEntity(pk, rk);
    } catch (err) {
      if (err.statusCode !== 404) throw err;
    }
  }
  return keys.length;
}

async function reset(c) {
  const { circle, context } = c;
  const scope = c.body.scope;
  if (!RESET_WORDS[scope]) return { status: 400, jsonBody: { error: 'Unbekannte Aktion.' } };
  if (String(c.body.confirm ?? '').trim().toUpperCase() !== RESET_WORDS[scope]) {
    return { status: 400, jsonBody: { error: `Zum Bestätigen bitte „${RESET_WORDS[scope]}“ eintippen.` } };
  }

  const ids = new Set();
  for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    if (mine(c, d)) ids.add(d.rowKey);
  }
  const online = new Set();
  try {
    const { responseBody } = await registry.list();
    for (const d of responseBody) {
      if (ids.has(d.deviceId) && d.connectionState === 'Connected') online.add(d.deviceId);
    }
  } catch (err) {
    context.warn(`Reset: IoT Hub device list not readable: ${err.message}`);
  }

  const unpaired = await unpairDevices([...online], context);
  const failed = [];
  for (const deviceId of ids) {
    try {
      await removeDevice(deviceId);
    } catch (err) {
      failed.push(deviceId);
      context.error(`Reset: could not remove ${deviceId}: ${err.message}`);
    }
  }

  const result = { scope, pagers: ids.size - failed.length, reset: unpaired.size, failed: failed.length };
  try {
    result.pins = await deleteOwn(c, 'Pairings', "PartitionKey eq 'pin'");
    const state = await table('State');
    const drop = async (rowKey) => state.deleteEntity('state', rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
    await drop(lastSentKey(circle.id));
    if (scope === 'circle') await drop(`latest-${circle.id}`);   // newest message for app / Home Assistant (messages.js)
    if (scope === 'circle') {
      result.messages = 0;
      for (const m of await listMessages({ circleIds: [circle.id] })) if (await deleteMessage(m)) result.messages++;
      await deleteCircleVaults(circle.id);
      await removeRings(circle.id);
      await resetCircle(circle.id);
    }
  } catch (err) {
    context.error(`Reset (${scope}) stopped after the pagers: ${err.message}`);
    return { status: 503, jsonBody: { error: 'Die Pager sind entfernt, das Aufräumen der übrigen Daten ist fehlgeschlagen. Bitte nochmal ausführen.', result } };
  }

  context.log(`${who(c)} reset (${scope}): removed ${result.pagers} pager(s), ${result.reset} reset remotely, ${result.failed} failed, ` +
    `deleted ${result.pins} PIN(s)${scope === 'circle' ? `, ${result.messages} message(s), queue settings` : ''}`);
  return { status: failed.length ? 207 : 200, jsonBody: { ok: !failed.length, ...result } };
}

// Name of the action in the URL -> handler. GET only for the overview, everything else POST.
const ACTIONS = {
  overview,
  image,
  cancel,
  'send-now': sendNow,
  broadcast,
  instant,
  'queue-settings': queueSettingsAction,
  move,
  park,
  unpark,
  'reset-limit': resetLimit,
  'device-label': deviceLabel,
  remove,
  'writer-revoke': writerRevoke,
  'member-set': memberSet,
  'member-remove': memberRemove,
  'pairing-kind': pairingKind,
  reset,
  pairing,
  'pairing-status': pairingStatus,
  'circle-save': circleSave,
  'guest-revoke': guestRevoke,
  countdown: countdownSave,
  'channel-set': channelSet, 'channel-create': channelCreate, 'channel-update': channelUpdate, 'channel-delete': channelDelete,
  'channel-post': channelPost, 'channel-preview': channelPreview,
};

module.exports = {
  labelOf, DEVICE_ICONS, NICKNAME_MAX, ACTIONS, ADMIN_SENDER, firmwareRows, firmwareStates, INSTANT_SECONDS };
