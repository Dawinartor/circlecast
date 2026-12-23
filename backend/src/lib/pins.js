// PINs for adding a device to a circle ("Pager hinzufügen"): 6 digits, valid 15 minutes, once.
// Created by the operator (POST /api/pairing, /api/manage) or a moderator (/api/mod) for their
// circle, redeemed by the device with POST /api/claim. The suffix of the device ID is fixed now,
// the prefix comes with the type on redeem (pager-, app-, ha-). Expired PINs leave nothing
// behind but their row, which the daily cleanup deletes.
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
async function createPin(circleId, { operator = false } = {}) {
  const suffix = crypto.randomBytes(3).toString('hex');
  const deviceId = `pager-${suffix}`;
  const pairings = await table('Pairings');
  const pin = await freePin(pairings);
  const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
  await pairings.upsertEntity(
    { partitionKey: 'pin', rowKey: pin, deviceId, suffix, circleId, expiresAt, used: false, ...(operator ? { operator: true } : {}) },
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
  };
}

module.exports = { PIN_TTL_MINUTES, createPin, pinStatus };
