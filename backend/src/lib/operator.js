// The operator page (GET /api/manage, function key): everything across circles.
//   view          circles with numbers, every device, health, firmware release, IoT usage today
//   circle-create / circle-update / circle-delete
//   circle-delete-force   a circle with everything in it, devices included (tab System, "Entwickler")
//   migrate-inner   once: the first circle becomes a circle like any other (lib/migrate-inner.js)
//   device-update   move a device to another circle, "receive every circle" for pagers
//   announce-all    an announcement on every device of every circle, right now, 3 minutes
//   addon-set       turn an add-on on or off for the whole platform (lib/addons.js, Patch 86)
//   help-*, faq-*    the tab "Hilfe": requests with their history, questions and answers (lib/help.js, Patch 96)
//   tip-release     show a tip "Neu in CircleCast" to everyone, or take it back (lib/tips.js, Patch 94)
// Managing one circle (queue, pagers, rules) stays in lib/circle-admin.js; the operator page
// opens the moderator page for that with the function key ("Moderieren").
const crypto = require('node:crypto');
const { table, registry, getOrNull } = require('./clients');
const { listMessages, createMessage, updateMessage, deleteMessage } = require('./messages');
const { CAN_WRITE, writingIn, allMemberships, listenOf, restingIn, listenersFor, writesOf, writersFor, setAccess, removeCircleMemberships, dropListen } = require('./memberships');
const { deliverToAll, nudgeHa, ALL_CIRCLES } = require('./delivery');
const { MAX_DEVICES, FULL, isFull } = require('./circle-size');
const { onlineFromSeen, hasHubState, removeDevice, cancelWaiting, unpairDevices } = require('./devices');
const { migrateInner } = require('./migrate-inner');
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
const tips = require('./tips');
const help = require('./help');
const { checkName, allModerators, removeModerator, removeCircleModerators } = require('./mod-token');
const { createInvite, openInvites, dropInvite, dropCircleInvites } = require('./invites');
const { contentOf, deleteCircleVaults } = require('./vault');
const { removeRings } = require('./rings-store');
const CircleLayout = require('../web/shared/circle-layout');
const {
  FIRST_CIRCLE, circleOf, getCircle, listCircles, saveCircle, isMigrated, createCircle, deleteCircleRow, clearCache: clearCircleCache,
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
    const write = await writesOf(d, rows);
    const reads = await listenOf(d, rows);
    devices.push({
      deviceId: d.rowKey,
      type,
      circleId: circleOf(d),
      listen: Array.isArray(reads) ? reads.filter((id) => !write.includes(id)) : reads,   // "*" or the circle IDs it only reads along in (Patch 72b)
      resting: [...await restingIn(d, rows)],   // private circles it has a row for but does not hear (Patch 120)
      write,   // the circle IDs it also writes into (Patch 91)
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
  const moderators = await allModerators(await allRows('Circles', "PartitionKey eq 'circle'"));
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
      helpOpen: await help.openCount(),   // open requests, for the tab "Hilfe" (Patch 96)
      tips: await tips.getReleased({ fresh: true }),   // { <tip id>: released at } (Patch 94)
      invites: await openInvites(),   // invitations to moderate nobody has used yet (Patch 118)
      circles: circles.map((c) => ({
        id: c.id, name: c.name, tag: c.tag, color: c.color, status: c.status, createdAt: c.createdAt,
        appsAllowed: c.appsAllowed, private: c.private,
        moderators: moderators.get(c.id) ?? [],   // [{ id, name, createdAt, lastSeen }] (Patch 118)
        welcomeText: c.welcomeText,
        // Add-ons (Patch 86): ...Allowed = what applies, ...Granted = the circle's own switch
        channelsAllowed: c.channelsAllowed, channelsGranted: c.channelsGranted, guestsAllowed: c.guestsAllowed, guestsGranted: c.guestsGranted,
        imagesAllowed: c.imagesAllowed, imagesGranted: c.imagesGranted, tipsGranted: c.tipsGranted, helpGranted: c.helpGranted, joinGranted: c.joinGranted,
        vaultGranted: c.vaultGranted, vaultPerDay: c.vaultPerDay, ringsGranted: c.ringsGranted,
        players: writingIn(c.id, deviceRows, rows).filter((d) => CAN_WRITE.includes(d.type || 'pager')).length,   // who would have a cable (Patch 133)
        // The circle's channels (Patch 78b: the moderator runs them): how many, how many active
        channels: { total: channels.filter((ch) => ch.circleId === c.id).length, active: channels.filter((ch) => ch.circleId === c.id && ch.perDay > 0).length }, rules: { maxPerDay: c.maxPerDay, maxLength: c.maxLength, maxWaiting: c.maxWaiting },
        ...stats.get(c.id),
        // Devices of other circles: writers may write, listeners only read along
        writers: writersFor(c.id, deviceRows, rows).length,
        listeners: listenersFor(c, deviceRows, rows).length - writersFor(c.id, deviceRows, rows).length,
      })),
      devices,
      announcesToday: messages.filter((m) => m.kind === 'instant' && m.day === today).length,
      migrationPending: !(await isMigrated()),   // migrate-inner has not run yet (Patch 90)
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

// Whether secret messages could bring more than IoT Hub's free tier has a day, or null
async function vaultTooMuch(circle, patch) {
  const circles = await listCircles();
  const args = { devices: await allRows('Devices', "PartitionKey eq 'device'"), grants: await channelsLib.allGrants(), memberships: await allMemberships({ fresh: true }) };
  const on = (await addons.getAddons()).vault;
  const next = { ...circle, vaultAllowed: on && (patch.vaultAllowed ?? circle.vaultGranted), vaultPerDay: Number(patch.vaultPerDay ?? circle.vaultPerDay) };
  const after = await iotBudget.estimateDaily({ ...args, circles: circles.map((c) => (c.id === circle.id ? next : c)) });
  return after > iotBudget.LIMIT && after > await iotBudget.estimateDaily({ ...args, circles })
    ? `Das wären im schlimmsten Fall ${after} IoT-Nachrichten am Tag, mehr als ${iotBudget.LIMIT} gehen nicht.` : null;
}

const UPDATE_KEYS = ['name', 'tag', 'color', 'status', 'appsAllowed', 'maxPerDay', 'maxLength', 'maxWaiting', 'welcomeText', 'channelsAllowed', 'guestsAllowed', 'imagesAllowed', 'tipsAllowed', 'helpAllowed', 'joinAllowed', 'vaultAllowed', 'vaultPerDay', 'ringsAllowed'];
async function circleUpdate({ body, context }) {
  const circle = await getCircle(String(body.circleId ?? ''), { fresh: true });
  if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const patch = Object.fromEntries(UPDATE_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  if (!Object.keys(patch).length) return { status: 400, jsonBody: { error: 'Nichts zu speichern.' } };
  if (patch.vaultAllowed === true || patch.vaultPerDay !== undefined) {   // secret messages are the dearest (Patch 133)
    const problem = await vaultTooMuch(circle, patch);
    if (problem) return { status: 409, jsonBody: { error: problem } };
  }
  const saved = await saveCircle(circle.id, patch);
  if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
  context.log(`Admin updated circle ${circle.id}: ${Object.keys(patch).join(', ')}`);
  return { jsonBody: { ok: true, circle: saved.circle } };
}

// Why a circle can't go at all, or null: the last one stays, and "inner" only goes after the
// migration (before that it exists without a row and would be back at once)
async function undeletable(id) {
  if (id === FIRST_CIRCLE && !(await isMigrated())) return 'Bitte zuerst die Umstellung ausführen (Tab System).';
  if ((await listCircles()).length <= 1) return 'Der letzte Circle lässt sich nicht löschen.';
  return null;
}

// What belongs to a circle besides its devices and messages: guest links, PINs, who reads along,
// channels (with feed state and subscriptions), its State rows and last its own row (rules,
// moderator link, countdown, welcome text). rows: the circle's rows in Devices.
async function removeCircleData(id, rows) {
  const del = async (name, pk, rk) => (await table(name)).deleteEntity(pk, rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  for (const g of rows.filter((d) => d.type === 'guest')) await del('Devices', 'device', g.rowKey);
  await deletePins(id);
  for (const rk of [`lastSent-${id}`, `announce-${id}`, `latest-${id}`]) await del('State', 'state', rk);
  await removeCircleMemberships(id);   // nobody reads along in it any more
  await removeCircleModerators(id);
  await dropCircleInvites(id);
  await channelsLib.removeCircleChannels(id);
  await del('State', 'state', `channel-next-${id}`);
  await deleteChannelLatest(id);
  await deleteCircleVaults(id);
  await removeRings(id);
  await deleteCircleRow(id);
}

async function deletePins(id) {
  const pairings = await table('Pairings');
  for (const p of (await allRows('Pairings', "PartitionKey eq 'pin'")).filter((p) => circleOf(p) === id)) {
    await pairings.deleteEntity('pin', p.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
  }
}

const circleRows = async (id) => (await allRows('Devices', "PartitionKey eq 'device'")).filter((d) => circleOf(d) === id);

// Only an empty circle: no devices and nothing waiting. Takes its PINs, state rows and history with it.
async function circleDelete({ body, context }) {
  const id = String(body.circleId ?? '');
  if (!(await getCircle(id, { fresh: true }))) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const blocked = await undeletable(id);
  if (blocked) return { status: 409, jsonBody: { error: blocked } };
  const rows = await circleRows(id);
  const devices = rows.filter((d) => d.type !== 'guest');   // guest links go with the circle
  const messages = await listMessages({ circleIds: [id] });
  if (devices.length) return { status: 409, jsonBody: { error: `Im Circle sind noch ${devices.length} Geräte. Erst entfernen oder umziehen.` } };
  if (messages.some((m) => WAITING.includes(m.status))) return { status: 409, jsonBody: { error: 'Im Circle warten noch Nachrichten.' } };

  for (const m of messages) await deleteMessage(m);
  await removeCircleData(id, rows);
  context.log(`Admin deleted circle ${id} (${messages.length} message(s) from the history)`);
  return { jsonBody: { ok: true } };
}

// { circleId } only counts what would go. { circleId, confirm } does it: confirm is the circle's
// tag (its name if it has none). Its devices are removed like with "Entfernen": pagers that are
// online reset themselves, app and Home Assistant lose their token. Devices of other circles
// only stop reading along. Waiting messages are cancelled, the history expires with the retention.
// If a device can't be removed, the circle stays (paused) and the action can be run again.
async function circleDeleteForce({ body, context }) {
  const id = String(body.circleId ?? '');
  const circle = await getCircle(id, { fresh: true });
  if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const blocked = await undeletable(id);
  if (blocked) return { status: 409, jsonBody: { error: blocked } };

  const word = circle.tag || circle.name;
  const rows = await circleRows(id);
  const devices = rows.filter((d) => d.type !== 'guest');
  const count = (type) => devices.filter((d) => (d.type || 'pager') === type).length;
  if (body.confirm === undefined) {
    const members = await allMemberships({ fresh: true });
    const counts = {
      pagers: count('pager'), apps: count('app'), ha: count('ha'),
      operatorPagers: devices.filter((d) => d.operator === true).length,
      listeners: listenersFor(circle, await allRows('Devices', "PartitionKey eq 'device'"), members).length,
      waiting: (await listMessages({ circleIds: [id], status: WAITING })).length,
      channels: (await channelsLib.listChannels({ circleId: id })).length,
      guests: rows.length - devices.length,
    };
    return { jsonBody: { ok: true, preview: true, name: circle.name, word, counts } };
  }
  if (String(body.confirm).trim().toUpperCase() !== word.toUpperCase()) {
    return { status: 400, jsonBody: { error: `Zum Bestätigen bitte „${word}“ eintippen.` } };
  }

  // Nobody sends, joins or gets anything any more while it is taken apart
  const paused = await saveCircle(id, { status: 'paused' });
  if (paused.error) return { status: 409, jsonBody: { error: paused.error } };
  await deletePins(id);
  const states = await connectionStates();
  const online = devices.filter((d) => (d.type || 'pager') === 'pager' && states.get(d.rowKey)?.connected).map((d) => d.rowKey);
  const unpaired = await unpairDevices(online, context);
  let failed = 0;
  for (const d of devices) {
    try {
      await removeDevice(d.rowKey);
    } catch (err) {
      failed++;
      context.error(`Forced delete of ${id}: could not remove ${d.rowKey}: ${err.message}`);
    }
  }
  const result = { devices: devices.length - failed, reset: unpaired.size, failed };
  if (failed) {
    return { status: 503, jsonBody: { error: `${failed} Gerät(e) ließen sich nicht entfernen. Der Circle ist pausiert, bitte gleich nochmal löschen.`, ...result } };
  }
  // Left over: messages of guests, the moderator or operator pagers of other circles
  let cancelled = 0;
  for (const m of await listMessages({ circleIds: [id], status: WAITING })) {
    try {
      await updateMessage(m, { status: 'cancelled', cancelledAt: new Date().toISOString() }, { etag: m.etag });
      cancelled++;
    } catch (err) {
      if (err.statusCode !== 412 && err.statusCode !== 404) throw err;   // the timer is delivering it right now
    }
  }
  await removeCircleData(id, rows);
  context.log(`Admin force-deleted circle ${id}: ${result.devices} device(s), ${result.reset} reset remotely, cancelled ${cancelled} more waiting message(s)`);
  return { jsonBody: { ok: true, ...result } };
}

// ---------- Moderators (Patch 118) ----------
// { circleId, modId }: this one loses the access at once, the others and the circle stay
async function modRemove({ body, context }) {
  const circle = await getCircle(String(body.circleId ?? ''), { fresh: true });
  const modId = String(body.modId ?? '');
  if (!circle || !/^(first|[0-9a-f]{8})$/.test(modId)) return { status: 404, jsonBody: { error: 'Diesen Moderator gibt es nicht mehr.' } };
  await removeModerator(circle.id, modId);
  context.log(`Admin removed moderator ${modId} of ${circle.id}`);
  return { jsonBody: { ok: true } };
}
// { name, circleId? }: without a circle the person makes one of their own (Patch 119). Answers the link once, never logged
async function inviteCreate({ body, context, request }) {
  const { name, error } = checkName(body.name);
  if (error) return { status: 400, jsonBody: { error } };
  const circle = body.circleId === undefined ? null : await getCircle(String(body.circleId), { fresh: true });
  if (body.circleId !== undefined && !circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
  const { id, token, expiresAt } = await createInvite({ name, circleId: circle?.id });
  context.log(`Admin created invitation ${id} for ${circle ? circle.id : 'a new circle'}, valid until ${expiresAt}`);
  return { jsonBody: { ok: true, id, expiresAt, url: `${new URL(request.url).origin}/api/mod#${token}` } };
}
async function inviteDrop({ body, context }) {
  const id = String(body.id ?? '');
  if (!/^[0-9a-f]{8}$/.test(id)) return { status: 400, jsonBody: { error: 'Diese Einladung gibt es nicht.' } };
  await dropInvite(id);
  context.log(`Admin took back invitation ${id}`);
  return { jsonBody: { ok: true } };
}

// { run: true } does it, anything else only counts
async function migrateAction({ body, context }) {
  const result = await migrateInner({ run: body.run === true, context });
  return { status: result.failed ? 503 : 200, jsonBody: { ok: !result.failed, ...result,
    ...(result.failed ? { error: 'Einige Geräte wurden gerade geändert. Bitte nochmal ausführen.' } : {}) } };
}

// { deviceId, circleId?, listen?, write? }. Moving cancels what the device has waiting in the old
// circle; its rights in other circles stay. listen: "*" (every circle, also future ones) or a list
// of circle IDs it only reads along in. write: a list of circle IDs it also writes into (Patch 91);
// what waits in a circle it may no longer write into is cancelled.
async function deviceUpdate({ body, context }) {
  const deviceId = String(body.deviceId ?? '');
  const devices = await table('Devices');
  const device = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
  if (!device) return { status: 404, jsonBody: { error: 'Dieses Gerät gibt es nicht.' } };
  const type = device.type || 'pager';
  const patch = {};
  let cancelled = 0;

  if (body.circleId !== undefined) {
    const circle = await getCircle(String(body.circleId), { fresh: true });
    if (!circle) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
    if (circle.id !== circleOf(device)) {
      if (circle.private && (device.operator === true || body.operator === true)) return { status: 403, jsonBody: { error: 'Dieser Circle ist privat, ein Betreiber-Pager kann nicht dazu.' } };
      if (await isFull(circle.id, { deviceId })) return { status: 409, jsonBody: { error: FULL } };
      cancelled += await cancelWaiting(deviceId, [circleOf(device)]);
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
      : fresh ? { id: `${Date.now()}-${newest.rowKey}`, ...(await contentOf({ ...newest, vault: !!newest.vault }, patch.circleId)), own: newest.from === deviceId }
      : { id: `${Date.now()}-clear`, clear: true };
    // The new circle's countdown (empty = none) replaces the old one in the same write
    if (type === 'pager') {
      const desired = { countdown: twinValue(target), lastMessage: twinMessage(lastMessage) };
      await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, shownKey: lastMessage.id }, 'Merge');
      await registry.updateTwin(deviceId, { properties: { desired } }, '*')
        .catch((err) => context.warn(`Message for ${deviceId} after the move not set: ${err.message}`));
    }
    // Home Assistant linked to IoT Hub fetches the new circle's message right away (Patch 80)
    await nudgeHa([device], context, { bucket: patch.circleId });
  }
  if (body.listen !== undefined || body.write !== undefined) {
    for (const id of Array.isArray(body.write) ? new Set(body.write.map(String)) : []) {
      if (await isFull(id, { deviceId })) return { status: 409, jsonBody: { error: `„${(await getCircle(id))?.name ?? id}“ ist voll, mehr als ${MAX_DEVICES} Geräte gehen nicht.` } };
    }
    const saved = await setAccess(device, { listen: body.listen, write: body.write });
    if (saved.error) return { status: 400, jsonBody: { error: saved.error } };
    patch.listen = saved.listen;
    patch.write = saved.write;
    if (saved.revoked.length) cancelled += await cancelWaiting(deviceId, saved.revoked);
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

// { id, on }: after its patch is accepted, a tip goes from draft to everyone
async function tipRelease({ body, context }) {
  const { released, error } = await tips.setReleased(String(body.id ?? ''), body.on);
  if (error) return { status: 400, jsonBody: { error } };
  context.log(`Admin ${body.on ? 'released' : 'took back'} tip ${body.id}`);
  return { jsonBody: { ok: true, tips: released } };
}

// The tab "Hilfe" (lib/help.js). run: returns what goes into the answer, or { status, error }.
// The logs name the request, never its text.
const helpAction = (done, run) => async ({ body, context }) => {
  const { status, error, ...result } = await run(body);
  if (error) return { status, jsonBody: { error } };
  if (done) context.log(`Admin ${done} ${body.id ?? ''}`.trim());
  return { jsonBody: { ok: true, ...result } };
};
const HELP_ACTIONS = {
  'help-list': helpAction('', async () => ({ requests: await help.allRequests(), faq: await help.listFaq({ fresh: true }), topics: help.TOPICS })),
  'help-history': helpAction('', async (b) => ({ history: await help.history(String(b.id ?? '')) })),
  'help-answer': helpAction('answered request', (b) => help.answer(b.id, b.text)),
  'help-close': helpAction('closed request', (b) => help.close(b.id)),
  'help-reopen': helpAction('reopened request', (b) => help.reopen(b.id)),
  'help-note': helpAction('added a note to request', (b) => help.note(b.id, b.text)),
  'help-delete': helpAction('deleted request', (b) => help.remove(b.id)),
  'faq-save': helpAction('saved question', (b) => help.saveFaq(b)),
  'faq-delete': helpAction('deleted question', (b) => help.deleteFaq(b.id)),
  'faq-up': helpAction('moved question', (b) => help.moveFaqUp(b.id)),
  'faq-suggest': helpAction('added the suggested questions', () => help.suggestFaq()),
};

module.exports = {
  OPERATOR_ACTIONS: {
    'mod-remove': modRemove, 'invite-create': inviteCreate, 'invite-drop': inviteDrop,
    'circle-create': circleCreate, 'circle-update': circleUpdate, 'circle-delete': circleDelete,
    'circle-delete-force': circleDeleteForce, 'migrate-inner': migrateAction, 'device-update': deviceUpdate,
    'announce-all': announceAll, 'addon-set': addonSet, 'tip-release': tipRelease, ...HELP_ACTIONS,
  },
  view,
};
