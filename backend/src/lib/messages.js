// The Messages table: the only place that reads or writes it.
//
// Partition = the circle (circleId; "*" for an operator message to every circle). The one
// partition "msg" from before Patch 72a is empty and no longer read (Patch 90).
//
// Fields: rowKey "<ms>-<6 hex>", from (device ID or "admin"), circleId, text, status
// (queued | parked | sent | cancelled), day (Berlin), createdAt, sentAt, delivered, recipients,
// order, parkedUntil, kind ("instant" announcement | "priority" sent now), by ("operator" |
// "moderator", who sent an announcement), image (true: a picture, lib/images.js),
// vault (true: a secret message, lib/vault.js), source ("member" if missing; later "guest", "channel").
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');

const WAITING = ['queued', 'parked'];

// Every message belongs to a circle: a missing one is a bug, not some default circle
function partitionOf(circleId) {
  if (!circleId) throw new Error('Message without a circle');
  return String(circleId);
}
const sourceOf = (m) => m.source || 'member';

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
// matching the conditions. One query per circle partition. Unsorted.
async function listMessages({ circleIds = null, ...where } = {}) {
  const cond = conditions(where);
  if (circleIds === null) return query(cond);
  const wanted = new Set(circleIds.map(partitionOf));
  const rows = [];
  for (const pk of wanted) rows.push(...(await query([odata`PartitionKey eq ${pk}`, ...cond])));
  return rows;
}

// One message of a circle, or null
async function getMessage(circleId, rowKey) {
  if (!rowKey) return null;
  return getOrNull(await table('Messages'), partitionOf(circleId), String(rowKey));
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

module.exports = {
  WAITING, sourceOf, listMessages, getMessage, createMessage, updateMessage, deleteMessage,
};
