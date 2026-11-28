// Senden in die Runde
//   POST /api/status  { device, token }          -> Name, Limits, Warteschlange
//   POST /api/send    { device, token, text }    -> Nachricht in die Warteschlange stellen
// Ausgeliefert wird nicht hier, sondern vom Timer in dispatch.js.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table } = require('../lib/clients');
const { RULES, berlinParts, verifySender, queuedMessages, schedule, sentTodayCount } = require('../lib/rules');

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
    nextFreeSlot: (await schedule([...queue, { rowKey: 'neu' }])).at(-1).eta,
  };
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

    const text = String(body.text ?? '').replace(/\s+/g, ' ').trim();
    const length = [...text].length;   // Umlaute und Emojis zählen als ein Zeichen
    if (!length) return { status: 400, jsonBody: { error: 'Die Nachricht ist leer.' } };
    if (length > RULES.maxLength) {
      return { status: 400, jsonBody: { error: `Höchstens ${RULES.maxLength} Zeichen, das sind ${length}.` } };
    }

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
      rowKey: `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`,   // sortiert nach Eingang
      from: body.device,
      fromName: sender.name,
      text,
      status: 'queued',
      day: berlinParts(now).day,
      createdAt: now.toISOString(),
    });

    context.log(`Nachricht von ${body.device} (${sender.name}) in die Warteschlange gestellt`);
    return { status: 202, jsonBody: { ok: true, status: await statusFor(body.device, sender.name) } };
  },
});
