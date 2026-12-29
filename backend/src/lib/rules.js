// Circle rules and helpers for time and send tokens (the queue is in queue.js)
const crypto = require('node:crypto');
const CircleLayout = require('../web/shared/circle-layout');
const { table, registry, getOrNull } = require('./clients');

// Rules come from the Function App's app settings (Settings -> Environment variables).
// A missing setting falls back to the default. Changing them in the portal restarts the app.
// maxLength, maxPerDay, maxWaiting and gapMinutes are only the defaults: each circle can keep
// its own values (circles.js). Quiet hours and retention are the same for all circles.
function setting(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== '' ? value : fallback;
}

const RULES = {
  maxLength: setting('MAX_LENGTH', 75),      // characters per message
  maxPerDay: setting('MAX_PER_DAY', 2),      // messages per device and day
  maxWaiting: setting('MAX_WAITING', 1),     // queued messages per device at a time
  gapMinutes: setting('GAP_MINUTES', 60),    // minimum gap between two messages in the circle
  quietFrom: setting('QUIET_FROM', 22),      // quiet hours start at ... o'clock (Europe/Berlin)
  quietUntil: setting('QUIET_UNTIL', 7),     // ... and end at ... o'clock. Equal values = no quiet hours
  retentionDays: Math.max(1, setting('RETENTION_DAYS', 14)),   // days a message is kept (history, twins, pagers)
};

const TZ = 'Europe/Berlin';
// The same time zone for the pagers (POSIX format, for the standby clock)
const POSIX_TZ = 'CET-1CEST,M3.5.0,M10.5.0/3';

// Desired property "quiet" for the pagers: they go into standby during the quiet hours
function quietTwin() {
  return { from: RULES.quietFrom, until: RULES.quietUntil, tz: POSIX_TZ };
}
const TOKEN_CONTEXT = 'send-v1';   // bump this to invalidate all existing send QR codes

// ---------- Time in Berlin ----------
function berlinParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), minute: Number(get('minute')) };
}

function isQuiet(date = new Date()) {
  const { hour } = berlinParts(date);
  const { quietFrom: from, quietUntil: until } = RULES;
  if (from === until) return false;                       // quiet hours off
  if (from > until) return hour >= from || hour < until;  // across midnight, e.g. 22–7
  return hour >= from && hour < until;                    // within one day, e.g. 13–15
}

// Next time >= date outside quiet hours (searched in 5-minute steps)
function nextAllowed(date) {
  let t = new Date(date);
  while (isQuiet(t)) t = new Date(t.getTime() + 5 * 60_000);
  return t;
}

// ---------- Retention ----------
// Message IDs (row keys) start with the time in ms: "1764488400000-a1b2c3". 0 = unknown.
function messageTime(id) {
  const ms = Number.parseInt(String(id), 10);
  return Number.isFinite(ms) ? ms : 0;
}

// Messages created before this time (ms, as row key prefix) are past the retention period
function retentionCutoff(now = Date.now()) {
  return now - RULES.retentionDays * 24 * 60 * 60_000;
}

// ---------- Send token ----------
// Pager and backend derive the same token from the device key. No storage needed.
function sendToken(deviceKeyBase64) {
  return crypto.createHmac('sha256', Buffer.from(deviceKeyBase64, 'base64'))
    .update(TOKEN_CONTEXT)
    .digest('base64url')
    .slice(0, 16);
}

// Checks device + token. Returns the entry from the Devices table or null.
async function verifySender(deviceId, token) {
  if (typeof deviceId !== 'string' || typeof token !== 'string' || !/^pager-[a-z0-9-]{1,40}$/.test(deviceId)) return null;
  const devices = await table('Devices');
  const entry = await getOrNull(devices, 'device', deviceId);
  if (!entry) return null;
  let device;
  try {
    ({ responseBody: device } = await registry.get(deviceId));
  } catch {
    return null;
  }
  if (device.status !== 'enabled') return null;
  const expected = Buffer.from(sendToken(device.authentication.symmetricKey.primaryKey));
  const given = Buffer.from(token);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  // Online state for the device info on the send page
  entry.connected = device.connectionState === 'Connected';
  return entry;
}

// Messages a device sent today in its circle (its partition, see messages.js).
// Messages cancelled by the admin don't count against the daily limit,
// and neither do messages from before the admin reset the limit (limitResetAt on the device).
// Secret messages have their own limit (Patch 133): only they with vault: true, never without.
// circleId: another circle than its home (an operator pager's copies, Patch 88): each circle has
// its own count; the limit reset is the home circle's.
async function sentTodayCount(deviceId, { circleId, vault = false } = {}) {
  const { listMessages } = require('./messages');   // here: messages.js needs circles.js, which needs this file
  const { circleOf } = require('./circles');
  const { day } = berlinParts();
  const device = await getOrNull(await table('Devices'), 'device', deviceId);
  const home = circleOf(device);
  const circle = circleId || home;
  const rows = await listMessages({
    circleIds: [circle], from: deviceId, day, statusNot: 'cancelled', createdAfter: circle === home ? device?.limitResetAt : undefined,
  });
  return rows.filter((m) => (m.vault === true) === vault).length;
}

// ---------- Message text ----------
// Cleans up the text (line breaks kept) and checks the rules and whether it fits on the display.
// admin: the admin may also send the two CircleCast circles (⭕ and U+E000); for everyone else they
// are characters the pager can't show, with the same message as any other.
// maxLength: the circle's limit (circles.js), RULES.maxLength if not given.
// Returns { text } or { error }.
function checkText(raw, { admin = false, maxLength = RULES.maxLength, announce = false } = {}) {
  const text = CircleLayout.normalize(raw);
  const length = CircleLayout.length(text);   // umlauts, emojis and line breaks count as one character each
  if (!length) return { error: 'Die Nachricht ist leer.' };
  if (length > maxLength) return { error: `Höchstens ${maxLength} Zeichen, das sind ${length}.` };
  const unsupported = CircleLayout.unsupported(text, { admin });
  if (unsupported.length) {
    const letters = CircleLayout.letterHint(unsupported);
    if (letters) return { error: letters };
    const emojis = CircleLayout.emojisFor(admin).map((e) => e.char).join(' ');
    return { error: `Diese Zeichen kann der Pager nicht anzeigen: ${unsupported.join(' ')}. An Emojis gehen ${emojis}.` };
  }
  if (!CircleLayout.fits(text, { admin, announce })) return { error: 'Die Nachricht passt so nicht aufs Display. Bitte kürzer fassen oder weniger Zeilen.' };
  return { text };
}

module.exports = { checkText, RULES, quietTwin, berlinParts, messageTime, retentionCutoff, isQuiet, nextAllowed, sendToken, verifySender, sentTodayCount };
