// Guest send links (Patch 73): someone without a device may send to a circle for a few days.
// The operator creates one per guest (operator page, POST /api/manage/guest-create); the link
// opens the normal send page (/api/compose#<guestId>.<token>). Moderator and operator see the
// circle's links on the moderator page and can revoke them.
//
// A guest is a row in Devices: "guest-<6 hex>", type "guest", circleId, label, expiresAt,
// tokenHash (SHA-256, the token itself is only in the link), createdAt. Guests only send:
// they never receive (delivery.js recipientsFor, memberships.js listenersFor), don't appear
// in the device lists and don't count as devices of the circle. Their messages carry
// source "guest" and the label (guestLabel) and go through the normal queue; the circle's
// daily limit applies per link (rules.js sentTodayCount).
// Expired links are deleted by the daily cleanup; messages they still have waiting stay.
const crypto = require('node:crypto');
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');
const { newToken, hashToken } = require('./auth');
const { sentTodayCount } = require('./rules');

const MAX_DAYS = 3;
const LABEL_MAX = 30;
const DAY_MS = 24 * 60 * 60_000;

const isGuest = (row) => row?.type === 'guest';

// A new guest link for the circle. days: 1 to 3. Returns { guest, token } or { error }.
async function createGuest(circleId, { label, days } = {}) {
  const name = String(label ?? '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > LABEL_MAX) return { error: `Der Name braucht 1 bis ${LABEL_MAX} Zeichen.` };
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) return { error: `Ein Gäste-Link gilt 1 bis ${MAX_DAYS} Tage.` };
  const devices = await table('Devices');
  const token = newToken();
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const deviceId = `guest-${crypto.randomBytes(3).toString('hex')}`;
    if (await getOrNull(devices, 'device', deviceId)) continue;
    const row = {
      partitionKey: 'device', rowKey: deviceId, type: 'guest', circleId, label: name,
      tokenHash: hashToken(token), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + n * DAY_MS).toISOString(),
    };
    await devices.createEntity(row);
    return { guest: { deviceId, label: name, expiresAt: row.expiresAt }, token };
  }
  throw new Error('No free guest ID');
}

// The circle's guest links that still work, oldest first, with today's messages
async function listGuests(circleId, now = Date.now()) {
  const list = [];
  const filter = odata`PartitionKey eq 'device' and type eq 'guest' and circleId eq ${circleId}`;
  for await (const g of (await table('Devices')).listEntities({ queryOptions: { filter } })) {
    if (!(Date.parse(g.expiresAt) > now)) continue;
    list.push({ deviceId: g.rowKey, label: g.label, createdAt: g.createdAt, expiresAt: g.expiresAt, sentToday: await sentTodayCount(g.rowKey) });
  }
  return list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

// Deletes the guest link (its row): the link stops working at once. Its waiting messages stay.
// false: no guest link of this circle.
async function revokeGuest(circleId, deviceId) {
  const devices = await table('Devices');
  const row = deviceId ? await getOrNull(devices, 'device', String(deviceId)) : null;
  if (!isGuest(row) || (row.circleId || 'inner') !== circleId) return false;
  try {
    await devices.deleteEntity('device', row.rowKey);
  } catch (err) {
    if (err.statusCode !== 404) throw err;
  }
  return true;
}

// Daily cleanup: rows of expired guest links. Returns how many.
async function deleteExpiredGuests(now = Date.now()) {
  const devices = await table('Devices');
  const old = [];
  for await (const g of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device' and type eq 'guest'" } })) {
    if (!(Date.parse(g.expiresAt) > now)) old.push(g.rowKey);
  }
  for (const rk of old) await devices.deleteEntity('device', rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  return old.length;
}

module.exports = { MAX_DAYS, LABEL_MAX, isGuest, createGuest, listGuests, revokeGuest, deleteExpiredGuests };
