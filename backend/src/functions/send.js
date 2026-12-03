// Sending to the circle
//   POST /api/status      { device, token }            -> name, limits, queue, settings, device info
//   POST /api/send        { device, token, text }      -> put a message in the queue
//   POST /api/brightness  { device, token, percent }   -> backlight of this pager (5-100 %)
//   POST /api/standby     { device, token, show, clock, brightness } -> what this pager shows during the quiet hours
//   POST /api/standby/preview { device, token }        -> shows that standby on this pager for 15 s
// Delivery does not happen here but in the timer in dispatch.js.
const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const { table, registry } = require('../lib/clients');
const { deliverTo } = require('../lib/delivery');
const { checkText, RULES, quietTwin, berlinParts, verifySender, sentTodayCount } = require('../lib/rules');
const { queueSettings, queuedMessages, lastSent, predictedOrder } = require('../lib/queue');

const BRIGHTNESS_MIN = 5;
const BRIGHTNESS_DEFAULT = 60;   // same as the firmware
// Standby during the quiet hours (firmware/src/standby.h): logo, clock or both, the clock format
// and its own brightness
const STANDBY_SHOW = ['logo', 'clock', 'both'];
const STANDBY_CLOCK = ['24h', '24h-seconds', '12h'];
const STANDBY_DEFAULT = { show: 'both', clock: '24h', brightness: 20 };   // same as the firmware
const PREVIEW_SECONDS = 15;

function standbyFrom(desired) {
  const s = desired.standby ?? {};
  return {
    show: STANDBY_SHOW.includes(s.show) ? s.show : STANDBY_DEFAULT.show,
    clock: STANDBY_CLOCK.includes(s.clock) ? s.clock : STANDBY_DEFAULT.clock,
    brightness: Number.isInteger(s.brightness) ? s.brightness : STANDBY_DEFAULT.brightness,
  };
}

// Settings and device info from the device twin. A twin that can't be read only
// leaves those parts empty, sending still works.
async function twinInfo(deviceId) {
  try {
    const { responseBody: twin } = await registry.getTwin(deviceId);
    const desired = twin.properties?.desired ?? {};
    const reported = twin.properties?.reported ?? {};
    return {
      brightness: Number.isInteger(desired.brightness) ? desired.brightness : BRIGHTNESS_DEFAULT,
      standby: standbyFrom(desired),
      wifi: typeof reported.wifi === 'string' ? reported.wifi : null,
      firmware: typeof reported.firmware === 'string' ? reported.firmware : null,          // version (build date on old pagers)
      firmwareBuilt: typeof reported.firmwareBuilt === 'string' ? reported.firmwareBuilt : null,
    };
  } catch {
    return { brightness: BRIGHTNESS_DEFAULT, standby: { ...STANDBY_DEFAULT }, wifi: null, firmware: null, firmwareBuilt: null };
  }
}

// No send times on purpose: when a message appears stays a surprise.
// Other people's messages are only counted, never shown.
async function statusFor(deviceId, sender) {
  const queue = await queuedMessages();
  const settings = await queueSettings();
  // Place in line as it will go out; in random mode there is none
  const ordered = predictedOrder(queue, settings, (await lastSent()).turns);
  const sentToday = await sentTodayCount(deviceId);
  const mine = (ordered ?? queue).find((m) => m.from === deviceId);   // this pager's next message
  const twin = await twinInfo(deviceId);
  return {
    name: sender.name,
    rules: { maxLength: RULES.maxLength, maxPerDay: RULES.maxPerDay, maxWaiting: RULES.maxWaiting },
    sentToday,
    remainingToday: Math.max(0, RULES.maxPerDay - sentToday),
    // No place in line when the circle draws by chance
    waiting: mine ? { position: ordered ? ordered.indexOf(mine) + 1 : null, text: mine.text } : null,
    waitingCount: queue.filter((m) => m.from === deviceId).length,
    queueLength: queue.length,
    settings: {
      brightness: twin.brightness,
      brightnessMin: BRIGHTNESS_MIN,
      standby: twin.standby,
      quietFrom: RULES.quietFrom,
      quietUntil: RULES.quietUntil,
    },
    device: {
      deviceId,
      name: sender.name,
      connected: sender.connected ?? null,
      pairedAt: sender.createdAt ?? null,
      wifi: twin.wifi,
      firmware: twin.firmware,
      firmwareBuilt: twin.firmwareBuilt,
    },
  };
}

