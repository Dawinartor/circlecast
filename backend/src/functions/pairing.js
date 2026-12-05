// POST /api/pairing  (admin only, protected by the function key)
// Body: {} or { circleId }  (default circle "inner")
// Creates a 6-digit PIN for the circle, valid for 15 minutes (lib/pins.js). The device joins
// that circle when it redeems the PIN (claim.js); nothing is created before that.
// GET /api/pairing/{pin}  (admin only): {used, expired, deviceId, type}. The admin page asks every
// few seconds while a PIN is open, to show "Pager gekoppelt". Reads only the Pairings table, so it
// costs no IoT Hub messages. The same two exist as actions of /api/manage and /api/mod
// (pairing, pairing-status), there limited to the circle.
const { app } = require('@azure/functions');
const { table, getOrNull } = require('../lib/clients');
const { DEFAULT_CIRCLE, getCircle } = require('../lib/circles');
const { createPin } = require('../lib/pins');

app.http('pairing', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'pairing',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const circleId = /^[a-z0-9-]{1,40}$/.test(String(body.circleId ?? '')) ? body.circleId : DEFAULT_CIRCLE;
    if (!(await getCircle(circleId))) return { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } };
    const result = await createPin(circleId);
    context.log(`PIN created for ${result.deviceId} in circle ${circleId}, valid until ${result.expiresAt}`);
    return { jsonBody: result };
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
