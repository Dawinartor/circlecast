// Daily cleanup at 06:30 Europe/Berlin, before quiet hours end:
//   Devices   pagers offline for more than DEVICE_OFFLINE_DAYS are removed, like "Entfernen"
//   Pairings  PINs past their 15 minutes, redeemed or not (a redeemed pager is in Devices)
//   Throttle  failed-PIN counters whose minute is long over
//   Messages  sent and cancelled messages older than RETENTION_DAYS; queued and parked ones always stay
//   Twins     "lastMessage" older than RETENTION_DAYS is removed; "retentionDays" is kept in
//             sync, so the pagers drop their stored message after the same time, and "quiet"
//             (QUIET_FROM / QUIET_UNTIL), so their standby follows the quiet hours
// Logs only counts, never message texts: Application Insights keeps logs for 90 days.
// POST /api/manage/cleanup (function key) runs it right away, e.g. for testing.
const { app } = require('@azure/functions');
const { table, registry } = require('../lib/clients');
const { pairedDeviceIds } = require('../lib/delivery');
const { beat } = require('../lib/heartbeat');
const { removeDevice } = require('../lib/devices');
const { RULES, quietTwin, berlinParts, retentionCutoff, messageTime } = require('../lib/rules');

const DAY_MS = 24 * 60 * 60_000;
const DEVICE_OFFLINE_DAYS = 60;
const THROTTLE_KEEP_MS = 60 * 60_000;
const CLEANUP_HOUR = 6;   // Europe/Berlin, the timer fires at :30

// Lists the keys first and deletes afterwards, so deleting doesn't disturb the paging
async function deleteWhere(tableName, filter) {
  const client = await table(tableName);
  const keys = [];
  for await (const e of client.listEntities({ queryOptions: { filter, select: ['PartitionKey', 'RowKey'] } })) {
    keys.push([e.partitionKey, e.rowKey]);
  }
  for (const [pk, rk] of keys) {
    try {
      await client.deleteEntity(pk, rk);
    } catch (err) {
      if (err.statusCode !== 404) throw err;
    }
  }
  return keys.length;
}

// Newest sign of life of a pager: last activity or state change in IoT Hub, or the pairing.
// IoT Hub reports "0001-01-01T00:00:00Z" for "never", which simply loses here.
function lastSeen(entry, hubDevice) {
  const times = [Date.parse(entry.createdAt)];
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

// Removes an expired "lastMessage" and keeps "retentionDays" and "quiet" up to date in every pager's twin
async function cleanTwins(context) {
  const cutoff = retentionCutoff();
  const quiet = quietTwin();
  let cleared = 0;
  let synced = 0;
  for (const deviceId of await pairedDeviceIds()) {
    try {
      const { responseBody: twin } = await registry.getTwin(deviceId);
      const desired = twin.properties?.desired ?? {};
      const patch = {};
      const last = desired.lastMessage;
      if (last && typeof last === 'object' && messageTime(String(last.id ?? '')) < cutoff) patch.lastMessage = null;   // null removes it
      if (desired.retentionDays !== RULES.retentionDays) patch.retentionDays = RULES.retentionDays;
      const q = desired.quiet ?? {};
      if (q.from !== quiet.from || q.until !== quiet.until || q.tz !== quiet.tz) patch.quiet = quiet;
      if (!Object.keys(patch).length) continue;
      await registry.updateTwin(deviceId, { properties: { desired: patch } }, '*');
      if ('lastMessage' in patch) cleared++;
      if ('retentionDays' in patch || 'quiet' in patch) synced++;
    } catch (err) {
      context.warn(`Cleanup: twin of ${deviceId} not cleaned: ${err.message}`);
    }
  }
  return { cleared, synced };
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

async function runCleanup(context) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const throttleBefore = new Date(now - THROTTLE_KEEP_MS).toISOString().slice(0, 16);   // same format as in claim.js
  const result = {
    devices: await step('Devices', () => removeOfflineDevices(context), context),
    pairings: await step('Pairings', () => deleteWhere('Pairings', `PartitionKey eq 'pin' and expiresAt lt '${nowIso}'`), context),
    throttle: await step('Throttle', () => deleteWhere('Throttle', `PartitionKey eq 'claim' and RowKey lt '${throttleBefore}'`), context),
    // Row keys start with the time in ms ("1764488400000-a1b2c3"), so they compare like times
    messages: await step('Messages', () => deleteWhere('Messages',
      `PartitionKey eq 'msg' and RowKey lt '${retentionCutoff()}' and status ne 'queued' and status ne 'parked'`), context),
    twins: await step('Twins', () => cleanTwins(context), context),
  };
  const n = (v) => (v == null ? 'failed' : v);
  context.log(
    `Cleanup done (retention ${RULES.retentionDays} days): deleted Devices ${n(result.devices)}, Pairings ${n(result.pairings)}, ` +
    `Throttle ${n(result.throttle)}, Messages ${n(result.messages)}; twins: lastMessage removed ${n(result.twins?.cleared)}, ` +
    `retentionDays/quiet updated ${n(result.twins?.synced)}`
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
