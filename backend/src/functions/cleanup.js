// Daily cleanup at 06:30 Europe/Berlin, before quiet hours end:
//   Devices   pagers offline (apps / Home Assistant not seen) for more than DEVICE_OFFLINE_DAYS are removed, like "Entfernen"
//   Guests    guest send links past their expiresAt (lib/guests.js); their waiting messages stay
//   IoT Hub   devices without a row in Devices (they belong to no circle), once two runs at least
//             ORPHAN_WAIT_HOURS apart have found them
//   Copies    State "send-<sendId>" of a message into several circles (Patch 88) older than RETENTION_DAYS
//   Pairings  PINs past their 15 minutes, redeemed or not (a redeemed pager is in Devices)
//   Throttle  failed-PIN and moderator-link counters whose minute is long over, IoT usage counters older than a week
//   Vaults    secret messages a day after their 24 hours, or when their message is gone (lib/vault.js)
//   Rings     counts the finished days of every circle from the history (lib/rings-store.js), before
//             the messages go; if that fails they stay until the next run
//   Messages  sent and cancelled messages older than RETENTION_DAYS; queued and parked ones always stay
//   Twins     "lastMessage" older than RETENTION_DAYS is removed; "retentionDays" is kept in
//             sync, so the pagers drop their stored message after the same time, and "quiet"
//             (QUIET_FROM / QUIET_UNTIL), so their standby follows the quiet hours; leftovers that
//             only make each twin read cost more (old standby "show", installed OTA offer) go
// Logs only counts, never message texts: Application Insights keeps logs for 90 days.
// POST /api/manage/cleanup (function key) runs it right away, e.g. for testing.
const { removeLegacy } = require('../lib/channels');
const { app } = require('@azure/functions');
const { odata } = require('@azure/data-tables');
const { table, registry, getOrNull, deleteWhere } = require('../lib/clients');
const { queryTwins } = require('../lib/twins');
const { pairedDeviceIds } = require('../lib/delivery');
const iotUsage = require('../lib/iot-usage');
const { beat } = require('../lib/heartbeat');
const { removeDevice, unpairDevices } = require('../lib/devices');
const { deleteOrphans } = require('../lib/images');
const { deleteOldVaults } = require('../lib/vault');
const { RULES, quietTwin, berlinParts, retentionCutoff, messageTime } = require('../lib/rules');
const { deleteOldInvites } = require('../lib/invites');
const { deleteExpiredGuests } = require('../lib/guests');
const { countFinishedDays } = require('../lib/rings-store');
const { deleteOldSendStates } = require('../lib/send-targets');

const DAY_MS = 24 * 60 * 60_000;
const DEVICE_OFFLINE_DAYS = 60;
const ORPHAN_WAIT_HOURS = 20;
const ORPHANS = 'hub-orphans';   // State row: { ids: JSON { <deviceId>: first seen (ISO) } }
const THROTTLE_KEEP_MS = 60 * 60_000;
const IOT_USAGE_KEEP_DAYS = 7;   // per-circle IoT counters (lib/iot-usage.js)
const CLEANUP_HOUR = 6;   // Europe/Berlin, the timer fires at :30

// Newest sign of life of a device: last activity or state change in IoT Hub (pagers), its last
// call (app, Home Assistant: lastSeen), or the pairing.
// IoT Hub reports "0001-01-01T00:00:00Z" for "never", which simply loses here.
function lastSeen(entry, hubDevice) {
  const times = [Date.parse(entry.createdAt), Date.parse(entry.lastSeen)];
  if (hubDevice) times.push(Date.parse(hubDevice.lastActivityTime), Date.parse(hubDevice.connectionStateUpdatedTime));
  return Math.max(0, ...times.filter(Number.isFinite));
}

async function removeOfflineDevices(context) {
  let hubDevices;
  try {
    ({ responseBody: hubDevices } = await registry.list());
  } catch (err) {
    // Without the online state nobody gets removed
    context.warn(`Cleanup: IoT Hub registry not readable, no devices removed: ${err.message}`);
    return 0;
  }
  const byId = new Map(hubDevices.map((d) => [d.deviceId, d]));
  const limit = Date.now() - DEVICE_OFFLINE_DAYS * DAY_MS;
  const devices = await table('Devices');
  const stale = [];
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    if (d.type === 'guest') continue;   // they expire on their own (deleteExpiredGuests)
    const hub = byId.get(d.rowKey);
    if (hub?.connectionState === 'Connected') continue;
    const seen = lastSeen(d, hub);
    if (seen < limit) stale.push({ deviceId: d.rowKey, seen });
  }
  let removed = 0;
  for (const d of stale) {
    try {
      const cancelled = await removeDevice(d.deviceId);
      removed++;
      context.log(`Cleanup: removed ${d.deviceId}, offline since ${new Date(d.seen).toISOString()}, cancelled ${cancelled} queued message(s)`);
    } catch (err) {
      context.error(`Cleanup: could not remove ${d.deviceId}: ${err.message}`);
    }
  }
  return removed;
}

