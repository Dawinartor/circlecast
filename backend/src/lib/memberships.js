// Which devices read along in other circles (Patch 72b).
//
// Table Memberships: PK = circle (or "*" = every circle, also future ones), RK = device ID,
// role "listen", createdAt. A device's home circle stays Devices.circleId (where it sends) and
// is never in this table. Built so full membership (sending into several circles, role
// "member") can follow without a migration.
//
// Only the operator sets it (operator page, device-update). Every device type may listen:
// pagers get the message with the circle's tag and colour, the app a push with the circle in
// its title, Home Assistant fetches it (GET /api/device/latest).
//
// Fallback: pagers with the old flag allCircles=true (before 72b) count as "*" until the
// operator saves their setting once; then the flag is removed. Drop the fallback once no
// device has it any more.
const { odata } = require('@azure/data-tables');
const { table } = require('./clients');
const { circleOf, getCircle, listCircles } = require('./circles');

const ALL = '*';
const ROLE = 'listen';
const CACHE_MS = 60_000;   // dispatch reads it every minute; writes clear it
let cache = null;          // { rows, at }

const clearCache = () => { cache = null; };

// Every row of the table: [{ circleId, deviceId, role, since }] (since: createdAt of the row)
async function allMemberships({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const rows = [];
  for await (const r of (await table('Memberships')).listEntities()) rows.push({ circleId: r.partitionKey, deviceId: r.rowKey, role: r.role || ROLE, since: r.createdAt ?? null });
  cache = { rows, at: Date.now() };
  return rows;
}

const legacyAll = (device) => device?.allCircles === true;

// What a device listens to besides its home: "*" or a list of circle IDs (maybe empty).
// rows: allMemberships() (read here if not given).
async function listenOf(device, rows) {
  const mine = (rows ?? (await allMemberships())).filter((r) => r.deviceId === device.rowKey && r.role === ROLE);
  if (mine.some((r) => r.circleId === ALL)) return ALL;
  if (!mine.length && legacyAll(device)) return ALL;
  return mine.map((r) => r.circleId);
}

// Since when a device reads along, per circle ID (or "*"): { <circleId>: ISO | null }.
// The old allCircles flag has no row and so no date.
async function listenSince(device, rows) {
  const since = {};
  for (const r of rows ?? (await allMemberships())) {
    if (r.deviceId === device.rowKey && r.role === ROLE) since[r.circleId] = r.since ?? null;
  }
  return since;
}

// Devices (of the given rows) that read along in circleId: rows for that circle, "*" rows and
// the old flag, never the circle's own devices, each once. Guests (Patch 73) never receive.
function listenersFor(circleId, devices, rows) {
  const ids = new Set();
  const hasRow = new Set(rows.filter((r) => r.role === ROLE).map((r) => r.deviceId));
  for (const r of rows) if (r.role === ROLE && (r.circleId === circleId || r.circleId === ALL)) ids.add(r.deviceId);
  return devices.filter((d) => circleOf(d) !== circleId && d.type !== 'guest'
    && (ids.has(d.rowKey) || (!hasRow.has(d.rowKey) && legacyAll(d))));
}

// The circles a device hears: its home first, then the ones it listens to (for "*": every
// active circle). circles: listCircles() if not given.
async function audienceCircles(device, { rows, circles } = {}) {
  const home = circleOf(device);
  const listen = await listenOf(device, rows);
  const list = listen === ALL
    ? (circles ?? (await listCircles())).filter((c) => c.status === 'active').map((c) => c.id)
    : listen;
  return [home, ...list.filter((id) => id !== home)];
}

// Sets what a device listens to: "*" or a list of circle IDs. Writes only the difference and
// removes the old flag. Returns { listen } or { error } (German, for the page).
async function setListen(device, value) {
  const home = circleOf(device);
  let wanted;
  if (value === ALL) wanted = [ALL];
  else if (Array.isArray(value)) {
    wanted = [...new Set(value.map(String))];
    if (wanted.includes(home)) return { error: 'Den Heimat-Circle hört das Gerät ohnehin.' };
    for (const id of wanted) if (!(await getCircle(id, { fresh: true }))) return { error: 'Diesen Circle gibt es nicht.' };
  } else return { error: 'Ungültiger Wert für „Liest außerdem mit“.' };

  const memberships = await table('Memberships');
  const current = (await allMemberships({ fresh: true })).filter((r) => r.deviceId === device.rowKey && r.role === ROLE).map((r) => r.circleId);
  for (const circleId of current.filter((c) => !wanted.includes(c))) {
    await memberships.deleteEntity(circleId, device.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
  }
  for (const circleId of wanted.filter((c) => !current.includes(c))) {
    await memberships.upsertEntity({ partitionKey: circleId, rowKey: device.rowKey, role: ROLE, createdAt: new Date().toISOString() }, 'Replace');
  }
  if (device.allCircles !== undefined) await removeFlag(device.rowKey);
  clearCache();
  return { listen: wanted[0] === ALL ? ALL : wanted };
}

// Removes the old allCircles flag (Merge can't delete a property: rewrite the row without it)
async function removeFlag(deviceId) {
  const devices = await table('Devices');
  const row = await devices.getEntity('device', deviceId).catch(() => null);
  if (!row || row.allCircles === undefined) return;
  const { allCircles, etag, timestamp, ...rest } = row;
  await devices.updateEntity(rest, 'Replace', { etag }).catch(() => {});
}

async function deleteRows(filter) {
  const memberships = await table('Memberships');
  const keys = [];
  for await (const r of memberships.listEntities({ queryOptions: { filter } })) keys.push([r.partitionKey, r.rowKey]);
  for (const [pk, rk] of keys) await memberships.deleteEntity(pk, rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  clearCache();
  return keys.length;
}

// A device left (removed, cleanup, the app's "Circle verlassen"): all its rows
const removeDeviceMemberships = (deviceId) => deleteRows(odata`RowKey eq ${String(deviceId)}`);
// A circle was deleted: everyone stops listening to it
const removeCircleMemberships = (circleId) => deleteRows(odata`PartitionKey eq ${String(circleId)}`);
// A device moved home: it no longer needs to listen to its new home
const dropListen = (deviceId, circleId) => deleteRows(odata`PartitionKey eq ${String(circleId)} and RowKey eq ${String(deviceId)}`);

module.exports = {
  ALL, ROLE, clearCache, allMemberships, listenOf, listenSince, listenersFor, audienceCircles, setListen,
  removeDeviceMemberships, removeCircleMemberships, dropListen,
};
