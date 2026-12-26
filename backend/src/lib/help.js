// Help (Patch 96, add-on "help"): questions and answers the operator writes, and requests from the
// devices. A request goes to the operator only, never to the circle or its moderator.
// Everything is in the table Support, so it costs next to nothing and nothing goes over IoT Hub:
//   PK "faq"       RK id   { q, a, position, updatedAt }
//   PK "request"   RK id   { deviceId, deviceType, nickname, circleId, circleName, firmware, connected,
//                            phone, topic, text, status, answer, createdAt, answeredAt, doneAt }
//                          status: open | answered | closed (done without an answer)
//   PK "log-<id>"  RK time { type, text }  the history of one request, only ever added to:
//                          asked, answered, changed, note, closed, reopened, faq
// Done requests stay until the operator deletes them; the daily cleanup doesn't touch them. What
// was known about the device is copied into the request, so it is complete after the device is gone.
// Devices.helpNews = true: there is an answer the device hasn't seen yet (the dot at the gear).
const crypto = require('node:crypto');
const { odata } = require('@azure/data-tables');
const { table, getOrNull, deleteWhere } = require('./clients');
const { RULES } = require('./rules');

const TOPICS = { pager: 'Pager', app: 'App', messages: 'Nachrichten', other: 'Sonstiges', idea: 'Verbesserungsvorschlag' };   // idea: violet everywhere (Patch 103)
const LIMITS = { text: [5, 500], answer: 1000, note: 500, open: 3, perDay: 5, faq: 30, q: 120, a: 800 };
const OWN_MAX = 10;        // a device sees its newest requests
const CACHE_MS = 60_000;
let faqCache = null;       // { value, at }

