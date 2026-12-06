// The newest message of each circle, for app and Home Assistant (GET /api/device/latest):
// State row "latest-<circleId>" { rowKey, text, from, sentAt }, written whenever a circle
// message goes out (delivery.js: dispatch and "send now"). Home Assistant asks every minute,
// so this is one point read instead of a query over the circle's messages.
// Announcements are kept apart ("announce-<circleId>"). Deleted with "Circle zurücksetzen" and
// the circle; the daily cleanup removes it once the message is past the retention period.
const { table, getOrNull } = require('./clients');
const { listMessages } = require('./messages');

const keyOf = (circleId) => `latest-${circleId}`;

// Never throws: a missing pointer is rebuilt on the next read
async function saveLatest(circleId, { rowKey, text, from, sentAt = new Date().toISOString() }, context) {
  try {
    await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: keyOf(circleId), messageKey: rowKey, text, from, sentAt }, 'Replace');
  } catch (err) {
    context?.warn?.(`Newest message of ${circleId} not kept: ${err.message}`);
  }
}

// { rowKey, text, from, sentAt } or null. Without a pointer (first read after Patch 72a, or it
// was lost) it is built once from the circle's sent messages.
async function readLatest(circleId, context) {
  const row = await getOrNull(await table('State'), 'state', keyOf(circleId));
  if (row) return { rowKey: row.messageKey, text: row.text, from: row.from, sentAt: row.sentAt };
  let newest = null;
  for (const m of await listMessages({ circleIds: [circleId], status: 'sent' })) {
    if (m.kind === 'instant' || m.source === 'channel') continue;   // channels have their own pointer
    if (!newest || String(m.sentAt) > String(newest.sentAt)) newest = m;
  }
  if (!newest) return null;
  const value = { rowKey: newest.rowKey, text: newest.text, from: newest.from, sentAt: newest.sentAt };
  await saveLatest(circleId, value, context);
  return value;
}

// The newest channel message of a circle (Patch 76), apart from the circle's own: only the
// circle's own devices get channels, devices reading along must not. State "latest-ch-<circleId>"
// { messageKey, text, sentAt, channelId, channelName, channelTag, channelColor }. Never throws.
const channelKeyOf = (circleId) => `latest-ch-${circleId}`;
async function saveChannelLatest(circleId, value, context) {
  try {
    await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: channelKeyOf(circleId), ...value }, 'Replace');
  } catch (err) {
    context?.warn?.(`Newest channel message of ${circleId} not kept: ${err.message}`);
  }
}
async function readChannelLatest(circleId) {
  const row = await getOrNull(await table('State'), 'state', channelKeyOf(circleId));
  return row ? { rowKey: row.messageKey, text: row.text, sentAt: row.sentAt, channelId: row.channelId, channelName: row.channelName, channelTag: row.channelTag, channelColor: row.channelColor } : null;
}

module.exports = { saveLatest, readLatest, keyOf, saveChannelLatest, readChannelLatest, channelKeyOf };
