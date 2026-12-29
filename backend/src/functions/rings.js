// The growth rings of the device's home circle (Patch 130, lib/rings.js), for app and pager:
//   GET /api/device/rings?span=week|month|year|total
// Signed in in the header like GET /api/device/latest: an app by its token, a pager by its send
// token. Only while the add-on "Jahresringe" is on in the circle. Only counts, never a text or name.
const { app } = require('@azure/functions');
const { authenticateDevice } = require('../lib/auth');
const { circleOf, getCircle } = require('../lib/circles');
const { CAN_WRITE } = require('../lib/memberships');
const { SPANS, ringsOf } = require('../lib/rings');

app.http('device-rings', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'device/rings',
  handler: async (request, context) => {
    const auth = await authenticateDevice(request, {}, context);
    if (!auth) return { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };
    if (!CAN_WRITE.includes(auth.sender.type || 'pager')) return { status: 403, jsonBody: { error: 'Das geht nur mit Pager und App.' } };
    const circle = await getCircle(circleOf(auth.sender));
    if (!circle?.ringsAllowed) return { status: 403, jsonBody: { error: 'Die Jahresringe sind in deinem Circle nicht eingeschaltet.' } };
    const span = request.query?.get?.('span') || 'week';
    if (!SPANS.includes(span)) return { status: 400, jsonBody: { error: 'Diesen Zeitraum gibt es nicht.' } };
    return { headers: { 'Cache-Control': 'private, no-store' }, jsonBody: await ringsOf(circle.id, span) };
  },
});
