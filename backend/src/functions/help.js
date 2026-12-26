// POST /api/help  Help in the app and on the pager's send page (Patch 96, lib/help.js), only while
// the add-on is on in the device's home circle. Signed in like /api/status; not for guests and
// Home Assistant.
//   {}                        -> { faq: [{ id, q, a }], requests: [the device's own], topics }
//   { ask: { topic, text } }  -> a new request to the operator, answered like {}
//   { seen: true }            -> the device has seen the answers (the dot goes away)
const { app } = require('@azure/functions');
const { authenticateDevice } = require('../lib/auth');
const { circleOf, getCircle } = require('../lib/circles');
const { firmwareRows } = require('../lib/circle-admin');
const help = require('../lib/help');

// "iPhone", "Android" or "Computer": helps with the answer, more isn't kept
function phoneOf(request) {
  const agent = String(request.headers?.get?.('user-agent') ?? '');
  return /iPhone|iPad|iPod/.test(agent) ? 'iPhone' : /Android/.test(agent) ? 'Android' : agent ? 'Computer' : '';
}

// The pager's firmware from the facts the operator page uses anyway (cached, no twin read of its own)
async function firmwareOf(deviceId) {
  try {
    return (await firmwareRows()).find((r) => r.deviceId === deviceId)?.firmware || '';
  } catch { return ''; }
}

app.http('help', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'help',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const auth = await authenticateDevice(request, body, context);
    if (!auth) return { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };
    const { deviceId, sender } = auth;
    const circle = await getCircle(circleOf(sender));
    if (!['app', 'pager'].includes(sender.type) || !circle?.helpAllowed) return { status: 403, jsonBody: { error: 'Die Hilfe ist in deinem Circle nicht eingeschaltet.' } };

    if (body.seen === true) {
      if (sender.helpNews === true) await help.setNews(deviceId, false);
      return { jsonBody: { ok: true } };
    }
    if (body.ask !== undefined) {
      const firmware = sender.type === 'pager' ? await firmwareOf(deviceId) : '';
      const result = await help.ask({
        deviceId, type: sender.type, nickname: sender.nickname, circleId: circle.id, circleName: circle.name,
        connected: sender.connected, firmware, phone: phoneOf(request),
      }, body.ask ?? {});
      if (result.error) return { status: result.status, jsonBody: { error: result.error } };
      context.log(`Help request ${result.id} from ${deviceId} in ${circle.id}`);   // never the text
    }
    const faq = (await help.listFaq()).map(({ id, q, a }) => ({ id, q, a }));
    return { jsonBody: { ok: true, faq, requests: await help.ownRequests(deviceId), topics: help.TOPICS } };
  },
});
