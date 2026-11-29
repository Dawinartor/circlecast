// POST /api/pairing  (admin only, protected by the function key)
// Body: {} for a random name from the pool, or { "name": "Hanna" } for a name picked by the admin
// Creates a 6-digit PIN, valid for 15 minutes. The IoT Hub device is only created
// when the PIN is redeemed (see claim.js). Expired PINs leave nothing behind.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, getOrNull } = require('../lib/clients');
const { clean, randomName, checkName } = require('../lib/names');

const PIN_TTL_MINUTES = 15;

function slugify(name) {
  return name
      .normalize('NFKD').replace(/[̀-ͯ]/g, '') // ä -> a
      .toLowerCase()
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'pager';
}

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
    const body = await request.json().catch(() => ({}));
    const wanted = clean(body.name);
    if (wanted) {
      const problem = await checkName(wanted);
      if (problem) return { status: 409, jsonBody: { error: problem } };
    }
    const name = wanted || await randomName();
    const nameSource = wanted ? 'custom' : 'random';

    // Fix the device ID now; the device itself is created on redeem
    const deviceId = `pager-${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`;

    const pairings = await table('Pairings');
    const pin = await freePin(pairings);
    const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
    await pairings.upsertEntity(
        { partitionKey: 'pin', rowKey: pin, deviceId, name, nameSource, expiresAt, used: false },
        'Replace'
    );

    context.log(`PIN created for ${deviceId} (${name}), valid until ${expiresAt}`);
    return { jsonBody: { pin, deviceId, name, nameSource, expiresAt } };
  },
});