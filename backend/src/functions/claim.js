// POST /api/claim  (öffentlich, wird vom Pager im Setup aufgerufen)
// Body: { "pin": "482913" }
// Tauscht eine gültige PIN einmalig gegen die Zugangsdaten des Geräts.
// Erst hier wird das Gerät im IoT Hub angelegt.
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');

const MAX_FAILS_PER_MINUTE = 10;   // gegen Durchprobieren aller PINs

// Gerät anlegen. Existiert es schon (z. B. bei einem Wiederholungsversuch), wird es nur gelesen.
async function createOrGetDevice(deviceId) {
  try {
    const { responseBody } = await registry.create({ deviceId, status: 'enabled' });
    return responseBody;
  } catch (err) {
    if (err.name !== 'DeviceAlreadyExistsError') throw err;
    const { responseBody } = await registry.get(deviceId);
    return responseBody;
  }
}

app.http('claim', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'claim',
  handler: async (request, context) => {
    const throttle = await table('Throttle');
    const minute = new Date().toISOString().slice(0, 16);   // z. B. 2026-11-28T16:05
    const counter = await getOrNull(throttle, 'claim', minute);
    const fails = counter?.fails ?? 0;
    if (fails >= MAX_FAILS_PER_MINUTE) {
      return { status: 429, jsonBody: { error: 'Zu viele Versuche. Bitte in einer Minute erneut probieren.' } };
    }

    const body = await request.json().catch(() => ({}));
    const pin = String(body.pin ?? '').replace(/\D/g, '');
    const pairings = await table('Pairings');
    const pairing = pin.length === 6 ? await getOrNull(pairings, 'pin', pin) : null;
    const valid = pairing && !pairing.used && new Date(pairing.expiresAt) > new Date();

    if (!valid) {
      await throttle.upsertEntity({ partitionKey: 'claim', rowKey: minute, fails: fails + 1 }, 'Merge');
      context.warn(`Ungültige PIN-Eingabe (${fails + 1} in dieser Minute)`);
      return { status: 403, jsonBody: { error: 'PIN ungültig oder abgelaufen.' } };
    }

    // PIN sofort entwerten. Das ETag verhindert, dass zwei Geräte dieselbe PIN gleichzeitig einlösen.
    let claimed;
    try {
      claimed = await pairings.updateEntity(
          { partitionKey: 'pin', rowKey: pin, used: true, usedAt: new Date().toISOString() },
          'Merge',
          { etag: pairing.etag }
      );
    } catch (err) {
      if (err.statusCode === 412) return { status: 403, jsonBody: { error: 'PIN wurde bereits verwendet.' } };
      throw err;
    }

    let device;
    try {
      device = await createOrGetDevice(pairing.deviceId);
    } catch (err) {
      // Gerät konnte nicht angelegt werden: PIN wieder freigeben, damit ein neuer Versuch möglich ist
      await pairings.updateEntity(
          { partitionKey: 'pin', rowKey: pin, used: false },
          'Merge',
          { etag: claimed.etag }
      ).catch(() => {});
      context.error(`Gerät ${pairing.deviceId} konnte nicht angelegt werden: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Gerät konnte nicht angelegt werden. Bitte gleich erneut versuchen.' } };
    }

    const devices = await table('Devices');
    await devices.upsertEntity({
      partitionKey: 'device',
      rowKey: pairing.deviceId,
      name: pairing.name,
      createdAt: new Date().toISOString(),
    });

    const key = device.authentication.symmetricKey.primaryKey;
    const host = process.env.IOTHUB_HOST;
    context.log(`PIN eingelöst, Gerät ${pairing.deviceId} (${pairing.name}) angelegt`);
    return {
      jsonBody: {
        deviceId: pairing.deviceId,
        name: pairing.name,
        connectionString: `HostName=${host};DeviceId=${pairing.deviceId};SharedAccessKey=${key}`,
      },
    };
  },
});