// Priority on the pager (Patch 75): which message may replace the one on the display.
//
// Ranks (concept: claude/ideen-kanaele.md)
//   4  announcement of the operator
//   3  announcement of a moderator
//   2  a message of the circle (queue, guests) and a channel the device marked as important
//   1  a channel the device subscribed to without marking it important (Patch 78,
//      lib/channel-subs.js; until then Devices.priority chose between circle and channels)
// A message keeps the display for a protection time: rank 4 5 min, 3 5 min, 2 30 min, 1 none
// (an announcement is only on the display for 3 minutes, delivery.js INSTANT_SECONDS: until Patch 101
// it held friends' messages back for 60 or 30 min while the pager showed the logo again;
// app settings PROTECT_OPERATOR_MIN, PROTECT_MOD_MIN, PROTECT_PRIORITY_MIN). Within it, only a
// message of the same or a higher rank gets through; a lower one is held back (one place per
// device, Devices.heldMessage: the higher rank wins, on a tie the newer) and dispatch delivers it
// once the time is over. Channel messages are dropped for that device instead of held.
//
// Only pagers: app and Home Assistant show a list and get everything at once.
// Devices fields: shownRank, shownUntil, heldMessage (JSON { circleId, rowKey, rank }).
const { table, getOrNull } = require('./clients');
const { isImportant } = require('./channel-subs');

function minutes(name, fallback) {
  const v = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

// Protection time of a rank in minutes
function protectMinutes(rank) {
  if (rank >= 4) return minutes('PROTECT_OPERATOR_MIN', 5);
  if (rank === 3) return minutes('PROTECT_MOD_MIN', 5);
  if (rank === 2) return minutes('PROTECT_PRIORITY_MIN', 30);
  return 0;
}

const isAnnouncement = (msg) => msg.kind === 'instant';
const kindOf = (msg) => (msg.source === 'channel' ? 'channel' : 'circle');

// Rank of a message for this device. Announcements without "by" (before Patch 72a) count as the moderator's.
function rankOf(msg, device) {
  if (isAnnouncement(msg)) return msg.by === 'operator' ? 4 : 3;
  if (kindOf(msg) === 'channel') return isImportant(device, msg.channelId) ? 2 : 1;
  return 2;
}

// "deliver", "hold" or "drop" for a pager. now: ms.
function decide(device, msg, now = Date.now()) {
  const rank = rankOf(msg, device);
  const shownRank = Number(device?.shownRank) || 0;
  const until = Date.parse(device?.shownUntil) || 0;
  if (rank >= shownRank || now >= until) return 'deliver';
  return kindOf(msg) === 'channel' && !isAnnouncement(msg) ? 'drop' : 'hold';
}

// When the last of these pager rows is free again (ISO, "" without any), for the history
const heldUntil = (rows) => rows.map((d) => d.shownUntil || '').sort().at(-1) ?? '';

// Fields after a message of this rank was delivered (none for rank 1: it protects nothing)
function shownFields(rank, now = Date.now()) {
  const min = protectMinutes(rank);
  return min > 0 ? { shownRank: rank, shownUntil: new Date(now + min * 60_000).toISOString() } : null;
}

function parseHeld(device) {
  try {
    const h = device?.heldMessage ? JSON.parse(device.heldMessage) : null;
    return h && h.rowKey && h.circleId ? h : null;
  } catch {
    return null;
  }
}

// true if candidate should take the held place from current: higher rank, or same rank and newer
const better = (candidate, current) => !current || candidate.rank > current.rank ||
  (candidate.rank === current.rank && String(candidate.rowKey) > String(current.rowKey));

// After a delivery: the pager's protection (only if the rank has one). Never throws.
async function markShown(deviceId, rank, context, now = Date.now()) {
  const fields = shownFields(rank, now);
  if (!fields) return;
  try {
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: deviceId, ...fields }, 'Merge');
  } catch (err) {
    context?.warn?.(`Protection of ${deviceId} not kept: ${err.message}`);
  }
}

// Puts the message into the pager's held place if it beats what is there. ETag, one retry.
// Returns true if it holds this message now. Never throws.
async function hold(deviceId, msg, rank, context) {
  const candidate = { circleId: msg.partitionKey ?? msg.circleId, rowKey: msg.rowKey, rank };
  const devices = await table('Devices');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const row = await getOrNull(devices, 'device', deviceId);
      if (!row) return false;
      if (!better(candidate, parseHeld(row))) return false;
      await devices.updateEntity({ partitionKey: 'device', rowKey: deviceId, heldMessage: JSON.stringify(candidate) }, 'Merge', { etag: row.etag });
      return true;
    } catch (err) {
      if (err.statusCode !== 412) {
        context?.warn?.(`Message not held for ${deviceId}: ${err.message}`);
        return false;
      }
    }
  }
  context?.warn?.(`Message not held for ${deviceId}: changed meanwhile`);
  return false;
}

// Takes the held message off a pager whose protection is over (ETag on the row as read, so two
// dispatch runs can't both take it). The caller delivers it and then sets its protection
// (markShown). Returns the held entry or null (nothing due, or taken meanwhile).
async function takeHeld(row, now = Date.now()) {
  const held = parseHeld(row);
  if (!held || now < (Date.parse(row.shownUntil) || 0)) return null;
  try {
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: row.rowKey, heldMessage: '' }, 'Merge', { etag: row.etag });
  } catch (err) {
    if (err.statusCode === 412 || err.statusCode === 404) return null;
    throw err;
  }
  return held;
}

// The message an app or Home Assistant shows as "the latest" (Patch 76), like a pager would:
// the newest, unless an older one of a higher rank arrived less than its protection time before.
// cands: [{ sentAt, msg }] (msg: { source, kind, channelId }). Returns one of them or null.
function pickForDisplay(cands, device) {
  const list = cands.filter(Boolean).sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
  let pick = list[0] ?? null;
  for (const c of list.slice(1)) {
    const rank = rankOf(c.msg, device);
    if (rank > rankOf(pick.msg, device) && Date.parse(pick.sentAt) < Date.parse(c.sentAt) + protectMinutes(rank) * 60_000) pick = c;
  }
  return pick;
}

module.exports = { heldUntil, pickForDisplay, protectMinutes, rankOf, decide, shownFields, parseHeld, better, markShown, hold, takeHeld };
