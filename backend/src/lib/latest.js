// The newest message of each circle, for app and Home Assistant (GET /api/device/latest):
// State row "latest-<circleId>" { rowKey, text, from, sentAt, image, vault }, written whenever a circle
// message goes out (delivery.js: dispatch and "send now"). Home Assistant asks every minute,
// so this is one point read instead of a query over the circle's messages.
// vault: JSON of a secret message's cables (Patch 133, lib/vault.js), its text is what may be read
// right now; both change with every cable (changeLatest).
// Announcements are kept apart ("announce-<circleId>"). Deleted with "Circle zurücksetzen" and
// the circle; the daily cleanup removes it once the message is past the retention period.
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');
const { listMessages } = require('./messages');

const keyOf = (circleId) => `latest-${circleId}`;

// Never throws: a missing pointer is rebuilt on the next read
async function saveLatest(circleId, { rowKey, text, from, image = false, vault = null, sentAt = new Date().toISOString() }, context) {
  try {
    await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: keyOf(circleId), messageKey: rowKey, text, from, image: image === true, ...(vault ? { vault: JSON.stringify(vault) } : {}), sentAt }, 'Replace');
  } catch (err) {
    context?.warn?.(`Newest message of ${circleId} not kept: ${err.message}`);
  }
}

// Text and cables of a secret message while it is still the newest. Never throws
async function changeLatest(circleId, rowKey, { text, vault }, context) {
  try {
    const state = await table('State');
    const row = await getOrNull(state, 'state', keyOf(circleId));
    if (row?.messageKey !== rowKey) return;
    await state.updateEntity({ partitionKey: 'state', rowKey: keyOf(circleId), text, vault: JSON.stringify(vault) }, 'Merge', { etag: row.etag });
  } catch (err) {
    if (err.statusCode !== 412) context?.warn?.(`Newest message of ${circleId} not changed: ${err.message}`);   // 412: a newer one came
  }
}

function parsed(raw) { try { return JSON.parse(raw) || null; } catch { return null; } }

// { rowKey, text, from, sentAt } or null. Without a pointer (first read after Patch 72a, or it
// was lost) it is built once from the circle's sent messages.
async function readLatest(circleId, context) {
  const row = await getOrNull(await table('State'), 'state', keyOf(circleId));
  if (row) return { rowKey: row.messageKey, text: row.text, from: row.from, image: row.image === true, ...(row.vault ? { vault: parsed(row.vault) } : {}), sentAt: row.sentAt };
  let newest = null;
  for (const m of await listMessages({ circleIds: [circleId], status: 'sent' })) {
    if (m.kind === 'instant' || m.source === 'channel') continue;   // channels have their own pointer
    if (!newest || String(m.sentAt) > String(newest.sentAt)) newest = m;
  }
  if (!newest) return null;
  const value = { rowKey: newest.rowKey, text: newest.text, from: newest.from, image: newest.image === true, sentAt: newest.sentAt };
  await saveLatest(circleId, value, context);
  return value;
}

// The newest message of each channel in a circle (Patch 76, per channel since Patch 78: a device
// only shows the channels it subscribed to), apart from the circle's own: only the circle's own
// devices get channels, devices reading along must not. State "latest-ch-<circleId>-<channelId>"
// { messageKey, text, sentAt, channelId, channelName, channelTag, channelColor }. Never throws.
const channelKeyOf = (circleId, channelId) => `latest-ch-${circleId}-${channelId}`;
async function saveChannelLatest(circleId, value, context) {
  try {
    await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: channelKeyOf(circleId, value.channelId), ...value }, 'Replace');
  } catch (err) {
    context?.warn?.(`Newest message of channel ${value.channelId} in ${circleId} not kept: ${err.message}`);
  }
}
async function readChannelLatest(circleId, channelId) {
  const row = await getOrNull(await table('State'), 'state', channelKeyOf(circleId, channelId));
  return row ? { rowKey: row.messageKey, text: row.text, sentAt: row.sentAt, channelId: row.channelId, channelName: row.channelName, channelTag: row.channelTag, channelColor: row.channelColor } : null;
}

// Every channel pointer of a circle (also the one per circle from Patch 76), e.g. when the circle goes
async function deleteChannelLatest(circleId) {
  const state = await table('State');
  const prefix = `latest-ch-${circleId}`;
  const rows = [];
  const filter = odata`PartitionKey eq 'state' and RowKey ge ${prefix} and RowKey le ${prefix + '-~'}`;
  for await (const r of state.listEntities({ queryOptions: { filter } })) {
    const rest = r.rowKey.slice(prefix.length);
    if (rest === '' || /^-ch-[0-9a-f]+$/.test(rest)) rows.push(r);   // not a circle whose ID only starts the same
  }
  for (const r of rows) await state.deleteEntity('state', r.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
}

module.exports = { saveLatest, changeLatest, readLatest, keyOf, saveChannelLatest, readChannelLatest, deleteChannelLatest, channelKeyOf };