// Devices that only exist in IoT Hub, without a row: test devices, leftovers of an interrupted
// removal. Until Patch 90 the operator cleared them by resetting the circle "inner". Between
// creating a device in IoT Hub and writing its row there is a moment while pairing, so one is
// removed only if an earlier run has seen it too. Without any row at all nothing is removed.
async function removeHubOrphans(context, now = Date.now()) {
  const { responseBody: hubDevices } = await registry.list();
  const known = new Set();
  for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) known.add(d.rowKey);
  if (!known.size) return 0;
  const state = await table('State');
  let seen = {};
  try { seen = JSON.parse((await getOrNull(state, 'state', ORPHANS))?.ids || '{}'); } catch {}
  const next = {};
  const due = [];
  for (const d of hubDevices.filter((x) => !known.has(x.deviceId))) {
    const first = Date.parse(seen[d.deviceId]);
    if (Number.isFinite(first) && now - first >= ORPHAN_WAIT_HOURS * 60 * 60_000) due.push(d);
    else next[d.deviceId] = Number.isFinite(first) ? seen[d.deviceId] : new Date(now).toISOString();
  }
  await unpairDevices(due.filter((d) => d.connectionState === 'Connected').map((d) => d.deviceId), context);
  let removed = 0;
  for (const d of due) {
    try {
      await removeDevice(d.deviceId);
      removed++;
      context.log(`Cleanup: removed ${d.deviceId} from IoT Hub, it had no row in Devices`);
    } catch (err) {
      next[d.deviceId] = seen[d.deviceId];
      context.error(`Cleanup: could not remove ${d.deviceId}: ${err.message}`);
    }
  }
  if (Object.keys(next).length || Object.keys(seen).length) {
    await state.upsertEntity({ partitionKey: 'state', rowKey: ORPHANS, ids: JSON.stringify(next) }, 'Replace');
  }
  return removed;
}

// Removes an expired "lastMessage", keeps "retentionDays" and "quiet" up to date and keeps the
// twins small (every twin read is charged by size): the old standby "show" (firmware before
// v0.4.3) and an OTA offer the pager has already installed are removed.
// Reads all twins with one projection query (lib/twins.js) instead of a getTwin per pager.
const TWIN_SQL = 'SELECT deviceId, properties.desired.lastMessage.id AS lastId, properties.desired.retentionDays AS retentionDays, ' +
  'properties.desired.quiet AS quiet, properties.desired.standby.show AS show, properties.desired.ota.version AS offered, ' +
  'properties.reported.firmware AS firmware FROM devices';

async function cleanTwins(context) {
  const cutoff = retentionCutoff();
  const quiet = quietTwin();
  const paired = new Set(await pairedDeviceIds());
  let cleared = 0;
  let synced = 0;
  let trimmed = 0;
  for (const row of await queryTwins(TWIN_SQL)) {
    if (!paired.has(row.deviceId)) continue;
    try {
      const patch = {};
      if (typeof row.lastId === 'string' && messageTime(row.lastId) < cutoff) patch.lastMessage = null;   // null removes it
      if (row.retentionDays !== RULES.retentionDays) patch.retentionDays = RULES.retentionDays;
      const q = row.quiet ?? {};
      if (q.from !== quiet.from || q.until !== quiet.until || q.tz !== quiet.tz) patch.quiet = quiet;
      if (row.show !== undefined) patch.standby = { show: null };
      if (typeof row.offered === 'string' && row.offered === row.firmware) patch.ota = null;
      if (!Object.keys(patch).length) continue;
      await registry.updateTwin(row.deviceId, { properties: { desired: patch } }, '*');
      if ('lastMessage' in patch) cleared++;
      if ('retentionDays' in patch || 'quiet' in patch) synced++;
      if ('standby' in patch || 'ota' in patch) trimmed++;
    } catch (err) {
      context.warn(`Cleanup: twin of ${row.deviceId} not cleaned: ${err.message}`);
    }
  }
  return { cleared, synced, trimmed };
}

// One step failing (e.g. IoT Hub not reachable) doesn't stop the others
async function step(name, fn, context) {
  try {
    return await fn();
  } catch (err) {
    context.error(`Cleanup: ${name} failed: ${err.message}`);
    return null;
  }
}

