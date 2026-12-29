// Operator area: David with the function key, header x-functions-key.
//   GET  /api/manage                  operator page (web/operator.html, static, no data without the key)
//   GET  /api/manage/operator         everything across circles for that page (lib/operator.js; ?fresh=1: firmware facts read again)
//   POST /api/manage/circle-create    { name, tag?, color? }  a new circle
//   POST /api/manage/circle-update    { circleId, name?, tag?, color?, status?, appsAllowed?, maxPerDay?, maxLength?, maxWaiting?, welcomeText?,
//                                     channelsAllowed?, guestsAllowed?, imagesAllowed?, tipsAllowed?, helpAllowed?, joinAllowed?,
//                                     vaultAllowed?, vaultPerDay?, ringsAllowed? }
//   POST /api/manage/addon-set        { addon: "channels" | "guests" | "images" | "tips" | "ui" | "help", on }  an add-on for the whole platform (Patch 86)
//   POST /api/manage/tip-release      { id, on }  a tip "Neu in CircleCast" from draft to everyone, or back (Patch 94)
//   POST /api/manage/help-list        every request, the questions and answers (lib/help.js, Patch 96)
//   POST /api/manage/help-history     { id }  the history of one request
//   POST /api/manage/help-answer      { id, text }  answer (or change the answer), closes the request
//   POST /api/manage/help-close|help-reopen|help-delete { id };  help-note { id, text } only for the operator
//   POST /api/manage/faq-save         { id?, q, a, requestId? };  faq-delete|faq-up { id };  faq-suggest {}
//   POST /api/manage/circle-delete    { circleId }  only an empty circle, never the last one
//   POST /api/manage/circle-delete-force { circleId, confirm? }  a circle with its devices; without confirm only counts
//   POST /api/manage/migrate-inner    { run? }  the first circle becomes a normal one (once, Patch 90); without run only counts
//   POST /api/manage/device-update    { deviceId, circleId?, listen?, operator? }  move a device, what it reads along in
//   POST /api/manage/announce-all     { text }  announcement on every device of every circle, 3 minutes
//   POST /api/manage/guest-create     { circleId, label, days }  a guest send link, 1 to 3 days (lib/guests.js)
// One circle, as on the moderator page (lib/circle-admin.js; "Moderieren" opens it with the key):
//   GET  /api/manage/overview         devices with online state, queue, history, rules (?fresh=1: firmware facts read again)
//   POST /api/manage/cancel           { rowKey }  remove a queued or parked message
//   POST /api/manage/send-now         { rowKey }  send a queued or parked message to all pagers right now
//   POST /api/manage/queue-settings   { mode, gap }  order of the queue and gap in minutes (15/30/45/60, lib/queue.js)
//   POST /api/manage/move             { rowKey, direction: "up" | "down" }  change the queue order
//   POST /api/manage/park             { rowKey, until }  hold one of the admin's own queued messages back, until a time (ISO) or null
//   POST /api/manage/unpark           { rowKey }  put a parked message back, at the front of the queue
//   POST /api/manage/broadcast        { text, park }  queue a message from the admin (shown like any message);
//                                     park = { until: ISO | null } holds it back right away
//   POST /api/manage/instant          { text }    show an announcement on all pagers right now, for 3 minutes
//   POST /api/manage/reset-limit      { deviceId }  give a pager its full daily limit again
//   POST /api/manage/remove           { deviceId }  remove a pager from the circle (remote reset, IoT Hub + table)
//   POST /api/manage/device-label     { deviceId, nickname?, icon? }  nickname and icon in the device lists only (Patch 81)
//   POST /api/manage/reset            { scope: "pagers" | "circle", confirm }  remove all pagers, or reset the whole circle
//   POST /api/manage/pairing          a PIN for "Pager hinzufügen" (same as POST /api/pairing)
//   POST /api/manage/pairing-status   { pin }  used yet? (same as GET /api/pairing/{pin})
//   POST /api/manage/circle-save      { maxLength?, maxPerDay?, maxWaiting?, appsAllowed? }  rules of the circle
//   POST /api/manage/guest-revoke     { deviceId }  a guest link of the circle stops working
//   POST /api/manage/countdown        { label, date }  countdown in the standby ("" and "" removes it, lib/countdown.js)
//   POST /api/manage/channel-set      { channelId, perDay }  how many of the circle's channel a day (0-10, at most 5 active)
// Channels of the circle (Patch 76/77; since 78b the circle's moderator runs them, the operator only
// allows them per circle with circle-update channelsAllowed):
//   POST /api/manage/channel-create   { name, tag?, color?, type: "manual" | "rss", source?, rules?, perDay? }
//   POST /api/manage/channel-update   { channelId, name?, tag?, color?, status?, source?, rules? }
//   POST /api/manage/channel-delete   { channelId }  its messages stay until they expire
//   POST /api/manage/channel-post     { channelId, text }  a message into a text channel
//   POST /api/manage/channel-preview  { source, rules }  newest 5 entries of a feed as the pager would show them
//   POST /api/manage/feeds-run        fetch the feeds right away (defined in feeds.js)
//   POST /api/manage/mod-link         { modId? }  a new link for one moderator of the circle (the old one stops working);
//                                     without modId: the first one, which it makes if need be
//   POST /api/manage/mod-remove       { circleId, modId }  one moderator loses the access, the others stay (Patch 118)
//   POST /api/manage/invite-create    { name, circleId? }  an invitation to moderate, once and for 7 days (lib/invites.js);
//                                     without circleId the person makes a circle of their own
//   POST /api/manage/invite-drop      { id }  it stops working
//   POST /api/manage/cleanup          run the daily cleanup right away (defined in cleanup.js, for testing with curl)
//   POST /api/manage/rollout          offer the current firmware release to all official pagers, tidy old offers;
//                                     { deviceIds: [...] } only to these (Patch 89d, e.g. a test pager first)
//   POST /api/manage/send-link        { deviceId }  the pager's send page link (developer tools on the admin page)
//   POST /api/manage/operator-key-create { deviceId }  a new operator key for an operator pager (Patch 88),
//                                     answered once with its send link; the old key stops working
//   POST /api/manage/operator-key-revoke { deviceId }  the key stops working, the pager sends to its home only
// Every circle action takes the circle as "circleId" in the body (overview: ?circle=);
// without it: 400. The actions themselves are in lib/circle-admin.js; a moderator uses the same ones for
// their circle only (functions/mod.js).
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');
const { table, registry, getOrNull } = require('../lib/clients');
const { htmlHeaders } = require('../lib/security');
const { loadManifest, otaFor, firmwareInfo } = require('../lib/firmware');
const { sendToken } = require('../lib/rules');
const { getCircle } = require('../lib/circles');
const { ACTIONS, firmwareRows } = require('../lib/circle-admin');
const { renewModToken } = require('../lib/mod-token');
const operator = require('../lib/operator');
const { createGuest } = require('../lib/guests');
const { newToken, hashToken } = require('../lib/auth');
const { isOperatorPager } = require('../lib/send-targets');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'web', 'operator.html'), 'utf8');
const PAGE_HEADERS = htmlHeaders(PAGE);