const support = () => table('Support');
const newId = () => `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
const ID = /^\d{13}-[0-9a-f]{6}$/;
const now = () => new Date().toISOString();

// Line breaks stay, other control characters go. null: too short or too long
function clean(raw, min, max) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const n = [...text].length;
  return n >= min && n <= max ? text : null;
}

async function rowsOf(pk, extra = '') {
  const list = [];
  const filter = odata`PartitionKey eq ${pk}` + extra;
  for await (const r of (await support()).listEntities({ queryOptions: { filter } })) list.push(r);
  return list;
}

// ---------- History ----------
let lastLog = 0;
async function log(id, type, text = '') {
  lastLog = Math.max(Date.now(), lastLog + 1);   // two steps in one millisecond keep their order
  await (await support()).createEntity({ partitionKey: `log-${id}`, rowKey: `${lastLog}-${crypto.randomBytes(2).toString('hex')}`, type, text, at: now() });
}
async function history(id) {
  if (!ID.test(id)) return [];
  return (await rowsOf(`log-${id}`)).sort((a, b) => String(a.rowKey).localeCompare(String(b.rowKey))).map((r) => ({ type: r.type, text: r.text || '', at: r.at }));
}

// ---------- Requests ----------
const full = (r) => ({
  id: r.rowKey, deviceId: r.deviceId, deviceType: r.deviceType, nickname: r.nickname || '', circleId: r.circleId, circleName: r.circleName,
  firmware: r.firmware || '', connected: r.connected ?? null, phone: r.phone || '', topic: r.topic, text: r.text, status: r.status, answer: r.answer || '',
  createdAt: r.createdAt, answeredAt: r.answeredAt || null, doneAt: r.doneAt || null,
});
const byNewest = (a, b) => String(b.id).localeCompare(String(a.id));
const allRequests = async () => (await rowsOf('request')).map(full).sort(byNewest);
const openCount = async () => (await rowsOf('request', " and status eq 'open'")).length;

// What the device itself sees: its own texts and the answer, not the notes
async function ownRequests(deviceId) {
  return (await rowsOf('request', odata` and deviceId eq ${deviceId}`)).map(full).sort(byNewest).slice(0, OWN_MAX)
    .map(({ id, topic, text, status, answer, createdAt }) => ({ id, topic, text, status, answer, createdAt }));
}

// device: { deviceId, type, nickname, circleId, circleName, firmware, connected, phone }.
// Returns { id } or { status, error } (German)
async function ask(device, { topic, text: raw } = {}) {
  const text = clean(raw, ...LIMITS.text);
  if (!text) return { status: 400, error: `Bitte beschreib es mit ${LIMITS.text[0]} bis ${LIMITS.text[1]} Zeichen.` };
  if (!Object.hasOwn(TOPICS, String(topic))) return { status: 400, error: 'Bitte ein Thema wählen.' };
  const mine = (await rowsOf('request', odata` and deviceId eq ${device.deviceId}`)).map(full);
  if (mine.filter((r) => r.status === 'open').length >= LIMITS.open) return { status: 429, error: 'Du hast schon drei offene Anfragen. Bitte warte auf eine Antwort.' };
  if (mine.filter((r) => Date.now() - Date.parse(r.createdAt) < 24 * 60 * 60_000).length >= LIMITS.perDay) return { status: 429, error: 'Für heute sind es genug Anfragen. Morgen geht es wieder.' };
  const id = newId();
  await (await support()).createEntity({
    partitionKey: 'request', rowKey: id, deviceId: device.deviceId, deviceType: device.type, nickname: device.nickname || '',
    circleId: device.circleId, circleName: device.circleName, firmware: device.firmware || '', phone: device.phone || '',
    ...(typeof device.connected === 'boolean' ? { connected: device.connected } : {}),
    topic, text, status: 'open', createdAt: now(),
  });
  await log(id, 'asked', text);
  return { id };
}

async function setNews(deviceId, on) {
  try {
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: deviceId, helpNews: on }, 'Merge');
  } catch (err) {
    if (err.statusCode !== 404) throw err;   // the device is gone, the request stays
  }
}

async function change(id, patch) {
  await (await support()).updateEntity({ partitionKey: 'request', rowKey: id, ...patch }, 'Merge');
  return full(await getOrNull(await support(), 'request', id));
}
const find = async (id) => { const r = ID.test(String(id)) ? await getOrNull(await support(), 'request', String(id)) : null; return r ? full(r) : null; };
const GONE = { status: 404, error: 'Diese Anfrage gibt es nicht mehr.' };

// The answer also closes the request. Answering again replaces it; the old one stays in the history.
async function answer(id, raw) {
  const r = await find(id);
  if (!r) return GONE;
  const text = clean(raw, 1, LIMITS.answer);
  if (!text) return { status: 400, error: `Die Antwort braucht 1 bis ${LIMITS.answer} Zeichen.` };
  const at = now();
  const request = await change(r.id, { answer: text, status: 'answered', answeredAt: r.answeredAt || at, doneAt: at });
  await log(r.id, r.answer ? 'changed' : 'answered', text);
  await setNews(r.deviceId, true);
  return { request };
}
async function close(id) {
  const r = await find(id);
  if (!r) return GONE;
  if (r.status !== 'open') return { request: r };
  const request = await change(r.id, { status: r.answer ? 'answered' : 'closed', doneAt: now() });
  await log(r.id, 'closed');
  return { request };
}
async function reopen(id) {
  const r = await find(id);
  if (!r) return GONE;
  if (r.status === 'open') return { request: r };
  const request = await change(r.id, { status: 'open', doneAt: '' });
  await log(r.id, 'reopened');
  return { request };
}
// Only for the operator, in the history
async function note(id, raw) {
  const r = await find(id);
  if (!r) return GONE;
  const text = clean(raw, 1, LIMITS.note);
  if (!text) return { status: 400, error: `Die Notiz braucht 1 bis ${LIMITS.note} Zeichen.` };
  await log(r.id, 'note', text);
  return { request: r };
}
async function remove(id) {
  const r = await find(id);
  if (!r) return GONE;
  await deleteWhere('Support', odata`PartitionKey eq ${`log-${r.id}`}`);
  await (await support()).deleteEntity('request', r.id);
  return { removed: true };
}

// ---------- Questions and answers ----------
async function listFaq({ fresh = false } = {}) {
  if (!fresh && faqCache && Date.now() - faqCache.at < CACHE_MS) return faqCache.value;
  const value = (await rowsOf('faq')).sort((a, b) => a.position - b.position || String(a.rowKey).localeCompare(String(b.rowKey)))
    .map((r) => ({ id: r.rowKey, q: r.q, a: r.a, updatedAt: r.updatedAt }));
  faqCache = { value, at: Date.now() };
  return value;
}
const faqAnswer = async () => { faqCache = null; return { faq: await listFaq({ fresh: true }) }; };

// Without id a new one at the end. requestId: it came from an answer (noted in that history)
async function saveFaq({ id, q: rawQ, a: rawA, requestId } = {}) {
  const q = clean(String(rawQ ?? '').replace(/\n/g, ' '), 3, LIMITS.q);
  const a = clean(rawA, 1, LIMITS.a);
  if (!q) return { status: 400, error: `Die Frage braucht 3 bis ${LIMITS.q} Zeichen.` };
  if (!a) return { status: 400, error: `Die Antwort braucht 1 bis ${LIMITS.a} Zeichen.` };
  const list = await listFaq({ fresh: true });
  const t = await support();
  if (id !== undefined) {
    if (!list.some((f) => f.id === id)) return { status: 404, error: 'Diese Frage gibt es nicht mehr.' };
    await t.updateEntity({ partitionKey: 'faq', rowKey: id, q, a, updatedAt: now() }, 'Merge');
  } else {
    const last = Math.max(-1, ...(await rowsOf('faq')).map((r) => r.position));
    if (list.length >= LIMITS.faq) return { status: 400, error: `Höchstens ${LIMITS.faq} Fragen.` };
    await t.createEntity({ partitionKey: 'faq', rowKey: newId(), q, a, position: last + 1, updatedAt: now() });
    const from = requestId ? await find(requestId) : null;
    if (from) await log(from.id, 'faq', q);
  }
  return faqAnswer();
}
async function deleteFaq(id) {
  if (!(await listFaq({ fresh: true })).some((f) => f.id === id)) return { status: 404, error: 'Diese Frage gibt es nicht mehr.' };
  await (await support()).deleteEntity('faq', id);
  return faqAnswer();
}
async function moveFaqUp(id) {
  const list = await listFaq({ fresh: true });
  const at = list.findIndex((f) => f.id === id);
  if (at < 0) return { status: 404, error: 'Diese Frage gibt es nicht mehr.' };
  if (at > 0) {
    [list[at - 1], list[at]] = [list[at], list[at - 1]];
    const t = await support();
    for (const [position, f] of list.entries()) await t.updateEntity({ partitionKey: 'faq', rowKey: f.id, position }, 'Merge');
  }
  return faqAnswer();
}
// A start for an empty list, with the platform's own times
async function suggestFaq() {
  if ((await listFaq({ fresh: true })).length) return { status: 400, error: 'Es gibt schon Fragen.' };
  const quiet = RULES.quietFrom === RULES.quietUntil ? '' : ` Zwischen ${RULES.quietFrom} und ${RULES.quietUntil} Uhr ist Nachtruhe, danach geht es weiter.`;
  const days = RULES.retentionDays;
  const list = [
    ['Warum erscheint meine Nachricht nicht sofort?', `Nachrichten warten in einer Schlange und kommen mit Abstand nacheinander.${quiet}`],
    ['Warum kann ich heute nichts mehr senden?', 'Jeder hat pro Circle und Tag eine feste Zahl an Nachrichten. Wie viele noch frei sind, siehst du beim Senden. Morgen geht es wieder.'],
    ['Mein Pager ist offline. Was kann ich tun?', 'Zieh das Kabel kurz ab und steck es wieder ein. Hilft das nicht, halte die Taste 8 Sekunden gedrückt und richte das WLAN neu ein.'],
    ['Wer sieht meine Nachricht?', 'Alle in dem Circle, an den du sie schickst. Dein Name steht nicht dabei.'],
    ['Wie lange bleibt eine Nachricht gespeichert?', `${days} ${days === 1 ? 'Tag' : 'Tage'}. Danach wird sie gelöscht.`],
  ];
  const t = await support();
  for (const [position, [q, a]] of list.entries()) await t.createEntity({ partitionKey: 'faq', rowKey: newId(), q, a, position, updatedAt: now() });
  return faqAnswer();
}

const clearCache = () => { faqCache = null; };

module.exports = {
  TOPICS, LIMITS, ask, ownRequests, allRequests, openCount, history, answer, close, reopen, note, remove, setNews,
  listFaq, saveFaq, deleteFaq, moveFaqUp, suggestFaq, clearCache,
};
