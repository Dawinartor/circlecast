// PINs for adding a device to a circle ("Pager hinzufügen"): 6 digits, valid 15 minutes, once.
// Created by the operator (POST /api/pairing, /api/manage) or a moderator (/api/mod) for their
// circle, redeemed by the device with POST /api/claim. The suffix of the device ID is fixed now,
// the prefix comes with the type on redeem (pager-, app-, ha-). Expired PINs leave nothing
// behind but their row, which the daily cleanup deletes.
//
// A PIN is either for a new device or for joining (Patch 115, join: true): a device that is already
// in another circle redeems that one with POST /api/device/join. Never both, or whoever got a PIN
// for "Nur lesen" could make a new app with it and write. joinWrite says what who joins may do;
// the moderator can change both while the PIN is open.
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { circleOf } = require('./circles');

const PIN_TTL_MINUTES = 15;

// New PIN that is not taken by a pairing that is still valid
async function freePin(pairings) {
  for (let i = 0; i < 10; i++) {
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const existing = await getOrNull(pairings, 'pin', pin);
    if (!existing || existing.used || new Date(existing.expiresAt) < new Date()) return pin;
  }
  throw new Error('No free PIN found');
}

// { pin, deviceId, expiresAt }; deviceId is what a pager will be called (shown on the page).
// operator: the pager that redeems it becomes an operator pager (Patch 88, only the operator
// page sets it); app and Home Assistant can't redeem such a PIN.
async function createPin(circleId, { operator = false, join = false, write = true } = {}) {
  const suffix = crypto.randomBytes(3).toString('hex');
  const deviceId = `pager-${suffix}`;
  const pairings = await table('Pairings');
  const pin = await freePin(pairings);
  const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
  await pairings.upsertEntity(
    { partitionKey: 'pin', rowKey: pin, deviceId, suffix, circleId, expiresAt, used: false, ...(operator ? { operator: true } : join ? { join: true, joinWrite: write } : {}) },
    'Replace'
  );
  return { pin, deviceId, expiresAt, operator };
}

// { used, expired, deviceId, type } of a PIN of this circle, or null (unknown or another circle's)
async function pinStatus(pin, circleId) {
  if (!/^\d{6}$/.test(String(pin))) return null;
  const pairing = await getOrNull(await table('Pairings'), 'pin', String(pin));
  if (!pairing || circleOf(pairing) !== circleId) return null;
  return {
    used: !!pairing.used,
    expired: new Date(pairing.expiresAt) < new Date(),
    deviceId: pairing.redeemedId ?? null,   // what redeemed it (a pager, the app or Home Assistant)
    type: pairing.redeemedType ?? null,
    ...(pairing.joined === true ? { joined: true } : {}),   // a device of another circle joined
  };
}

// { circleId, write, etag, pin } of a PIN that still works for joining, or null.
async function openPin(raw) {
  const pin = String(raw ?? '').replace(/\D/g, '');
  const row = pin.length === 6 ? await getOrNull(await table('Pairings'), 'pin', pin) : null;
  if (!row || row.used || row.join !== true || !(new Date(row.expiresAt) > new Date())) return null;
  return { pin, circleId: circleOf(row), write: row.joinWrite === true, etag: row.etag };
}
// Changes what an open PIN of this circle is for: a new device, or joining (and what it may do then).
// ETag: not while it is being redeemed. false: no open PIN of this circle
async function setPinKind(raw, circleId, { join, write }) {
  const row = /^\d{6}$/.test(String(raw)) ? await getOrNull(await table('Pairings'), 'pin', String(raw)) : null;
  if (!row || circleOf(row) !== circleId || row.used || row.operator === true || !(new Date(row.expiresAt) > new Date())) return false;
  try {
    await (await table('Pairings')).updateEntity({ partitionKey: 'pin', rowKey: row.rowKey, join, joinWrite: join && write }, 'Merge', { etag: row.etag });
    return true;
  } catch (err) {
    if (err.statusCode === 412) return false;
    throw err;
  }
}
// Uses the PIN up for a joining device (ETag: only one gets it). false: someone was faster
async function usePin(open, device) {
  try {
    await (await table('Pairings')).updateEntity({
      partitionKey: 'pin', rowKey: open.pin, used: true, usedAt: new Date().toISOString(),
      redeemedId: device.rowKey, redeemedType: device.type || 'pager', joined: true,
    }, 'Merge', { etag: open.etag });
    return true;
  } catch (err) {
    if (err.statusCode === 412) return false;
    throw err;
  }
}

module.exports = { PIN_TTL_MINUTES, createPin, pinStatus, openPin, setPinKind, usePin };
