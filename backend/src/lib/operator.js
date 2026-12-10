// The operator page (GET /api/manage, function key): everything across circles.
//   view          circles with numbers, every device, health, firmware release, IoT usage today
//   circle-create / circle-update / circle-delete
//   device-update   move a device to another circle, "receive every circle" for pagers
//   announce-all    an announcement on every device of every circle, right now, 3 minutes
// Managing one circle (queue, pagers, rules) stays in lib/circle-admin.js; the operator page
// opens the moderator page for that with the function key ("Moderieren").
const crypto = require('node:crypto');
const { table, registry, getOrNull } = require('./clients');
const { listMessages, createMessage, updateMessage, deleteMessage, legacyCount } = require('./messages');
const { ALL, allMemberships, listenOf, listenersFor, setListen, removeCircleMemberships, dropListen } = require('./memberships');
const { deliverToAll, ALL_CIRCLES } = require('./delivery');
const { onlineFromSeen } = require('./devices');
const { loadManifest } = require('./firmware');
const { checkText, RULES, berlinParts, isQuiet, sentTodayCount, retentionCutoff } = require('./rules');
const { runHealthChecks } = require('./health-checks');
const iotUsage = require('./iot-usage');
const { readLatest, deleteChannelLatest } = require('./latest');
const { twinValue } = require('./countdown');
const channelsLib = require('./channels');
const { publish, sentToday: channelSentToday } = require('./channel-publish');
const iotBudget = require('./iot-budget');
const feeds = require('./feeds');
const CircleLayout = require('../web/shared/circle-layout');
const {
  DEFAULT_CIRCLE, circleOf, getCircle, listCircles, saveCircle, appsAllowed, createCircle, deleteCircleRow,
} = require('./circles');
const { ADMIN_SENDER, INSTANT_SECONDS, firmwareStates } = require('./circle-admin');

const IOT_DAILY = 8000;     // IoT Hub free tier: messages per UTC day
const IOT_WARN = 0.75;      // the operator page warns from here
const WAITING = ['queued', 'parked'];

async function allRows(name, filter) {
  const rows = [];
  for await (const r of (await table(name)).listEntities({ queryOptions: { filter } })) rows.push(r);
  return rows;
}

async function connectionStates() {
  const states = new Map();
  try {
    const { responseBody } = await registry.list();
    for (const d of responseBody) states.set(d.deviceId, { connected: d.connectionState === 'Connected', enabled: d.status === 'enabled' });
  } catch {
    // not readable: online state unknown
  }
  return states;
}

