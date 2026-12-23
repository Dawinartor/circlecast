// The operator page (GET /api/manage, function key): everything across circles.
//   view          circles with numbers, every device, health, firmware release, IoT usage today
//   circle-create / circle-update / circle-delete
//   device-update   move a device to another circle, "receive every circle" for pagers
//   announce-all    an announcement on every device of every circle, right now, 3 minutes
//   addon-set       turn an add-on on or off for the whole platform (lib/addons.js, Patch 86)
// Managing one circle (queue, pagers, rules) stays in lib/circle-admin.js; the operator page
// opens the moderator page for that with the function key ("Moderieren").
const crypto = require('node:crypto');
const { table, registry, getOrNull } = require('./clients');
const { listMessages, createMessage, updateMessage, deleteMessage, legacyCount } = require('./messages');
const { ALL, allMemberships, listenOf, listenersFor, setListen, removeCircleMemberships, dropListen } = require('./memberships');
const { deliverToAll, nudgeHa, ALL_CIRCLES } = require('./delivery');
const { onlineFromSeen, hasHubState } = require('./devices');
const { loadManifest } = require('./firmware');
const { checkText, RULES, berlinParts, isQuiet, sentTodayCount, retentionCutoff } = require('./rules');
const { runHealthChecks } = require('./health-checks');
const iotUsage = require('./iot-usage');
const { twinMessage } = require('./twin-message');
const { readLatest, deleteChannelLatest } = require('./latest');
const { twinValue } = require('./countdown');
const channelsLib = require('./channels');
const iotBudget = require('./iot-budget');
const addons = require('./addons');
const CircleLayout = require('../web/shared/circle-layout');
const {
  DEFAULT_CIRCLE, circleOf, getCircle, listCircles, saveCircle, appsAllowed, createCircle, deleteCircleRow, clearCache: clearCircleCache,
} = require('./circles');
const { ADMIN_SENDER, INSTANT_SECONDS, firmwareStates, labelOf } = require('./circle-admin');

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
  const channels = await channelsLib.listChannels();
  const grants = channels.map((ch) => ({ circleId: ch.circleId, channelId: ch.id, perDay: ch.perDay }));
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
      ...labelOf(d),   // nickname and icon (Patch 81), set here or on the moderator page
      // Operator pager (Patch 88) and when its key was made (null: none); only on this page
      operator: type === 'pager' && d.operator === true,
      operatorKeyAt: type === 'pager' && d.operator === true && d.operatorKeyHash ? d.operatorKeyAt || null : null,
      connected: hasHubState(d) ? state?.connected ?? null : onlineFromSeen(d),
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
      addons: await addons.getAddons(),   // platform switches of the tab "Add-Ons" (Patch 86)
      circles: circles.map((c) => ({
        id: c.id, name: c.name, tag: c.tag, color: c.color, status: c.status, createdAt: c.createdAt,
        appsAllowed: appsAllowed(c), appsSwitch: c.appsAllowed, appsBySetting: c.id === DEFAULT_CIRCLE && process.env.APPS_ALLOWED === 'true',
        modLinkAt: c.modLinkAt, welcomeText: c.welcomeText,
        // Add-ons (Patch 86): ...Allowed = what applies, ...Granted = the circle's own switch
        channelsAllowed: c.channelsAllowed, channelsGranted: c.channelsGranted, guestsAllowed: c.guestsAllowed, guestsGranted: c.guestsGranted,
        // The circle's channels (Patch 78b: the moderator runs them): how many, how many active
        channels: { total: channels.filter((ch) => ch.circleId === c.id).length, active: channels.filter((ch) => ch.circleId === c.id && ch.perDay > 0).length }, rules: { maxPerDay: c.maxPerDay, maxLength: c.maxLength, maxWaiting: c.maxWaiting },
        ...stats.get(c.id),
        listeners: listenersFor(c.id, deviceRows, rows).length,
      })),
      devices,
      announcesToday: messages.filter((m) => m.kind === 'instant' && m.day === today).length,
      legacyMessages: await legacyCount(),   // rows left in the pre-72a partition "msg" (System)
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