// Tells the sending pager that the message is queued, so it can leave the send QR.
// Short expiry: a confirmation that arrives minutes later would only confuse.
// Failures are logged but never fail the request, the message is queued either way.
async function confirmToPager(deviceId, context) {
  try {
    const payload = JSON.stringify({ type: 'queued' });   // no time on purpose: when it appears stays a surprise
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
    return { jsonBody: await statusFor(body.device, sender) };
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

    const status = await statusFor(body.device, sender);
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
    const after = await statusFor(body.device, sender);
    await confirmToPager(body.device, context);
    return { status: 202, jsonBody: { ok: true, status: after } };
  },
});

// Writes the brightness into the device twin. The pager gets it within a second if it is
// online, otherwise on its next connect, and keeps it in flash.
app.http('brightness', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'brightness',
  handler: async (request, context) => {
    const { body, sender } = await readSender(request);
    if (!sender) return FORBIDDEN;
    const percent = Number(body.percent);
    if (!Number.isInteger(percent) || percent < BRIGHTNESS_MIN || percent > 100) {
      return { status: 400, jsonBody: { error: `Helligkeit zwischen ${BRIGHTNESS_MIN} und 100 %.` } };
    }
    try {
      await registry.updateTwin(body.device, { properties: { desired: { brightness: percent } } }, '*');
    } catch (err) {
      context.warn(`Brightness for ${body.device} not saved: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Helligkeit konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.' } };
    }
    context.log(`Brightness of ${body.device} set to ${percent} %`);
    return { jsonBody: { ok: true, brightness: percent } };
  },
});

// Writes the standby choice into the device twin, together with the current quiet hours, so a
// pager that hasn't had them yet (paired before the standby existed) gets them right away.
app.http('standby', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'standby',
  handler: async (request, context) => {
    const { body, sender } = await readSender(request);
    if (!sender) return FORBIDDEN;
    const brightness = Number(body.brightness);
    if (!STANDBY_SHOW.includes(body.show) || !STANDBY_CLOCK.includes(body.clock) ||
        !Number.isInteger(brightness) || brightness < BRIGHTNESS_MIN || brightness > 100) {
      return { status: 400, jsonBody: { error: 'Ungültige Auswahl für die Nachtruhe.' } };
    }
    const standby = { show: body.show, clock: body.clock, brightness };
    try {
      await registry.updateTwin(body.device, { properties: { desired: { standby, quiet: quietTwin() } } }, '*');
    } catch (err) {
      context.warn(`Standby for ${body.device} not saved: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Konnte nicht gespeichert werden. Bitte gleich nochmal versuchen.' } };
    }
    context.log(`Standby of ${body.device} set to ${standby.show} / ${standby.clock} / ${standby.brightness} %`);
    return { jsonBody: { ok: true, standby } };
  },
});

// Shows the standby on this pager for a few seconds, with the choice already saved in the twin,
// also outside the quiet hours. Only a control message: nothing is stored, and a pager that
// doesn't get it within a short time never shows it (a late preview would only confuse).
// Pagers with firmware before the preview ignore it.
app.http('standbyPreview', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'standby/preview',
  handler: async (request, context) => {
    const { body, sender } = await readSender(request);
    if (!sender) return FORBIDDEN;
    if (!sender.connected) {
      return { status: 409, jsonBody: { error: 'Dein Pager ist gerade offline.' } };
    }
    try {
      const payload = JSON.stringify({ type: 'standby-preview', seconds: PREVIEW_SECONDS });
      const { delivered } = await deliverTo([body.device], () => payload, context, { expiresInMs: 20_000 });
      if (!delivered) throw new Error('not delivered');
    } catch (err) {
      context.warn(`Standby preview for ${body.device} failed: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Vorschau konnte nicht gesendet werden. Bitte gleich nochmal versuchen.' } };
    }
    context.log(`Standby preview on ${body.device}`);
    return { jsonBody: { ok: true, seconds: PREVIEW_SECONDS } };
  },
});