// GET /api/manage/operator: one call for the whole page
async function view({ query, context }) {
  const [circles, deviceRows, messages, states, usage, health] = await Promise.all([
    listCircles(),
    allRows('Devices', "PartitionKey eq 'device'"),
    listMessages({ rowKeyGe: retentionCutoff() }),
    connectionStates(),
    iotUsage.usage(),
    runHealthChecks(context, { summary: false }),
  ]);
  const firmware = await firmwareStates({ fresh: query?.get?.('fresh') === '1', context });
  const [channels, grants] = await Promise.all([channelsLib.listChannels(), channelsLib.allGrants()]);
  const today = berlinParts(new Date()).day;

  const rows = await allMemberships({ fresh: true });
  const devices = [];
  for (const d of deviceRows) {
    const type = d.type || 'pager';
    if (type === 'guest') continue;   // guest links: only counted per circle (guests below)
    const state = states.get(d.rowKey);
    devices.push({
      deviceId: d.rowKey,
      type,
      circleId: circleOf(d),
      listen: await listenOf(d, rows),   // "*" or the circle IDs it reads along in (Patch 72b)
      createdAt: d.createdAt ?? null,
      connected: type === 'pager' ? state?.connected ?? null : onlineFromSeen(d),
      enabled: type === 'pager' ? state?.enabled ?? null : true,
      sentToday: await sentTodayCount(d.rowKey),
      firmware: type === 'pager' ? firmware.get(d.rowKey) ?? null : null,
    });
  }
  devices.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));

  // Numbers per circle, never message texts
  const stats = new Map(circles.map((c) => [c.id, { devices: 0, online: 0, guests: 0, sentToday: 0, waiting: 0, lastActivity: null }]));
  for (const g of deviceRows.filter((d) => d.type === 'guest' && Date.parse(d.expiresAt) > Date.now())) {
    const st = stats.get(circleOf(g));
    if (st) st.guests++;
  }
  for (const d of devices) {
    const st = stats.get(d.circleId);
    if (!st) continue;
    st.devices++;
    if (d.connected) st.online++;
  }
  for (const m of messages) {
    const st = stats.get(circleOf(m));
    if (!st) continue;
    if (WAITING.includes(m.status)) st.waiting++;
    if (m.status === 'sent') {
      if (m.day === today && m.kind !== 'instant') st.sentToday++;
      if (!st.lastActivity || String(m.sentAt) > st.lastActivity) st.lastActivity = m.sentAt;
    }
  }
  const manifest = loadManifest();
  const total = Object.values(usage).reduce((a, b) => a + b, 0);
  return {
    jsonBody: {
      rules: RULES,
      quietNow: isQuiet(),
      health,
      release: manifest ? { version: manifest.version, createdAt: manifest.createdAt ?? null, chips: Object.keys(manifest.builds) } : null,
      iot: { day: iotUsage.utcDay(), total, byBucket: usage, limit: IOT_DAILY, warnAt: Math.round(IOT_DAILY * IOT_WARN) },
      palette: CircleLayout.CIRCLE_COLORS,   // the colours a circle can have (hue slider and white)
      tagMax: CircleLayout.TAG_MAX,
      circles: circles.map((c) => ({
        id: c.id, name: c.name, tag: c.tag, color: c.color, status: c.status, createdAt: c.createdAt,
        appsAllowed: appsAllowed(c), appsSwitch: c.appsAllowed, appsBySetting: c.id === DEFAULT_CIRCLE && process.env.APPS_ALLOWED === 'true',
        modLinkAt: c.modLinkAt, welcomeText: c.welcomeText, channelsAllowed: c.channelsAllowed, rules: { maxPerDay: c.maxPerDay, maxLength: c.maxLength, maxWaiting: c.maxWaiting },
        ...stats.get(c.id),
        listeners: listenersFor(c.id, deviceRows, rows).length,
      })),
      devices,
      announcesToday: messages.filter((m) => m.kind === 'instant' && m.day === today).length,
      legacyMessages: await legacyCount(),   // rows left in the pre-72a partition "msg" (System)
      // Channels (Patch 76): each with its grants per circle and today's messages
      channels: await Promise.all(channels.map(async (ch) => ({
        ...ch,
        feed: ch.type === 'rss' ? await feeds.feedStatus(ch.id) : null,   // Patch 77: last fetch, "Fehler" after 3 failures
        grants: await Promise.all(grants.filter((g) => g.channelId === ch.id).map(async (g) => ({ ...g, sentToday: await channelSentToday(g.circleId, ch.id) }))),
      }))),
      channelLimits: { maxPerDay: channelsLib.MAX_PER_DAY, maxActive: channelsLib.MAX_ACTIVE },
      iotEstimate: { daily: await iotBudget.estimateDaily({ circles, devices: deviceRows, grants }), limit: iotBudget.LIMIT, warn: iotBudget.WARN },
    },
  };
}

// Name, tag, colour; the rules come from the app settings until a moderator changes them
async function circleCreate({ body, context }) {
  const { circle, error } = await createCircle({ name: body.name, tag: body.tag ?? '', color: body.color ?? '' });
  if (error) return { status: 400, jsonBody: { error } };
  context.log(`Admin created circle ${circle.id}`);
  return { jsonBody: { ok: true, circle } };
}

