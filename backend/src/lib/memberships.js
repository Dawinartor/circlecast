// Which devices read along (Patch 72b) or also write (Patch 91) in other circles.
//
// Table Memberships: PK = circle (or "*" = every circle, also future ones), RK = device ID,
// role "listen" (reads along) or "member" (reads along and may write, never for "*"), createdAt.
// A device's home circle stays Devices.circleId (where it sends without a choice) and is never in
// this table. A device can have "*" and "member" rows at the same time: reads all, writes in some.
//
// Only the operator sets it (operator page, device-update); a moderator can take writing in the
// own circle away (circle-admin.js, writer-revoke). Every device type may listen:
// pagers get the message with the circle's tag and colour, the app a push with the circle in
// its title, Home Assistant fetches it (GET /api/device/latest).
const { odata } = require('@azure/data-tables');
const { table } = require('./clients');
const { circleOf, getCircle, listCircles } = require('./circles');

const ALL = '*';
const ROLE = 'listen';
const MEMBER = 'member';
const CAN_WRITE = ['pager', 'app'];
const READS = [ROLE, MEMBER];   // who writes in a circle also reads along in it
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

// What a device listens to besides its home: "*" or a list of circle IDs (maybe empty).
// rows: allMemberships() (read here if not given).
async function listenOf(device, rows) {
  const mine = (rows ?? (await allMemberships())).filter((r) => r.deviceId === device.rowKey && READS.includes(r.role));
  if (mine.some((r) => r.circleId === ALL)) return ALL;
  return mine.map((r) => r.circleId);
}

// Since when a device reads along, per circle ID (or "*"): { <circleId>: ISO | null }.
async function listenSince(device, rows) {
  const since = {};
  for (const r of rows ?? (await allMemberships())) {
    if (r.deviceId === device.rowKey && READS.includes(r.role)) since[r.circleId] = r.since ?? null;
  }
  return since;
}

// Devices (of the given rows) that read along in circleId: rows for that circle and "*" rows,
// never the circle's own devices, each once. Guests (Patch 73) never receive.
function listenersFor(circleId, devices, rows) {
  const ids = new Set();
  for (const r of rows) if (READS.includes(r.role) && (r.circleId === circleId || r.circleId === ALL)) ids.add(r.deviceId);
  return devices.filter((d) => circleOf(d) !== circleId && d.type !== 'guest' && ids.has(d.rowKey));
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

// The circles a device may write into besides its home (role "member", Patch 91). Only pagers and
// apps can have it. An operator pager writes everywhere with its key instead (send-targets.js): a
// right it had before counts as reading along while it is one (Patch 91b).
const canWrite = (d) => CAN_WRITE.includes(d.type || 'pager') && d.operator !== true;
async function writesOf(device, rows) {
  if (!canWrite(device)) return [];
  return (rows ?? (await allMemberships())).filter((r) => r.deviceId === device.rowKey && r.role === MEMBER && r.circleId !== ALL).map((r) => r.circleId);
}

// Devices of other circles that may write into circleId (they are among its listenersFor)
function writersFor(circleId, devices, rows) {
  const ids = new Set(rows.filter((r) => r.role === MEMBER && r.circleId === circleId).map((r) => r.deviceId));
  return devices.filter((d) => circleOf(d) !== circleId && canWrite(d) && ids.has(d.rowKey));
}

// Sets what a device may do in other circles. Only the given parts change:
//   listen  "*" or a list of circle IDs it only reads along in
//   write   a list of circle IDs it reads and writes in (wins over listen, never "*"). A circle
//           that is no longer in it and not in the given listen either: with listen given the
//           device is out, without it keeps reading along
// Writes only the difference. Returns { listen, write, revoked } (revoked: circles it may no longer
// write into, the caller cancels what waits there) or { error } (German, for the page).
async function setAccess(device, { listen, write } = {}) {
  const home = circleOf(device);
  const rows = (await allMemberships({ fresh: true })).filter((r) => r.deviceId === device.rowKey);
  const before = new Map(rows.map((r) => [r.circleId, r.role]));
  const had = (role) => [...before].filter(([, r]) => r === role).map(([id]) => id);
  const wrote = had(MEMBER);

  if (write !== undefined && !Array.isArray(write)) return { error: 'Ungültiger Wert für „Schreibt mit“.' };
  if (listen !== undefined && listen !== ALL && !Array.isArray(listen)) return { error: 'Ungültiger Wert für „Liest außerdem mit“.' };
  const writes = write === undefined ? wrote : [...new Set(write.map(String))];
  let reads = listen === undefined ? had(ROLE) : listen === ALL ? [ALL] : [...new Set(listen.map(String))];
  if (listen === undefined) reads.push(...wrote.filter((id) => !writes.includes(id)));   // keeps reading along
  if (write?.length && !CAN_WRITE.includes(device.type || 'pager')) return { error: 'In andere Circles schreiben können nur Pager und App.' };
  for (const id of [...(Array.isArray(listen) ? reads : []), ...(write ? writes : [])]) {
    if (id === home) return { error: 'In seinem Heimat-Circle liest und schreibt das Gerät ohnehin.' };
    if (id === ALL || !(await getCircle(id, { fresh: true }))) return { error: 'Diesen Circle gibt es nicht.' };
  }
  if (reads.includes(ALL)) reads = [ALL];   // covers every circle
  reads = reads.filter((id) => !writes.includes(id));

  const after = new Map([...reads.map((id) => [id, ROLE]), ...writes.map((id) => [id, MEMBER])]);
  const memberships = await table('Memberships');
  for (const circleId of before.keys()) {
    if (!after.has(circleId)) await memberships.deleteEntity(circleId, device.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
  }
  for (const [circleId, role] of after) {
    if (before.get(circleId) === role) continue;
    // "since" stays when only the role changes
    const createdAt = rows.find((r) => r.circleId === circleId)?.since ?? new Date().toISOString();
    await memberships.upsertEntity({ partitionKey: circleId, rowKey: device.rowKey, role, createdAt }, 'Replace');
  }
  clearCache();
  return { listen: reads[0] === ALL ? ALL : reads, write: writes, revoked: wrote.filter((id) => !writes.includes(id)) };
}

// Only what it reads along in (write rights stay)
const setListen = (device, value) => setAccess(device, { listen: value ?? null });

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
  ALL, ROLE, MEMBER, CAN_WRITE, clearCache, allMemberships, listenOf, listenSince, listenersFor, writesOf, writersFor,
  audienceCircles, setAccess, setListen,
  removeDeviceMemberships, removeCircleMemberships, dropListen,
};