// Pointers "latest-<circleId>" (lib/latest.js) whose message is past the retention period
async function deleteOldLatest() {
  const state = await table('State');
  const cutoff = new Date(retentionCutoff()).toISOString();
  const old = [];
  for await (const r of state.listEntities({ queryOptions: { filter: "PartitionKey eq 'state' and RowKey ge 'latest-' and RowKey lt 'latest.'" } })) {
    if (!(String(r.sentAt) >= cutoff)) old.push(r.rowKey);
  }
  for (const rk of old) await state.deleteEntity('state', rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  return old.length;
}

async function runCleanup(context) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const throttleBefore = new Date(now - THROTTLE_KEEP_MS).toISOString().slice(0, 16);   // row keys start with the minute (lib/throttle.js)
  // First of all: what is counted for the rings comes from the messages deleted below
  const rings = await step('Rings', () => countFinishedDays(context, now), context);
  if (rings?.days || rings?.dropped) context.log(`Cleanup counted ${rings.days} day(s) for the rings, dropped ${rings.dropped} old one(s)`);
  const result = {
    devices: await step('Devices', () => removeOfflineDevices(context), context),
    pairings: await step('Pairings', () => deleteWhere('Pairings', odata`PartitionKey eq 'pin' and expiresAt lt ${nowIso}`), context),
    throttle: await step('Throttle', async () =>
      await deleteWhere('Throttle', odata`PartitionKey eq 'claim' and RowKey lt ${throttleBefore}`) +
      await deleteWhere('Throttle', odata`PartitionKey eq 'mod' and RowKey lt ${throttleBefore}`) +
      await deleteWhere('Throttle', odata`PartitionKey eq ${iotUsage.PARTITION} and RowKey lt ${iotUsage.utcDay(new Date(now - IOT_USAGE_KEEP_DAYS * 86_400_000))}`), context),
    // Row keys start with the time in ms ("1764488400000-a1b2c3"), so they compare like times
    // In every partition (one per circle, also of circles that were deleted meanwhile)
    messages: rings && await step('Messages', () => deleteWhere('Messages',
      odata`RowKey lt ${String(retentionCutoff())} and status ne 'queued' and status ne 'parked'`), context),
    twins: await step('Twins', () => cleanTwins(context), context),
  };
  // Each logged on its own line, the workbook reads "Cleanup done"
  await step('IoT Hub (without a row)', () => removeHubOrphans(context, now), context);
  const guests = await step('Devices (guests)', () => deleteExpiredGuests(now), context);
  if (guests) context.log(`Cleanup deleted ${guests} expired guest link(s)`);
  const invites = await step('Invites', () => deleteOldInvites(), context);
  if (invites) context.log(`Cleanup deleted ${invites} old invitation(s)`);
  const pictures = await step('Images', () => deleteOrphans(), context);   // after the messages they belong to
  if (pictures) context.log(`Cleanup deleted ${pictures} picture(s)`);
  const vaults = await step('Vaults', () => deleteOldVaults(), context);
  if (vaults) context.log(`Cleanup deleted ${vaults} vault(s)`);
  const pointers = await step('State (latest)', () => deleteOldLatest(), context);
  if (pointers) context.log(`Cleanup deleted ${pointers} newest-message pointer(s)`);
  // Patch 88: which devices got a copy, once the copies are past the retention. A copy that is
  // still parked after that would reach a device that already got another one: rare, accepted.
  const sends = await step('State (copies)', () => deleteOldSendStates(retentionCutoff()), context);
  if (sends) context.log(`Cleanup deleted ${sends} copy state(s)`);
  // Patch 78b: channels from before (the operator's, no circle) and their grants
  const legacyChannels = await step('Channels (old)', () => removeLegacy(), context);
  if (legacyChannels) context.log(`Cleanup deleted ${legacyChannels} old channel row(s)`);
  const n = (v) => (v == null ? 'failed' : v);
  context.log(
    `Cleanup done (retention ${RULES.retentionDays} days): deleted Devices ${n(result.devices)}, Pairings ${n(result.pairings)}, ` +
    `Throttle ${n(result.throttle)}, Messages ${n(result.messages)}; twins: lastMessage removed ${n(result.twins?.cleared)}, ` +
    `retentionDays/quiet updated ${n(result.twins?.synced)}, trimmed ${n(result.twins?.trimmed)}`
  );
  await beat('cleanup', context);   // also after failed steps: the run itself happened
  return result;
}

// Flex Consumption runs on Linux, where WEBSITE_TIME_ZONE is not supported: CRON is UTC.
// 04:30 and 05:30 UTC cover 06:30 in Berlin in summer and winter; the wrong one returns early.
app.timer('cleanup', {
  schedule: '0 30 4,5 * * *',
  handler: async (timer, context) => {
    if (berlinParts().hour !== CLEANUP_HOUR) return;
    await runCleanup(context);
  },
});

app.http('manage-cleanup', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/cleanup',
  handler: async (request, context) => ({ jsonBody: { ok: true, ...(await runCleanup(context)) } }),
});
