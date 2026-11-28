// POST /api/pairing  (nur Admin, geschützt durch den Function Key)
// Body: { "name": "Hanna" }
// Erzeugt eine 6-stellige PIN, 15 Minuten gültig. Das Gerät im IoT Hub entsteht
// erst, wenn die PIN eingelöst wird (siehe claim.js). Abgelaufene PINs hinterlassen nichts.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, getOrNull } = require('../lib/clients');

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

// Neue PIN, die gerade von keiner noch gültigen Kopplung belegt ist
async function freePin(pairings) {
  for (let i = 0; i < 10; i++) {
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const existing = await getOrNull(pairings, 'pin', pin);
    if (!existing || existing.used || new Date(existing.expiresAt) < new Date()) return pin;
  }
  throw new Error('Keine freie PIN gefunden');
}

app.http('pairing', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'pairing',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name ?? '').trim().slice(0, 20);
    if (!name) {
      return { status: 400, jsonBody: { error: 'Bitte einen Namen angeben.' } };
    }

    // Geräte-ID schon jetzt festlegen, angelegt wird sie erst beim Einlösen
    const deviceId = `pager-${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`;

    const pairings = await table('Pairings');
    const pin = await freePin(pairings);
    const expiresAt = new Date(Date.now() + PIN_TTL_MINUTES * 60_000).toISOString();
    await pairings.upsertEntity(
        { partitionKey: 'pin', rowKey: pin, deviceId, name, expiresAt, used: false },
        'Replace'
    );

    context.log(`PIN für ${deviceId} (${name}) erzeugt, gültig bis ${expiresAt}`);
    return { jsonBody: { pin, deviceId, name, expiresAt } };
  },
});