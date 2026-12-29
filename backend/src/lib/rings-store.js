// The counters behind the growth rings ("Jahresringe", Patch 129): how many messages appeared in a
// circle, per day and hour. Only the time a message appeared, no text, no sender. They outlive the
// messages: a day's row stays RINGS_YEARS (default 5), the sum of a year for good.
//
// Nothing is counted while sending. The daily cleanup counts the finished days from the history,
// right before it deletes old messages (functions/cleanup.js); a run that was missed is made up for
// by the next one. The days after that (at least today) are counted live when somebody looks.
//   Rings, partition = circle:
//     d-2026-12-27  { n, hours }  hours: JSON, 24 numbers (Europe/Berlin). Written once and never
//                                 again: later some of that day's messages are already deleted.
//     y-2026        { n }         sum of the year's days, written again while days are added
//     meta          { since, countedUntil }   first counted day, last finished day
//
// What counts: every message that appeared for the circle, from its members, guests and the
// moderator's queue, texts, pictures and secret ones. Not announcements and not channels.
const { odata } = require('@azure/data-tables');
const { table, getOrNull, deleteWhere } = require('./clients');
const { listCircles } = require('./circles');
const { listMessages, sourceOf } = require('./messages');
const { berlinParts } = require('./rules');

const TABLE = 'Rings';
const DAY_MS = 86_400_000;
// At least 2: the year before must be complete when it is summed for the last time
const years = () => Math.max(2, Math.floor(Number(process.env.RINGS_YEARS)) || 5);

// Calendar days as "YYYY-MM-DD", no time zone involved
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const today = (now = Date.now()) => berlinParts(new Date(now)).day;

const counts = (m) => m.status === 'sent' && m.kind !== 'instant' && sourceOf(m) !== 'channel' && Number.isFinite(Date.parse(m.sentAt));

// Map day -> 24 counts, of the messages that appeared after the day `after` ("" = all)
function countDays(messages, after = '') {
  const days = new Map();
  for (const m of messages.filter(counts)) {
    const { day, hour } = berlinParts(new Date(m.sentAt));
    if (day <= after) continue;
    if (!days.has(day)) days.set(day, new Array(24).fill(0));
    days.get(day)[hour]++;
  }
  return days;
}

const sum = (hours) => hours.reduce((a, b) => a + b, 0);
function hoursOf(row) {
  try {
    const list = JSON.parse(row.hours);
    if (Array.isArray(list) && list.length === 24 && list.every(Number.isInteger)) return list;
  } catch { /* not readable: an empty day */ }
  return new Array(24).fill(0);
}

async function rows(circleId, from, before) {
  const list = [];
  const filter = odata`PartitionKey eq ${circleId} and RowKey ge ${from} and RowKey lt ${before}`;
  for await (const r of (await table(TABLE)).listEntities({ queryOptions: { filter } })) list.push(r);
  return list;
}
const sentOf = (circleId) => listMessages({ circleIds: [circleId], status: 'sent' });

// The finished days of one circle that are not counted yet. Returns how many had messages.
async function countCircle(circleId, now) {
  const client = await table(TABLE);
  const yesterday = addDays(today(now), -1);
  const meta = await getOrNull(client, circleId, 'meta');
  if (meta && meta.countedUntil >= yesterday) return 0;
  const days = [...countDays(await sentOf(circleId), meta?.countedUntil)].filter(([day]) => day <= yesterday).sort();
  if (!meta && !days.length) return 0;   // it starts with the first message

  for (const [day, hours] of days) {
    await client.createEntity({ partitionKey: circleId, rowKey: `d-${day}`, n: sum(hours), hours: JSON.stringify(hours) })
      .catch((err) => { if (err.statusCode !== 409) throw err; });   // an earlier run stopped half way
  }
  for (const year of new Set(days.map(([day]) => day.slice(0, 4)))) {
    const n = (await rows(circleId, `d-${year}-`, `d-${year}.`)).reduce((a, r) => a + r.n, 0);
    await client.upsertEntity({ partitionKey: circleId, rowKey: `y-${year}`, n }, 'Replace');
  }
  await client.upsertEntity({ partitionKey: circleId, rowKey: 'meta', since: meta?.since ?? days[0][0], countedUntil: yesterday }, 'Replace');
  return days.length;
}

