// POST /api/pairing  (admin only, protected by the function key)
// Body: {}
// Creates a 6-digit PIN, valid for 15 minutes.
// GET /api/pairing/{pin}  (admin only): {used, expired}. The admin page asks every few seconds while a PIN is open,
// to show "Pager gekoppelt". Reads only the Pairings table, so it costs no IoT Hub messages. Pagers have no names, only a random device ID. The IoT Hub device is only created
// when the PIN is redeemed (see claim.js). Expired PINs leave nothing behind.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, getOrNull } = require('../lib/clients');
const { DEFAULT_CIRCLE } = require('../lib/circles');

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

app.http('pairing', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'pairing',
  handler: async (request, context) => {
    // Fix the device ID now; the device itself is created on redeem.
    // Pagers paired before names were dropped keep their old IDs (with the name in them).
    // The suffix is fixed now; the prefix comes with the type on redeem (pager-, app-, ha-).
    const suffix = crypto.randomBytes(3).toString('hex');
    const deviceId = `pager-${suffix}`;   // shown on the admin page for a new pager

    const pairings = await table('Pairings');
    const pin = await freePin(pairings);
    const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
    await pairings.upsertEntity(
        { partitionKey: 'pin', rowKey: pin, deviceId, suffix, circleId: DEFAULT_CIRCLE, expiresAt, used: false },   // circle the device joins
        'Replace'
    );

    context.log(`PIN created for ${deviceId}, valid until ${expiresAt}`);
    return { jsonBody: { pin, deviceId, expiresAt } };
  },
});
app.http('pairing-status', {
  methods: ['GET'],
  authLevel: 'function',
  route: 'pairing/{pin}',
  handler: async (request) => {
    const pin = String(request.params.pin ?? '');
    if (!/^\d{6}$/.test(pin)) return { status: 400, jsonBody: { error: 'Ungültige PIN.' } };
    const pairing = await getOrNull(await table('Pairings'), 'pin', pin);
    if (!pairing) return { status: 404, jsonBody: { error: 'PIN nicht gefunden.' } };
    // deviceId/type: what redeemed it (a pager, the app or Home Assistant)
    return { jsonBody: { used: !!pairing.used, expired: new Date(pairing.expiresAt) < new Date(), deviceId: pairing.redeemedId ?? null, type: pairing.redeemedType ?? null } };
  },
});