const UPDATE_KEYS = ['name', 'tag', 'color', 'status', 'appsAllowed', 'maxPerDay', 'maxLength', 'maxWaiting', 'welcomeText', 'channelsAllowed'];
async function circleUpdate({ body, context }) {
  const circle = await getCircle(String(body.circleId ?? ''), { fresh: true });
  if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const patch = Object.fromEntries(UPDATE_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  if (!Object.keys(patch).length) return { status: 400, jsonBody: { error: 'Nichts zu speichern.' } };
  const saved = await saveCircle(circle.id, patch);
  if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
  context.log(`Admin updated circle ${circle.id}: ${Object.keys(patch).join(', ')}`);
  return { jsonBody: { ok: true, circle: saved.circle } };
}

// Only an empty circle: no devices and nothing waiting. Takes its PINs, state rows and history with it.
async function circleDelete({ body, context }) {
  const id = String(body.circleId ?? '');
  if (id === DEFAULT_CIRCLE) return { status: 400, jsonBody: { error: 'Der Heimat-Circle bleibt immer.' } };
  if (!(await getCircle(id, { fresh: true }))) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const rows = (await allRows('Devices', "PartitionKey eq 'device'")).filter((d) => circleOf(d) === id);
  const devices = rows.filter((d) => d.type !== 'guest');   // guest links go with the circle
  const messages = await listMessages({ circleIds: [id] });
  if (devices.length) return { status: 409, jsonBody: { error: `Im Circle sind noch ${devices.length} Geräte. Erst entfernen oder umziehen.` } };
  if (messages.some((m) => WAITING.includes(m.status))) return { status: 409, jsonBody: { error: 'Im Circle warten noch Nachrichten.' } };

  const del = async (name, pk, rk) => (await table(name)).deleteEntity(pk, rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  for (const m of messages) await deleteMessage(m);
  for (const g of rows.filter((d) => d.type === 'guest')) await del('Devices', 'device', g.rowKey);
  for (const p of (await allRows('Pairings', "PartitionKey eq 'pin'")).filter((p) => circleOf(p) === id)) await del('Pairings', 'pin', p.rowKey);
  for (const rk of [`lastSent-${id}`, `announce-${id}`, `latest-${id}`]) await del('State', 'state', rk);
  await removeCircleMemberships(id);   // nobody reads along in it any more
  await channelsLib.removeCircleGrants(id);
  await del('State', 'state', `channel-next-${id}`);
  await deleteChannelLatest(id);
  await deleteCircleRow(id);
  context.log(`Admin deleted circle ${id} (${messages.length} message(s) from the history)`);
  return { jsonBody: { ok: true } };
}

// { deviceId, circleId?, listen? }. Moving cancels what the device has waiting in the old circle.
// listen: "*" (every circle, also future ones) or a list of circle IDs it reads along in.
async function deviceUpdate({ body, context }) {
  const deviceId = String(body.deviceId ?? '');
  const devices = await table('Devices');
  const device = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
  if (!device) return { status: 404, jsonBody: { error: 'Dieses Gerät gibt es nicht.' } };
  const type = device.type || 'pager';
  const patch = {};
  let cancelled = 0;

  // What it reads along in: listen "*" | [circleIds]; the old allCircles true/false still works
  let listen = body.listen;
  if (listen === undefined && body.allCircles !== undefined) {
    if (typeof body.allCircles !== 'boolean') return { status: 400, jsonBody: { error: 'Ungültiger Wert für allCircles.' } };
    listen = body.allCircles ? ALL : [];
  }
  if (body.circleId !== undefined) {
    const circle = await getCircle(String(body.circleId), { fresh: true });
    if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
    if (circle.id !== circleOf(device)) {
      for (const m of await listMessages({ circleIds: [circleOf(device)], from: deviceId, status: WAITING })) {
        try {
          await updateMessage(m, { status: 'cancelled', cancelledAt: new Date().toISOString() }, { etag: m.etag });
          cancelled++;
        } catch (err) {
          if (err.statusCode !== 412) throw err;   // the timer is delivering it right now
        }
      }
      patch.circleId = circle.id;
    }
  }
  if (patch.circleId) {
    // The welcome text only in a circle the device has never been in (welcomed: circles it was
    // in, written since 73b; older rows: the circle it is leaving). welcomeAt: when it got it,
    // "" = none; app / Home Assistant show it until a newer message comes (functions/device.js)
    const before = welcomedCircles(device);
    const target = await getCircle(patch.circleId);
    const welcome = !before.includes(patch.circleId) && !!target?.welcomeText;
    const welcomeAt = welcome ? new Date().toISOString() : '';
    const welcomed = [...new Set([...before, patch.circleId])].join(',');
    await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, ...patch, welcomeAt, welcomed }, 'Merge');
    await dropListen(deviceId, patch.circleId);   // its new home it hears anyway
    device.circleId = patch.circleId;
    // A pager gets it like after pairing (claim.js): only in the twin, so it can't arrive twice
    // (C2D and twin); the pager shows a message id only once. Without a welcome it gets the new
    // circle's newest message instead, so it doesn't keep showing one of the old circle. A fresh
    // id: the pager ignores ids older than the one it shows. No message in the new circle: it
    // keeps what it shows (the firmware ignores "lastMessage": null).
    const newest = !welcome && type === 'pager' ? await readLatest(patch.circleId, context) : null;
    const fresh = newest && Date.parse(newest.sentAt) >= retentionCutoff();
    const lastMessage = welcome ? { id: `${Date.parse(welcomeAt)}-welcome`, text: target.welcomeText, own: false }
      : fresh ? { id: `${Date.now()}-${newest.rowKey}`, text: newest.text, own: newest.from === deviceId } : null;
    // The new circle's countdown (empty = none) replaces the old one in the same write
    if (type === 'pager') {
      const desired = { countdown: twinValue(target), ...(lastMessage ? { lastMessage } : {}) };
      await registry.updateTwin(deviceId, { properties: { desired } }, '*')
        .catch((err) => context.warn(`Message for ${deviceId} after the move not set: ${err.message}`));
    }
  }
  if (listen !== undefined) {
    const saved = await setListen(device, listen);
    if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
    patch.listen = saved.listen;
  }
  if (!Object.keys(patch).length) return { jsonBody: { ok: true, unchanged: true } };
  context.log(`Admin updated ${deviceId}: ${JSON.stringify(patch)}${cancelled ? `, cancelled ${cancelled} waiting message(s)` : ''}`);
  return { jsonBody: { ok: true, cancelled } };
}