// Days older than RINGS_YEARS go, once their year is summed
async function dropOldDays(circleId, now) {
  const [y, rest] = [Number(today(now).slice(0, 4)), today(now).slice(4)];
  const old = await rows(circleId, 'd-', `d-${y - years()}${rest}`);
  if (!old.length) return 0;
  const summed = new Set((await rows(circleId, 'y-', 'y.')).map((r) => r.rowKey.slice(2)));
  const client = await table(TABLE);
  let dropped = 0;
  for (const r of old.filter((r) => summed.has(r.rowKey.slice(2, 6)))) {
    await client.deleteEntity(circleId, r.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
    dropped++;
  }
  return dropped;
}

// Every circle, for the daily cleanup. One failing doesn't stop the others, but then the whole
// step fails, so the cleanup keeps the messages until they are counted.
async function countFinishedDays(context, now = Date.now()) {
  const result = { days: 0, dropped: 0 };
  let failed = 0;
  for (const { id } of await listCircles()) {
    try {
      result.days += await countCircle(id, now);
      result.dropped += await dropOldDays(id, now);
    } catch (err) {
      failed++;
      context.error(`Rings: circle ${id} not counted: ${err.message}`);
    }
  }
  if (failed) throw new Error(`${failed} circle(s) not counted`);
  return result;
}

// ---------- Reading ----------

// Several circles in one picture (Patch 142): what one circle has, added up. A message that went
// into several of them counts in each, the counters don't know which one it was.
const listOf = (circles) => [].concat(circles);
const earliest = (days) => days.filter(Boolean).sort()[0] ?? null;

// { days: Map day -> 24 counts, since } from the day `from` on, today included. circles: ID or list of IDs
async function readDays(circles, from) {
  const all = await Promise.all(listOf(circles).map((id) => daysOf(id, from)));
  const days = new Map();
  for (const one of all) for (const [day, hours] of one.days) days.set(day, days.has(day) ? days.get(day).map((n, h) => n + hours[h]) : [...hours]);
  return { days, since: earliest(all.map((one) => one.since)) };
}
async function daysOf(circleId, from) {
  const [stored, meta, sent] = await Promise.all([
    rows(circleId, `d-${from}`, 'd.'), getOrNull(await table(TABLE), circleId, 'meta'), sentOf(circleId)]);
  const live = countDays(sent, meta?.countedUntil);
  const days = new Map(stored.filter((r) => !live.has(r.rowKey.slice(2))).map((r) => [r.rowKey.slice(2), hoursOf(r)]));
  for (const [day, hours] of live) if (day >= from) days.set(day, hours);
  return { days, since: meta?.since ?? [...live.keys()].sort()[0] ?? null };
}

// { "2026": 1554, … }, today included. Years whose days are gone count as well.
async function readYears(circles) {
  const total = {};
  for (const one of await Promise.all(listOf(circles).map(yearsOf))) for (const [year, n] of Object.entries(one)) total[year] = (total[year] ?? 0) + n;
  return total;
}
async function yearsOf(circleId) {
  const [stored, meta, sent] = await Promise.all([
    rows(circleId, 'y-', 'y.'), getOrNull(await table(TABLE), circleId, 'meta'), sentOf(circleId)]);
  const total = Object.fromEntries(stored.map((r) => [r.rowKey.slice(2), r.n]));
  for (const [day, hours] of countDays(sent, meta?.countedUntil)) total[day.slice(0, 4)] = (total[day.slice(0, 4)] ?? 0) + sum(hours);
  return total;
}

// A circle that is reset or deleted takes its counters with it
const removeRings = (circleId) => deleteWhere(TABLE, odata`PartitionKey eq ${circleId}`);

// The first counted day, null before the first cleanup with a message
async function sinceOf(circles) {
  const client = await table(TABLE);
  return earliest((await Promise.all(listOf(circles).map((id) => getOrNull(client, id, 'meta')))).map((meta) => meta?.since));
}

module.exports = { addDays, today, sum, countDays, countFinishedDays, readDays, readYears, sinceOf, removeRings };
