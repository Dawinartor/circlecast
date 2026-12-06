// The Messages table: the only place that reads or writes it.
//
// Partition = the circle (circleId; "*" for an operator message to every circle). Before
// Patch 72a every message was in the one partition "msg", and each query for status, sender
// or day read all of them. Rows there are still read (LEGACY) until they are gone: sent and
// cancelled ones expire after RETENTION_DAYS, queued and parked ones are moved by the daily
// cleanup (moveLegacyWaiting). Remove LEGACY once the operator page shows 0 old rows.
//
// Fields: rowKey "<ms>-<6 hex>", from (device ID or "admin"), circleId, text, status
// (queued | parked | sent | cancelled), day (Berlin), createdAt, sentAt, delivered, recipients,
// order, parkedUntil, kind ("instant" announcement | "priority" sent now), by ("operator" |
// "moderator", who sent an announcement), source ("member" if missing; later "guest", "channel").
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');
const { DEFAULT_CIRCLE, circleOf } = require('./circles');

const LEGACY = 'msg';
const LEGACY_CHECK_MS = 10 * 60_000;   // how long "no old rows left" is believed
const WAITING = ['queued', 'parked'];

const partitionOf = (circleId) => circleId || DEFAULT_CIRCLE;
const sourceOf = (m) => m.source || 'member';

// ---------- Old partition ----------
let legacyEmptyAt = 0;
async function legacyLeft() {
  if (Date.now() - legacyEmptyAt < LEGACY_CHECK_MS) return false;
  const messages = await table('Messages');
  for await (const _ of messages.listEntities({ queryOptions: { filter: odata`PartitionKey eq ${LEGACY}`, select: ['RowKey'] } })) return true;
  legacyEmptyAt = Date.now();
  return false;
}

// Rows still in the old partition (operator page, System)
async function legacyCount() {
  let n = 0;
  for await (const _ of (await table('Messages')).listEntities({ queryOptions: { filter: odata`PartitionKey eq ${LEGACY}`, select: ['RowKey'] } })) n++;
  return n;
}

// ---------- Filters ----------
// Conditions besides the partition. status / statusNot: one value or a list.
function conditions({ status, statusNot, from, day, rowKeyGe, rowKeyLt, createdAfter } = {}) {
  const parts = [];
  const list = (v) => (Array.isArray(v) ? v : [v]);
  if (status !== undefined) parts.push(`(${list(status).map((s) => odata`status eq ${s}`).join(' or ')})`);
  if (statusNot !== undefined) for (const s of list(statusNot)) parts.push(odata`status ne ${s}`);
  if (from !== undefined) parts.push(odata`from eq ${String(from)}`);
  if (day !== undefined) parts.push(odata`day eq ${String(day)}`);
  if (rowKeyGe !== undefined) parts.push(odata`RowKey ge ${String(rowKeyGe)}`);
  if (rowKeyLt !== undefined) parts.push(odata`RowKey lt ${String(rowKeyLt)}`);
  if (createdAfter) parts.push(odata`createdAt gt ${String(createdAfter)}`);
  return parts;
}

async function query(filterParts, select) {
  const messages = await table('Messages');
  const rows = [];
  const filter = filterParts.join(' and ');
  for await (const m of messages.listEntities({ queryOptions: { ...(filter ? { filter } : {}), ...(select ? { select } : {}) } })) rows.push(m);
  return rows;
}

// Messages of the given circles (circleIds: list, may contain "*"; null = every partition)
// matching the conditions. One query per circle partition, plus the old partition while it has
// rows. Unsorted.
async function listMessages({ circleIds = null, ...where } = {}) {
  const cond = conditions(where);
  if (circleIds === null) return query(cond);
  const wanted = new Set(circleIds.map(partitionOf));
  const rows = [];
  for (const pk of wanted) rows.push(...(await query([odata`PartitionKey eq ${pk}`, ...cond])));
  if (await legacyLeft()) {
    for (const m of await query([odata`PartitionKey eq ${LEGACY}`, ...cond])) if (wanted.has(circleOf(m))) rows.push(m);
  }
  return rows;
}

// One message of a circle, or null (also found in the old partition)
async function getMessage(circleId, rowKey) {
  if (!rowKey) return null;
  const messages = await table('Messages');
  const found = await getOrNull(messages, partitionOf(circleId), String(rowKey));
  if (found) return found;
  const old = await getOrNull(messages, LEGACY, String(rowKey));
  return old && circleOf(old) === partitionOf(circleId) ? old : null;
}

// fields with circleId; the partition follows from it
async function createMessage(fields) {
  const partitionKey = partitionOf(fields.circleId);
  await (await table('Messages')).createEntity({ ...fields, partitionKey, circleId: partitionKey });
  return { ...fields, partitionKey, circleId: partitionKey };
}

// msg: a row read through this module (has partitionKey and rowKey). etag: only if unchanged.
async function updateMessage(msg, patch, { etag } = {}) {
  return (await table('Messages')).updateEntity(
    { partitionKey: msg.partitionKey ?? partitionOf(msg.circleId), rowKey: msg.rowKey, ...patch },
    'Merge',
    etag ? { etag } : undefined
  );
}

async function deleteMessage(msg) {
  try {
    await (await table('Messages')).deleteEntity(msg.partitionKey ?? partitionOf(msg.circleId), msg.rowKey);
    return true;
  } catch (err) {
    if (err.statusCode === 404) return false;
    throw err;
  }
}

// Daily cleanup: queued and parked rows of the old partition move to their circle's partition.
// Safe to run twice: an existing copy is kept, the old row is deleted only if unchanged (ETag).
async function moveLegacyWaiting() {
  const messages = await table('Messages');
  let moved = 0;
  for (const m of await query([odata`PartitionKey eq ${LEGACY}`, ...conditions({ status: WAITING })])) {
    const { partitionKey, etag, timestamp, ...fields } = m;
    const circleId = circleOf(m);
    try {
      await messages.createEntity({ ...fields, partitionKey: circleId, circleId });
    } catch (err) {
      if (err.statusCode !== 409) throw err;   // moved before, the old row just wasn't deleted
    }
    try {
      await messages.deleteEntity(LEGACY, m.rowKey, { etag });
      moved++;
    } catch (err) {
      if (err.statusCode === 412) {
        // Changed meanwhile (e.g. sent): drop the copy again, try tomorrow
        await messages.deleteEntity(circleId, m.rowKey).catch(() => {});
      } else if (err.statusCode !== 404) throw err;
    }
  }
  if (moved) legacyEmptyAt = 0;
  return moved;
}

// Tests: forget the "old partition is empty" cache
const clearCache = () => { legacyEmptyAt = 0; };

module.exports = {
  LEGACY, WAITING, partitionOf, sourceOf,
  listMessages, getMessage, createMessage, updateMessage, deleteMessage, moveLegacyWaiting, legacyCount, clearCache,
};
