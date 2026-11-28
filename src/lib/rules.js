// Regeln der Runde und Hilfsfunktionen für Zeit, Sende-Token und Warteschlange
const crypto = require('node:crypto');
const { table, registry, getOrNull } = require('./clients');

// Regeln aus den App-Einstellungen der Function App (Settings -> Environment variables).
// Fehlt eine Einstellung, gilt der Standardwert. Änderungen im Portal starten die App neu.
function setting(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== '' ? value : fallback;
}

const RULES = {
  maxLength: setting('MAX_LENGTH', 75),      // Zeichen pro Nachricht
  maxPerDay: setting('MAX_PER_DAY', 2),      // Nachrichten pro Gerät und Tag
  maxWaiting: setting('MAX_WAITING', 1),     // gleichzeitig wartende Nachrichten pro Gerät
  gapMinutes: setting('GAP_MINUTES', 60),    // Mindestabstand zwischen zwei Nachrichten in der Runde
  quietFrom: setting('QUIET_FROM', 22),      // Nachtruhe ab ... Uhr (Europe/Berlin)
  quietUntil: setting('QUIET_UNTIL', 7),     // ... bis ... Uhr. Gleiche Werte = keine Nachtruhe
};

const TZ = 'Europe/Berlin';
const TOKEN_CONTEXT = 'send-v1';   // bei Bedarf hochzählen, dann sind alle alten Sende-QRs ungültig

// ---------- Zeit in Berlin ----------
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
  if (from === until) return false;                       // Nachtruhe aus
  if (from > until) return hour >= from || hour < until;  // über Mitternacht, z. B. 22–7
  return hour >= from && hour < until;                    // innerhalb eines Tages, z. B. 13–15
}

// Nächster Zeitpunkt >= date, der nicht in der Nachtruhe liegt (in 5-Minuten-Schritten gesucht)
function nextAllowed(date) {
  let t = new Date(date);
  while (isQuiet(t)) t = new Date(t.getTime() + 5 * 60_000);
  return t;
}

// ---------- Sende-Token ----------
// Pager und Backend berechnen dasselbe Token aus dem Geräteschlüssel. Kein Speicher nötig.
function sendToken(deviceKeyBase64) {
  return crypto.createHmac('sha256', Buffer.from(deviceKeyBase64, 'base64'))
    .update(TOKEN_CONTEXT)
    .digest('base64url')
    .slice(0, 16);
}

// Prüft Gerät + Token. Liefert den Eintrag aus der Devices-Tabelle oder null.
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
  return entry;
}

// ---------- Warteschlange ----------
async function queuedMessages() {
  const messages = await table('Messages');
  const list = [];
  for await (const m of messages.listEntities({ queryOptions: { filter: "PartitionKey eq 'msg' and status eq 'queued'" } })) {
    list.push(m);
  }
  return list.sort((a, b) => a.rowKey.localeCompare(b.rowKey));   // älteste zuerst
}

async function lastSentAt() {
  const state = await table('State');
  const entry = await getOrNull(state, 'state', 'lastSent');
  return entry ? new Date(entry.at) : null;
}

// Voraussichtliche Sendezeiten für die aktuelle Warteschlange
async function schedule(queue) {
  const last = await lastSentAt();
  let slot = new Date(Math.max(Date.now(), last ? last.getTime() + RULES.gapMinutes * 60_000 : 0));
  const result = [];
  for (const m of queue) {
    slot = nextAllowed(slot);
    result.push({ rowKey: m.rowKey, eta: slot.toISOString() });
    slot = new Date(slot.getTime() + RULES.gapMinutes * 60_000);
  }
  return result;
}

async function sentTodayCount(deviceId) {
  const messages = await table('Messages');
  const { day } = berlinParts();
  let count = 0;
  const filter = `PartitionKey eq 'msg' and from eq '${deviceId}' and day eq '${day}'`;
  for await (const _ of messages.listEntities({ queryOptions: { filter, select: ['RowKey'] } })) count++;
  return count;
}

module.exports = { RULES, berlinParts, isQuiet, sendToken, verifySender, queuedMessages, lastSentAt, schedule, sentTodayCount };