app.http('manage-page', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'manage',
  handler: async () => ({ headers: PAGE_HEADERS, body: PAGE }),
});

const CIRCLE_ID = /^[a-z0-9-]{1,40}$/;

// The circle a request is about: body.circleId, for GET ?circle=. Returns { circle } or
// { problem }, the answer if none was given or it doesn't exist.
async function circleFor(request, body) {
  const id = String((request.method === 'GET' ? request.query?.get?.('circle') : body.circleId) || '');
  if (!id) return { problem: { status: 400, jsonBody: { error: 'Bitte einen Circle wählen.' } } };
  const circle = CIRCLE_ID.test(id) ? await getCircle(id, { fresh: true }) : null;
  return circle ? { circle } : { problem: { status: 404, jsonBody: { error: 'Diesen Circle gibt es nicht.' } } };
}

// One function per action, named manage-<action> as before (log queries look for these names)
for (const [action, handler] of Object.entries(ACTIONS)) {
  app.http(`manage-${action}`, {
    methods: [action === 'overview' ? 'GET' : 'POST'],
    authLevel: 'function',
    route: `manage/${action}`,
    handler: async (request, context) => {
      const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
      const { circle, problem } = await circleFor(request, body);
      if (problem) return problem;
      return handler({ circle, body, query: request.query, request, context, role: 'operator' });
    },
  });
}

