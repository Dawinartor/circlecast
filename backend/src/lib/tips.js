// Tips "Neu in CircleCast" (Patch 94): which are released, which a device has seen.
// The tips themselves are in web/shared/tips.js. A patch brings its tip as a draft; once the patch
// is accepted the operator releases it (operator page, System). Drafts show only on an operator
// pager's send page with its key and on the moderator page opened with "Moderieren", so the operator
// can try them for real before.
//   State "tips"      one column per tip: time of the release (ISO), "" = taken back
//   Devices.tipsSeen  JSON array of tip IDs; per device, not per browser: Safari and the app on an
//                     iPhone's home screen don't share their storage
//   Circles.modTipsSeen  the same for the moderator (Patch 112); a new moderator link clears it,
//                     because someone new may hold it (lib/mod-token.js)
const { table, getOrNull } = require('./clients');
const { TIPS, byId } = require('../web/shared/tips');

const ROW = 'tips';
const CACHE_MS = 60_000;
let cache = null;   // { value, at }

// { <tip id>: time of the release }, only released ones
async function getReleased({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await getOrNull(await table('State'), 'state', ROW);
  const value = Object.fromEntries(TIPS.filter((t) => row?.[t.id]).map((t) => [t.id, row[t.id]]));
  cache = { value, at: Date.now() };
  return value;
}

// Returns { released } or { error } (German)
async function setReleased(id, on) {
  if (!byId(id)) return { error: 'Diesen Tipp gibt es nicht.' };
  if (typeof on !== 'boolean') return { error: 'Bitte an oder aus angeben.' };
  await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: ROW, [id]: on ? new Date().toISOString() : '' }, 'Merge');
  cache = null;
  return { released: await getReleased({ fresh: true }) };
}

function seenOf(sender) {
  try {
    const list = JSON.parse(sender.tipsSeen || '[]');
    return Array.isArray(list) ? list.filter(byId) : [];
  } catch { return []; }
}

// { open: released and not seen, all: released } for this device, or null (guests, Home Assistant)
async function tipsFor(sender, { drafts = false } = {}) {
  const type = sender.type || 'pager';
  const mine = TIPS.filter((t) => t.for.includes(type));
  if (!mine.length) return null;
  const released = drafts ? null : await getReleased();
  const all = mine.filter((t) => drafts || released[t.id]).map((t) => t.id);
  const seen = seenOf(sender);
  return { open: all.filter((id) => !seen.includes(id)), all };
}

// Adds these tips to the ones the device has seen. false: not a list of tip IDs.
async function markSeen(deviceId, sender, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > TIPS.length || !ids.every((id) => typeof id === 'string' && byId(id))) return false;
  const seen = [...new Set([...seenOf(sender), ...ids])];
  await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: deviceId, tipsSeen: JSON.stringify(seen) }, 'Merge');
  return true;
}

// The tips of the moderator page (Patch 112). circle: from lib/circles.js, read fresh
const modTipsFor = (circle, options) => tipsFor({ type: 'mod', tipsSeen: circle.modTipsSeen }, options);
async function markModSeen(circle, ids) {
  const known = (id) => typeof id === 'string' && byId(id)?.for.includes('mod');
  if (!Array.isArray(ids) || !ids.length || ids.length > TIPS.length || !ids.every(known)) return false;
  const seen = [...new Set([...seenOf({ tipsSeen: circle.modTipsSeen }), ...ids])];
  await (await table('Circles')).updateEntity({ partitionKey: 'circle', rowKey: circle.id, modTipsSeen: JSON.stringify(seen) }, 'Merge');
  return true;
}

const clearCache = () => { cache = null; };

module.exports = { getReleased, setReleased, tipsFor, markSeen, modTipsFor, markModSeen, seenOf, clearCache };