// Circles a device has been in (for the welcome text): "welcomed", or the current one on rows from before 73b
function welcomedCircles(device) {
  const list = String(device.welcomed ?? '').split(',').filter(Boolean);
  return list.length ? list : [circleOf(device)];
}

// Every device of every circle, right now, for 3 minutes (with the two CircleCast circles allowed)
async function announceAll({ body, context }) {
  const { text, error } = checkText(body.text, { admin: true, maxLength: RULES.maxLength, announce: true });
  if (error) return { status: 400, jsonBody: { error } };
  const now = new Date();
  const rowKey = `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;
  const payload = JSON.stringify({ id: rowKey, text, own: false, showSeconds: INSTANT_SECONDS });
  const until = new Date(now.getTime() + INSTANT_SECONDS * 1000).toISOString();
  const { delivered, recipients, held } = await deliverToAll(() => payload, context, {
    circleId: ALL_CIRCLES, expiresInMs: INSTANT_SECONDS * 1000, appPayload: { type: 'announce', id: rowKey, text, until },
    msg: { rowKey, kind: 'instant', by: 'operator', circleId: ALL_CIRCLES },
  });
  // App and Home Assistant fetch it per circle (GET /api/device/latest)
  const state = await table('State');
  for (const c of await listCircles()) {
    await state.upsertEntity({ partitionKey: 'state', rowKey: `announce-${c.id}`, id: rowKey, text, until, by: 'operator' }, 'Replace')
      .catch((err) => context.warn(`Announcement not kept for ${c.id}: ${err.message}`));
  }
  await createMessage({
    rowKey, kind: 'instant', by: 'operator', from: ADMIN_SENDER, circleId: ALL_CIRCLES, text, status: 'sent',
    day: berlinParts(now).day, createdAt: now.toISOString(), sentAt: new Date().toISOString(), delivered, recipients, held,
  });
  context.log(`Admin sent an announcement to all circles: ${delivered}/${recipients} devices`);
  return { jsonBody: { ok: true, delivered, recipients, held, seconds: INSTANT_SECONDS } };
}

// ---------- Channels (Patch 76) ----------

async function channelCreate({ body, context }) {
  const type = body.type === 'rss' ? 'rss' : 'manual';
  const { channel, error } = await channelsLib.createChannel({
    name: body.name, tag: body.tag ?? '', color: body.color ?? '', type,
    ...(type === 'rss' ? { source: body.source ?? '', rules: body.rules ?? {} } : {}),
  });
  if (error) return { status: 400, jsonBody: { error } };
  context.log(`Admin created channel ${channel.id}`);
  return { jsonBody: { ok: true, channel } };
}

async function channelUpdate({ body, context }) {
  const patch = Object.fromEntries(['name', 'tag', 'color', 'status', 'source', 'rules'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  const { channel, error, status } = await channelsLib.updateChannel(String(body.channelId ?? ''), patch);
  if (error) return { status: status ?? 400, jsonBody: { error } };
  context.log(`Admin updated channel ${channel.id}: ${Object.keys(patch).join(', ')}`);
  return { jsonBody: { ok: true, channel } };
}

async function channelDelete({ body, context }) {
  const id = String(body.channelId ?? '');
  if (!(await channelsLib.getChannel(id))) return { status: 404, jsonBody: { error: 'Diesen Kanal gibt es nicht.' } };
  const grants = await channelsLib.deleteChannel(id);
  context.log(`Admin deleted channel ${id} (${grants} grant(s))`);
  return { jsonBody: { ok: true } };
}

// { circleId, channelId, maxPerDay }: what the circle may get at most (0 = no grant)
async function channelGrant({ body, context }) {
  const circle = await getCircle(String(body.circleId ?? ''), { fresh: true });
  if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const channel = await channelsLib.getChannel(String(body.channelId ?? ''));
  if (!channel) return { status: 404, jsonBody: { error: 'Diesen Kanal gibt es nicht.' } };
  const { grant, error } = await channelsLib.setGrant(circle.id, channel.id, body.maxPerDay);
  if (error) return { status: 400, jsonBody: { error } };
  context.log(`Admin set channel ${channel.id} for ${circle.id} to at most ${grant?.maxPerDay ?? 0} a day`);
  return { jsonBody: { ok: true, grant } };
}

// { source, rules }: the newest 5 entries of a feed as the pager would show them, before saving
async function channelPreview({ body }) {
  const { values, error } = channelsLib.validateSource(body.source, body.rules);
  if (error) return { status: 400, jsonBody: { error } };
  try {
    return { jsonBody: { ok: true, entries: await feeds.previewFeed(values.source, values.rules) } };
  } catch (err) {
    return { status: 400, jsonBody: { error: `Feed nicht lesbar (${err.message}).` } };
  }
}

// { channelId, text }: a message into a manual channel; it goes to every circle that has it active
async function channelPost({ body, context }) {
  const channel = await channelsLib.getChannel(String(body.channelId ?? ''));
  if (!channel) return { status: 404, jsonBody: { error: 'Diesen Kanal gibt es nicht.' } };
  if (channel.type !== 'manual') return { status: 400, jsonBody: { error: 'In diesen Kanal schreibt seine Quelle, nicht du.' } };
  if (channel.status !== 'active') return { status: 409, jsonBody: { error: 'Der Kanal ist pausiert.' } };
  const { text, error } = checkText(body.text, { maxLength: RULES.maxLength });
  if (error) return { status: 400, jsonBody: { error } };
  const result = await publish(channel.id, { text }, context);
  return { jsonBody: { ok: true, ...result } };
}

module.exports = {
  OPERATOR_ACTIONS: { 'circle-create': circleCreate, 'circle-update': circleUpdate, 'circle-delete': circleDelete, 'device-update': deviceUpdate, 'announce-all': announceAll,
    'channel-create': channelCreate, 'channel-update': channelUpdate, 'channel-delete': channelDelete, 'channel-grant': channelGrant, 'channel-post': channelPost,
    'channel-preview': channelPreview },
  view,
};
