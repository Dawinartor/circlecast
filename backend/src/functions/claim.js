// POST /api/claim  (public, called by the pager during setup)
// Body: { "pin": "482913" }
// Exchanges a valid PIN once for the device credentials.
// The device is only created in IoT Hub at this point.
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { RULES, quietTwin } = require('../lib/rules');
const { DEFAULT_CIRCLE } = require('../lib/circles');

const MAX_FAILS_PER_MINUTE = 10;   // prevents brute-forcing all PINs

// Create the device. If it already exists (e.g. on a retry), just read it.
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
    const minute = new Date().toISOString().slice(0, 16);   // e.g. 2026-11-28T16:05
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
      context.warn(`Invalid PIN attempt (${fails + 1} this minute)`);
      return { status: 403, jsonBody: { error: 'PIN ungültig oder abgelaufen.' } };
    }

    // Invalidate the PIN right away. The ETag prevents two devices from redeeming the same PIN at once.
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
      // Device creation failed: release the PIN again so the pager can retry
      await pairings.updateEntity(
          { partitionKey: 'pin', rowKey: pin, used: false },
          'Merge',
          { etag: claimed.etag }
      ).catch(() => {});
      context.error(`Could not create device ${pairing.deviceId}: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Gerät konnte nicht angelegt werden. Bitte gleich erneut versuchen.' } };
    }

    const devices = await table('Devices');
    await devices.upsertEntity({
      partitionKey: 'device',
      rowKey: pairing.deviceId,
      circleId: pairing.circleId || DEFAULT_CIRCLE,   // the circle of the PIN
      createdAt: new Date().toISOString(),
    });

    // Tell the new pager how long to keep a message and when the quiet hours are.
    // The daily cleanup keeps both in sync later.
    await registry.updateTwin(pairing.deviceId, { properties: { desired: { retentionDays: RULES.retentionDays, quiet: quietTwin() } } }, '*')
        .catch((err) => context.warn(`retentionDays/quiet not set for ${pairing.deviceId}: ${err.message}`));

    const key = device.authentication.symmetricKey.primaryKey;
    const host = process.env.IOTHUB_HOST;
    context.log(`PIN redeemed, created device ${pairing.deviceId}`);
    return {
      jsonBody: {
        deviceId: pairing.deviceId,
        connectionString: `HostName=${host};DeviceId=${pairing.deviceId};SharedAccessKey=${key}`,
      },
    };
  },
});