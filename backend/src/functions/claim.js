// POST /api/claim  (public, called by the pager during setup, or by the app / Home Assistant)
// Body: { "pin": "482913", "type": "pager" | "app" | "ha" }   (type: pagers before v0.6.0 send none)
// Exchanges a valid PIN once for the device credentials. The device ID is "<type>-<suffix of the PIN>".
//   pager     created in IoT Hub now, answers with its connection string
//   app / ha  only a row in Devices (no IoT Hub), answers with a token for
//             "Authorization: Bearer <deviceId>:<token>" (lib/auth.js); only if the circle allows
//             apps (circle.appsAllowed, for the default circle also the app setting APPS_ALLOWED=true)
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { RULES, quietTwin } = require('../lib/rules');
const { DEFAULT_CIRCLE, getCircle } = require('../lib/circles');
const { TOKEN_TYPES, newToken, hashToken } = require('../lib/auth');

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

// Apps and Home Assistant may join: the circle's own switch (operator/moderator page), or for the
// default circle until then the app setting APPS_ALLOWED=true
const appsAllowed = (circle) => circle.appsAllowed || (circle.id === DEFAULT_CIRCLE && process.env.APPS_ALLOWED === 'true');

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
    const type = body.type === undefined ? 'pager' : body.type;
    if (type !== 'pager' && !TOKEN_TYPES.includes(type)) return { status: 400, jsonBody: { error: 'Unbekannter Gerätetyp.' } };
    const pin = String(body.pin ?? '').replace(/\D/g, '');
    const pairings = await table('Pairings');
    const pairing = pin.length === 6 ? await getOrNull(pairings, 'pin', pin) : null;
    const valid = pairing && !pairing.used && new Date(pairing.expiresAt) > new Date();

    if (!valid) {
      await throttle.upsertEntity({ partitionKey: 'claim', rowKey: minute, fails: fails + 1 }, 'Merge');
      context.warn(`Invalid PIN attempt (${fails + 1} this minute)`);
      return { status: 403, jsonBody: { error: 'PIN ungültig oder abgelaufen.' } };
    }

    const circleId = pairing.circleId || DEFAULT_CIRCLE;
    const circle = await getCircle(circleId);
    if (!circle) return { status: 403, jsonBody: { error: 'Diesen Circle gibt es nicht mehr.' } };
    if (type !== 'pager' && !appsAllowed(circle)) {
      return { status: 403, jsonBody: { error: 'In diesem Circle sind App und Home Assistant nicht freigeschaltet.' } };
    }
    // PINs from before Patch 65 only have the full pager ID
    const suffix = pairing.suffix || String(pairing.deviceId ?? '').replace(/^pager-/, '');
    const deviceId = type === 'pager' && pairing.deviceId ? pairing.deviceId : `${type}-${suffix}`;

    // Invalidate the PIN right away. The ETag prevents two devices from redeeming the same PIN at once.
    let claimed;
    try {
      claimed = await pairings.updateEntity(
          { partitionKey: 'pin', rowKey: pin, used: true, usedAt: new Date().toISOString(), redeemedId: deviceId, redeemedType: type },
          'Merge',
          { etag: pairing.etag }
      );
    } catch (err) {
      if (err.statusCode === 412) return { status: 403, jsonBody: { error: 'PIN wurde bereits verwendet.' } };
      throw err;
    }

    const devices = await table('Devices');
    if (type !== 'pager') {
      const token = newToken();
      const now = new Date().toISOString();
      try {
        await devices.upsertEntity({ partitionKey: 'device', rowKey: deviceId, type, circleId, tokenHash: hashToken(token), createdAt: now, lastSeen: now }, 'Replace');
      } catch (err) {
        await pairings.updateEntity({ partitionKey: 'pin', rowKey: pin, used: false }, 'Merge', { etag: claimed.etag }).catch(() => {});
        context.error(`Could not create ${type} device ${deviceId}: ${err.message}`);
        return { status: 503, jsonBody: { error: 'Gerät konnte nicht angelegt werden. Bitte gleich erneut versuchen.' } };
      }
      context.log(`PIN redeemed, created ${type} device ${deviceId}`);
      return { jsonBody: { deviceId, token, circle: { name: circle.name } } };
    }

    let device;
    try {
      device = await createOrGetDevice(deviceId);
    } catch (err) {
      // Device creation failed: release the PIN again so the pager can retry
      await pairings.updateEntity(
          { partitionKey: 'pin', rowKey: pin, used: false },
          'Merge',
          { etag: claimed.etag }
      ).catch(() => {});
      context.error(`Could not create device ${deviceId}: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Gerät konnte nicht angelegt werden. Bitte gleich erneut versuchen.' } };
    }

    await devices.upsertEntity({
      partitionKey: 'device',
      rowKey: deviceId,
      type: 'pager',
      circleId,   // the circle of the PIN
      createdAt: new Date().toISOString(),
    });

    // Tell the new pager how long to keep a message and when the quiet hours are.
    // The daily cleanup keeps both in sync later.
    await registry.updateTwin(deviceId, { properties: { desired: { retentionDays: RULES.retentionDays, quiet: quietTwin() } } }, '*')
        .catch((err) => context.warn(`retentionDays/quiet not set for ${deviceId}: ${err.message}`));

    const key = device.authentication.symmetricKey.primaryKey;
    const host = process.env.IOTHUB_HOST;
    context.log(`PIN redeemed, created device ${deviceId}`);
    return {
      jsonBody: {
        deviceId,
        connectionString: `HostName=${host};DeviceId=${deviceId};SharedAccessKey=${key}`,
      },
    };
  },
});