// Across circles (lib/operator.js)
app.http('manage-operator', {
  methods: ['GET'],
  authLevel: 'function',
  route: 'manage/operator',
  handler: async (request, context) => operator.view({ query: request.query, context }),
});
for (const [action, handler] of Object.entries(operator.OPERATOR_ACTIONS)) {
  app.http(`manage-${action}`, {
    methods: ['POST'],
    authLevel: 'function',
    route: `manage/${action}`,
    handler: async (request, context) => handler({ body: await request.json().catch(() => ({})), context, request }),
  });
}

// POST /api/manage/mod-link  { circleId, modId? }
// A new link for one moderator of the circle (lib/mod-token.js). Answered once: only the hash is stored, the old link
// stops working at once. Never logged.
app.http('manage-mod-link', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/mod-link',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { circle, problem } = await circleFor(request, body);
    if (problem) return problem;
    const secret = await renewModToken(circle.id, body.modId === undefined ? undefined : String(body.modId));
    if (!secret) return { status: 404, jsonBody: { error: 'Diesen Moderator gibt es nicht mehr.' } };
    const origin = new URL(request.url).origin;
    context.log(`Admin created a new moderator link for circle ${circle.id}`);
    return { jsonBody: { ok: true, circleId: circle.id, url: `${origin}/api/mod#${circle.id}.${secret}` } };
  },
});

// POST /api/manage/guest-create  { circleId, label, days }
// A guest send link for the circle, valid 1 to 3 days. Answered once: only the token's hash is
// stored. The link opens the normal send page. Never logged.
app.http('manage-guest-create', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/guest-create',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { circle, problem } = await circleFor(request, body);
    if (problem) return problem;
    if (!circle.guestsAllowed) return { status: 403, jsonBody: { error: 'Gäste-Links sind für diesen Circle ausgeschaltet (Add-Ons).' } };
    const { guest, token, error } = await createGuest(circle.id, { label: body.label, days: body.days });
    if (error) return { status: 400, jsonBody: { error } };
    const origin = new URL(request.url).origin;
    context.log(`Admin created guest link ${guest.deviceId} for ${circle.id}, valid until ${guest.expiresAt}`);
    return { jsonBody: { ok: true, ...guest, url: `${origin}/api/compose#${guest.deviceId}.${token}` } };
  },
});

