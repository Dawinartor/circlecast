// POST /api/pairing  (admin only, protected by the function key)
// Body: {}
// Creates a 6-digit PIN, valid for 15 minutes. Pagers have no names, only a random device ID. The IoT Hub device is only created
// when the PIN is redeemed (see claim.js). Expired PINs leave nothing behind.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, getOrNull } = require('../lib/clients');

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
    const deviceId = `pager-${crypto.randomBytes(3).toString('hex')}`;

    const pairings = await table('Pairings');
    const pin = await freePin(pairings);
    const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
    await pairings.upsertEntity(
        { partitionKey: 'pin', rowKey: pin, deviceId, expiresAt, used: false },
        'Replace'
    );

    context.log(`PIN created for ${deviceId}, valid until ${expiresAt}`);
    return { jsonBody: { pin, deviceId, expiresAt } };
  },
});