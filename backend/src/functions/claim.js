// POST /api/claim  (public, called by the pager during setup, or by the app / Home Assistant)
// Body: { "pin": "482913", "type": "pager" | "app" | "ha" }   (type: pagers before v0.6.0 send none)
// Exchanges a valid PIN once for the device credentials. The device ID is "<type>-<suffix of the PIN>".
//   pager     created in IoT Hub now, answers with its connection string
//   app / ha  a row in Devices, answers with a token for
//             "Authorization: Bearer <deviceId>:<token>" (lib/auth.js); only if the circle allows
//             apps (circle.appsAllowed).
//             Home Assistant then links up to IoT Hub itself (POST /api/device/iot, Patch 80).
// Welcome text of the circle (Patch 73): a new pager gets it as its stored message ("lastMessage"
// in the twin, shown when it first connects); app and Home Assistant get it from
// GET /api/device/latest until the circle has a newer message. Not in Messages: no history,
// doesn't count against any limit.
const { twinMessage } = require('../lib/twin-message');
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { RULES, quietTwin } = require('../lib/rules');
const { getCircle } = require('../lib/circles');
const { TOKEN_TYPES, newToken, hashToken } = require('../lib/auth');
const throttle = require('../lib/throttle');
const { twinValue } = require('../lib/countdown');   // wrong PINs: 10 a minute per address, 100 overall
const { createOrGetDevice } = require('../lib/devices');
const { isFull, FULL } = require('../lib/circle-size');

app.http('claim', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'claim',
  handler: async (request, context) => {
    if (await throttle.blocked('claim', request)) {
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
      const fails = await throttle.fail('claim', request);
      context.warn(`Invalid PIN attempt (${fails} from this address this minute)`);
      return { status: 403, jsonBody: { error: 'PIN ungültig oder abgelaufen.' } };
    }

    // A PIN for an operator pager (Patch 88) only makes a pager; checked before the PIN is used up
    if (pairing.operator === true && type !== 'pager') {
      return { status: 400, jsonBody: { error: 'Diese PIN ist für einen Betreiber-Pager.' } };
    }
    // A PIN for joining (Patch 115) is for a device that has a circle already (device-circles.js)
    if (pairing.join === true) {
      return { status: 400, jsonBody: { error: 'Diese PIN ist zum Beitreten mit einem Gerät, das schon in einem Circle ist.' } };
    }
    const circleId = pairing.circleId;
    const circle = await getCircle(circleId, { fresh: true });
    if (!circle) return { status: 403, jsonBody: { error: 'Diesen Circle gibt es nicht mehr.' } };
    if (pairing.operator === true && circle.private) return { status: 403, jsonBody: { error: 'Dieser Circle ist privat, ein Betreiber-Pager kann nicht dazu.' } };
    if (type !== 'pager' && !circle.appsAllowed) {
      return { status: 403, jsonBody: { error: 'In diesem Circle sind App und Home Assistant nicht freigeschaltet.' } };
    }
    // Before the PIN is used up, so it still works once there is room again (Patch 126)
    if (await isFull(circleId)) return { status: 403, jsonBody: { error: FULL } };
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
        await devices.upsertEntity({ partitionKey: 'device', rowKey: deviceId, type, circleId, welcomed: circleId, tokenHash: hashToken(token), createdAt: now, joinedAt: now, lastSeen: now }, 'Replace');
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

    const pairedAt = new Date().toISOString();
    await devices.upsertEntity({
      partitionKey: 'device',
      rowKey: deviceId,
      type: 'pager',
      circleId,   // the circle of the PIN
      welcomed: circleId,   // circles it has been in: the welcome text comes once per circle (lib/operator.js)
      createdAt: pairedAt,
      joinedAt: pairedAt,   // "Im Circle seit" (lib/joined.js); a move sets it again
      // Operator pager (Patch 88): only on the server, the firmware knows nothing of it. Always
      // written, with no key yet: pairing again without the switch makes it a normal pager.
      operator: pairing.operator === true,
      operatorKeyHash: '',
      operatorKeyAt: '',
    });

    // Tell the new pager how long to keep a message and when the quiet hours are.
    // The daily cleanup keeps both in sync later. With a welcome text, it is the pager's first message.
    const desired = { retentionDays: RULES.retentionDays, quiet: quietTwin() };
    if (circle.welcomeText) desired.lastMessage = twinMessage({ id: `${Date.now()}-welcome`, text: circle.welcomeText, own: false });
    if (circle.countdownDate) desired.countdown = twinValue(circle);   // the circle's countdown for the standby (Patch 74)
    await registry.updateTwin(deviceId, { properties: { desired } }, '*')
        .catch((err) => context.warn(`retentionDays/quiet${circle.welcomeText ? '/welcome' : ''} not set for ${deviceId}: ${err.message}`));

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