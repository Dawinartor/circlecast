// Sending to the circle
//   POST /api/status  { device, token }          -> name, limits, queue
//   POST /api/send    { device, token, text }    -> put a message in the queue
// Delivery does not happen here but in the timer in dispatch.js.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table } = require('../lib/clients');
const { deliverTo } = require('../lib/delivery');
const { checkText, RULES, berlinParts, verifySender, queuedMessages, schedule, sentTodayCount } = require('../lib/rules');

async function statusFor(deviceId, name) {
  const queue = await queuedMessages();
  const etas = await schedule(queue);
  const sentToday = await sentTodayCount(deviceId);
  const mine = queue.findIndex((m) => m.from === deviceId);
  return {
    name,
    rules: RULES,
    sentToday,
    remainingToday: Math.max(0, RULES.maxPerDay - sentToday),
    waiting: mine >= 0 ? { position: mine + 1, eta: etas[mine].eta, text: queue[mine].text } : null,
    waitingCount: queue.filter((m) => m.from === deviceId).length,
    queueLength: queue.length,
    nextFreeSlot: (await schedule([...queue, { rowKey: 'new' }])).at(-1).eta,
  };
}

// "erscheint gegen 18:55" / "erscheint morgen gegen 07:00", in Berlin time
function etaLabel(iso) {
  const eta = new Date(iso);
  const time = eta.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const day = (d) => berlinParts(d).day;
  const tomorrow = new Date(Date.now() + 86_400_000);
  if (day(eta) === day(new Date())) return `erscheint gegen ${time}`;
  if (day(eta) === day(tomorrow)) return `erscheint morgen gegen ${time}`;
  return `erscheint gegen ${time}`;
}

// Tells the sending pager that the message is queued, so it can leave the send QR.
// Short expiry: a confirmation that arrives minutes later would only confuse.
// Failures are logged but never fail the request, the message is queued either way.
async function confirmToPager(deviceId, status, context) {
  try {
    const payload = JSON.stringify({ type: 'queued', when: status.waiting ? etaLabel(status.waiting.eta) : '' });
    await deliverTo([deviceId], () => payload, context, { expiresInMs: 60_000 });
  } catch (err) {
    context.warn(`Confirmation to ${deviceId} failed: ${err.message}`);
  }
}

async function readSender(request) {
  const body = await request.json().catch(() => ({}));
  const sender = await verifySender(body.device, body.token);
  return { body, sender };
}

const FORBIDDEN = { status: 403, jsonBody: { error: 'Dieser Sende-Link ist ungültig. Bitte den QR-Code am Pager neu scannen.' } };

app.http('status', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'status',
  handler: async (request) => {
    const { body, sender } = await readSender(request);
    if (!sender) return FORBIDDEN;
    return { jsonBody: await statusFor(body.device, sender.name) };
  },
});

app.http('send', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'send',
  handler: async (request, context) => {
    const { body, sender } = await readSender(request);
    if (!sender) return FORBIDDEN;

    const { text, error } = checkText(body.text);
    if (error) return { status: 400, jsonBody: { error } };

    const status = await statusFor(body.device, sender.name);
    if (status.waitingCount >= RULES.maxWaiting) {
      return { status: 429, jsonBody: { error: 'Deine letzte Nachricht wartet noch. Danach kannst du wieder senden.', status } };
    }
    if (status.remainingToday <= 0) {
      return { status: 429, jsonBody: { error: `Du hast heute schon ${RULES.maxPerDay} Nachrichten gesendet.`, status } };
    }

    const messages = await table('Messages');
    const now = new Date();
    await messages.createEntity({
      partitionKey: 'msg',
      rowKey: `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`,   // sorted by arrival
      from: body.device,
      fromName: sender.name,
      text,
      status: 'queued',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
    });

    context.log(`Queued message from ${body.device} (${sender.name})`);
    const after = await statusFor(body.device, sender.name);
    await confirmToPager(body.device, after, context);
    return { status: 202, jsonBody: { ok: true, status: after } };
  },
});
