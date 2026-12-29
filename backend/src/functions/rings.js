// The growth rings of all circles the device is in (its home and the ones it reads along or writes in,
// Patch 142; until then only the home), for app and pager (Patch 130, lib/rings.js):
//   GET  /api/device/rings?span=week|month|year|total   -> the picture. &for=pager: ready to draw,
//                                    with the words in the person's language (lib/rings-pager.js)
//   POST /api/rings          { device, token, on?, style?, lang?, plans? }   -> the style, and when this
//                                    pager shows them by itself (Patch 131/132, lib/rings-plan.js); only
//                                    what is in it changes. An app only has the style
//   POST /api/rings/preview  { device, token, span? }   -> shows them on this pager for 15 s now
// Signed in in the header like GET /api/device/latest: an app by its token, a pager by its send
// token. Only while the add-on "Jahresringe" is on in the home circle. Only counts, never a text or name.
const { app } = require('@azure/functions');
const { table, registry } = require('../lib/clients');
const { authenticateDevice } = require('../lib/auth');
const { circleOf, getCircle } = require('../lib/circles');
const { CAN_WRITE, audienceCircles } = require('../lib/memberships');
const { deliverTo } = require('../lib/delivery');
const { SPANS, ringsOf } = require('../lib/rings');
const { today, sinceOf } = require('../lib/rings-store');
const { planOf, withChange, rulesFor } = require('../lib/rings-plan');
const { forPager } = require('../lib/rings-pager');

const PREVIEW_SECONDS = 15;
const answer = (status, error) => ({ answer: { status, jsonBody: { error } } });

// { deviceId, sender, circle, circles } of a pager or app whose circle has the add-on, or { answer }
async function caller(request, body, context) {
  const auth = await authenticateDevice(request, body, context);
  if (!auth) return answer(401, 'Dieses Gerät ist nicht mehr im Circle.');
  if (!CAN_WRITE.includes(auth.sender.type || 'pager')) return answer(403, 'Das geht nur mit Pager und App.');
  const circle = await getCircle(circleOf(auth.sender));
  if (!circle?.ringsAllowed) return answer(403, 'Die Jahresringe sind in deinem Circle nicht eingeschaltet.');
  return { ...auth, circle, circles: await audienceCircles({ ...auth.sender, rowKey: auth.deviceId }) };
}

app.http('device-rings', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'device/rings',
  handler: async (request, context) => {
    const who = await caller(request, {}, context);
    if (who.answer) return who.answer;
    const span = request.query?.get?.('span') || 'week';
    if (!SPANS.includes(span)) return answer(400, 'Diesen Zeitraum gibt es nicht.').answer;
    const data = await ringsOf(who.circles, span);
    const pager = request.query?.get?.('for') === 'pager';
    return {
      headers: { 'Cache-Control': 'private, no-store' },
      jsonBody: pager ? forPager(data, { ...planOf(who.sender), today: today() }) : { ...data, circles: who.circles.length },
    };
  },
});

app.http('rings', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'rings',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const who = await caller(request, body, context);
    if (who.answer) return who.answer;
    const pager = who.sender.type === 'pager';
    if (!pager && (body.on !== undefined || body.plans !== undefined)) return answer(400, 'Diese Einstellung gibt es nur für Pager.').answer;
    const before = planOf(who.sender);
    const { plan, error } = withChange(before, body);
    if (error) return answer(400, error).answer;
    // The twin first, it costs an IoT Hub message: only if the pager's rules change
    const since = await sinceOf(who.circles) ?? today();
    const rules = rulesFor(plan, since);
    if (pager && (!who.sender.rings || JSON.stringify(rules) !== JSON.stringify(rulesFor(before, since)))) {
      try {
        await registry.updateTwin(who.deviceId, { properties: { desired: { rings: rules } } }, '*');
      } catch (err) {
        context.warn(`Rings for ${who.deviceId} not saved: ${err.message}`);
        return answer(503, 'Konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.').answer;
      }
    }
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: who.deviceId, rings: JSON.stringify(plan) }, 'Merge');
    context.log(`Rings of ${who.deviceId}: ${plan.style}${pager ? ', ' : ''}${!pager ? '' : SPANS.map((s) => `${s} ${rules[s]}`).join(', ')}`);
    return { jsonBody: { ok: true, rings: pager ? plan : { style: plan.style, lang: plan.lang } } };
  },
});

// Only a control message: nothing is stored, and a pager that doesn't get it soon never shows it.
// The pager then loads the picture itself, that takes a few seconds.
app.http('ringsPreview', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'rings/preview',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const who = await caller(request, body, context);
    if (who.answer) return who.answer;
    if (who.sender.type !== 'pager') return answer(400, 'Diese Einstellung gibt es nur für Pager.').answer;
    if (!who.sender.connected) return answer(409, 'Dein Pager ist gerade offline.').answer;
    const { plans } = planOf(who.sender);
    const span = SPANS.includes(body.span) ? body.span : SPANS.find((s) => plans[s].on) ?? 'week';
    try {
      const payload = JSON.stringify({ type: 'rings-preview', span, seconds: PREVIEW_SECONDS });
      const { delivered } = await deliverTo([who.deviceId], () => payload, context, { expiresInMs: 20_000, bucket: who.circle.id });
      if (!delivered) throw new Error('not delivered');
    } catch (err) {
      context.warn(`Rings preview for ${who.deviceId} failed: ${err.message}`);
      return answer(503, 'Vorschau konnte nicht gesendet werden. Bitte gleich nochmal versuchen.').answer;
    }
    context.log(`Rings preview on ${who.deviceId}`);
    return { jsonBody: { ok: true, span, seconds: PREVIEW_SECONDS } };
  },
});