const UPDATE_KEYS = ['name', 'tag', 'color', 'status', 'appsAllowed', 'maxPerDay', 'maxLength', 'maxWaiting', 'welcomeText', 'channelsAllowed', 'guestsAllowed'];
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
  await channelsLib.removeCircleChannels(id);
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
    const joinedAt = new Date().toISOString();   // "Im Circle seit" now counts from the move (lib/joined.js)
    const welcomeAt = welcome ? joinedAt : '';
    const welcomed = [...new Set([...before, patch.circleId])].join(',');
    await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, ...patch, joinedAt, welcomeAt, welcomed }, 'Merge');
    await dropListen(deviceId, patch.circleId);   // its new home it hears anyway
    device.circleId = patch.circleId;
    // A pager gets it like after pairing (claim.js): only in the twin, so it can't arrive twice
    // (C2D and twin); the pager shows a message id only once. Without a welcome it gets the new
    // circle's newest message instead, so it doesn't keep showing one of the old circle. A fresh
    // id: the pager ignores ids older than the one it shows. No message in the new circle:
    // { id, clear: true } (Patch 79), firmware v0.8.0 drops what it shows and shows the logo;
    // older firmware ignores it (no text) and keeps the old message.
    const newest = !welcome && type === 'pager' ? await readLatest(patch.circleId, context) : null;
    const fresh = newest && Date.parse(newest.sentAt) >= retentionCutoff();
    const lastMessage = welcome ? { id: `${Date.parse(welcomeAt)}-welcome`, text: target.welcomeText, own: false }
      : fresh ? { id: `${Date.now()}-${newest.rowKey}`, text: newest.text, own: newest.from === deviceId }
      : { id: `${Date.now()}-clear`, clear: true };
    // The new circle's countdown (empty = none) replaces the old one in the same write
    if (type === 'pager') {
      const desired = { countdown: twinValue(target), lastMessage: twinMessage(lastMessage) };
      await registry.updateTwin(deviceId, { properties: { desired } }, '*')
        .catch((err) => context.warn(`Message for ${deviceId} after the move not set: ${err.message}`));
    }
    // Home Assistant linked to IoT Hub fetches the new circle's message right away (Patch 80)
    await nudgeHa([device], context, { bucket: patch.circleId });
  }
  if (listen !== undefined) {
    const saved = await setListen(device, listen);
    if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
    patch.listen = saved.listen;
  }
  // Operator pager (Patch 88): only pagers; off also drops its key
  if (body.operator !== undefined) {
    if (typeof body.operator !== 'boolean') return { status: 400, jsonBody: { error: 'Ungültiger Wert für operator.' } };
    if (body.operator && type !== 'pager') return { status: 400, jsonBody: { error: 'Nur ein Pager kann Betreiber-Pager sein.' } };
    if (body.operator !== (device.operator === true)) {
      const values = body.operator ? { operator: true } : { operator: false, operatorKeyHash: '', operatorKeyAt: '' };
      await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, ...values }, 'Merge');
      patch.operator = body.operator;
    }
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
  // App and Home Assistant fetch it per circle (GET /api/device/latest); kept before the
  // delivery, Home Assistant fetches it right when it is nudged (Patch 80)
  const state = await table('State');
  for (const c of await listCircles()) {
    await state.upsertEntity({ partitionKey: 'state', rowKey: `announce-${c.id}`, id: rowKey, text, until, by: 'operator' }, 'Replace')
      .catch((err) => context.warn(`Announcement not kept for ${c.id}: ${err.message}`));
  }
  const { delivered, recipients, held } = await deliverToAll(() => payload, context, {
    circleId: ALL_CIRCLES, expiresInMs: INSTANT_SECONDS * 1000, appPayload: { type: 'announce', id: rowKey, text, until },
    msg: { rowKey, kind: 'instant', by: 'operator', circleId: ALL_CIRCLES },
  });
  await createMessage({
    rowKey, kind: 'instant', by: 'operator', from: ADMIN_SENDER, circleId: ALL_CIRCLES, text, status: 'sent',
    day: berlinParts(now).day, createdAt: now.toISOString(), sentAt: new Date().toISOString(), delivered, recipients, held,
  });
  context.log(`Admin sent an announcement to all circles: ${delivered}/${recipients} devices`);
  return { jsonBody: { ok: true, delivered, recipients, held, seconds: INSTANT_SECONDS } };
}

// { addon: "channels" | "guests", on }: for every circle at once. Off only rests it: what the
// circles have (channels, subscriptions, guest links) stays and works again once it is back on.
async function addonSet({ body, context }) {
  const { addons: now, error } = await addons.setAddon(String(body.addon ?? ''), body.on);
  if (error) return { status: 400, jsonBody: { error } };
  clearCircleCache();   // the circles carry what applies (lib/circles.js)
  context.log(`Admin turned add-on ${body.addon} ${body.on ? 'on' : 'off'}`);
  return { jsonBody: { ok: true, addons: now } };
}

module.exports = {
  OPERATOR_ACTIONS: {
    'circle-create': circleCreate, 'circle-update': circleUpdate, 'circle-delete': circleDelete, 'device-update': deviceUpdate,
    'announce-all': announceAll, 'addon-set': addonSet,
  },
  view,
};