// POST /api/manage/rollout
// Puts the current release (backend/firmware, see lib/firmware.js) into the desired property
// "ota" of every official pager that runs another version. Pagers with self-built firmware
// (channel "dev") get nothing, and neither do pagers that don't report their firmware yet.
// The pagers pick it up right away if online, otherwise on their next connect.
// Also tidies up offers that are out of date: pagers that already run the release and pagers
// with their own firmware lose the offer (it is the biggest field in the twin, and every
// twin read is charged by size), so the admin page also stops showing an old failure.
// The firmware facts come from one fresh twin query instead of a getTwin per pager.
app.http('manage-rollout', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/rollout',
  handler: async (request, context) => {
    const manifest = loadManifest();
    if (!manifest) return { status: 404, jsonBody: { error: 'Kein Firmware-Release im Backend. Erst release.py ausführen und deployen.' } };

    const devicesTable = await table('Devices');
    const result = { version: manifest.version, started: 0, current: 0, custom: 0, unknown: 0, failed: 0, tidied: 0 };
    let facts;
    try {
      facts = await firmwareRows({ fresh: true });
    } catch (err) {
      context.error(`Rollout: firmware query failed: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Firmware-Stand der Pager nicht lesbar. Bitte gleich nochmal versuchen.' } };
    }
    const byId = new Map(facts.map((row) => [row.deviceId, row]));
    // Only some pagers (Patch 89d): the others keep what they have, also an old offer
    const body = await request.json().catch(() => ({}));
    const only = Array.isArray(body.deviceIds) ? new Set(body.deviceIds.map(String)) : null;
    if (only && !only.size) return { status: 400, jsonBody: { error: 'Bitte mindestens einen Pager wählen.' } };
    for await (const d of devicesTable.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      if (only && !only.has(d.rowKey)) continue;
      try {
        const row = byId.get(d.rowKey) ?? {};
        const info = firmwareInfo(row);
        const offered = typeof row.offered === 'string' ? row.offered : null;
        const setOffer = (ota) => registry.updateTwin(d.rowKey, { properties: { desired: { ota } } }, '*');   // null removes it

        if (info.channel === 'dev') {
          result.custom++;
          if (offered) { await setOffer(null); result.tidied++; }
          continue;
        }
        const ota = info.channel === 'official' ? otaFor(manifest, info.chip) : null;
        if (!ota) { result.unknown++; continue; }   // old firmware or a chip without a build
        if (info.version === manifest.version) {
          result.current++;
          if (offered) { await setOffer(null); result.tidied++; }
          continue;
        }
        await setOffer(ota);
        result.started++;
      } catch (err) {
        result.failed++;
        context.warn(`Rollout: ${d.rowKey} not updated: ${err.message}`);
      }
    }
    await firmwareRows({ fresh: true }).catch(() => {});   // the page shows the new offers right away
    context.log(`Admin rolled out ${manifest.version}${only ? ` to ${[...only].join(', ')}` : ''}: ${JSON.stringify(result)}`);
    return { jsonBody: { ok: true, ...result } };
  },
});

// POST /api/manage/send-link  { deviceId }
// The link the pager's send QR points to, so the admin can pass it on (e.g. to someone whose
// pager is out of reach). It carries the pager's send token: whoever has it can send as this
// pager, until the pager is removed. Never logged.
app.http('manage-send-link', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/send-link',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const entry = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!entry) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
    let device;
    try {
      ({ responseBody: device } = await registry.get(deviceId));
    } catch (err) {
      context.warn(`Send link for ${deviceId}: device not readable: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Pager im IoT Hub nicht gefunden.' } };
    }
    const token = sendToken(device.authentication.symmetricKey.primaryKey);
    const origin = new URL(request.url).origin;   // same host as the admin page, like the pager's BACKEND_BASE
    context.log(`Admin copied the send link of ${deviceId}`);
    return { jsonBody: { ok: true, deviceId, url: `${origin}/api/compose#${deviceId}.${token}` } };
  },
});

// POST /api/manage/operator-key-create  { deviceId }  (Patch 88)
// The key that lets an operator pager's send page write into other circles. Answered once, with
// the pager's send link plus "&k=<key>"; only the hash is stored, a new key replaces the old one.
// Never logged.
app.http('manage-operator-key-create', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/operator-key-create',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const entry = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!entry) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
    if (!isOperatorPager(entry)) return { status: 400, jsonBody: { error: 'Das ist kein Betreiber-Pager.' } };
    let device;
    try {
      ({ responseBody: device } = await registry.get(deviceId));
    } catch (err) {
      context.warn(`Operator key for ${deviceId}: device not readable: ${err.message}`);
      return { status: 503, jsonBody: { error: 'Pager im IoT Hub nicht gefunden.' } };
    }
    const key = newToken();
    const at = new Date().toISOString();
    await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, operatorKeyHash: hashToken(key), operatorKeyAt: at }, 'Merge');
    const token = sendToken(device.authentication.symmetricKey.primaryKey);
    const origin = new URL(request.url).origin;
    context.log(`Admin made a new operator key for ${deviceId}`);
    return { jsonBody: { ok: true, deviceId, keyAt: at, url: `${origin}/api/compose#${deviceId}.${token}&k=${key}` } };
  },
});

// POST /api/manage/operator-key-revoke  { deviceId }  (Patch 88): the key stops working at once
app.http('manage-operator-key-revoke', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/operator-key-revoke',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId ?? '');
    const devices = await table('Devices');
    const entry = deviceId ? await getOrNull(devices, 'device', deviceId) : null;
    if (!entry) return { status: 404, jsonBody: { error: 'Diesen Pager gibt es nicht.' } };
    await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, operatorKeyHash: '', operatorKeyAt: '' }, 'Merge');
    context.log(`Admin revoked the operator key of ${deviceId}`);
    return { jsonBody: { ok: true } };
  },
});
