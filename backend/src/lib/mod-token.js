// Who moderates a circle (Patch 118): any number of people, each with an access link of their own:
// https://<host>/api/mod#<circleId>.<secret>
//
// The secret is 32 random bytes (base64url). Only its SHA-256 hash is stored. Behind "#" it never
// reaches a server log. The moderator page sends it as the header "x-circle-token:
// <circleId>.<secret>". A new link for someone replaces their hash, so their old one stops working
// at once; the others keep theirs.
//   table Moderators   PartitionKey = circle, RowKey = 8 hex; name (only the operator sees it),
//                      tokenHash, createdAt, lastSeen, tipsSeen (lib/tips.js)
//   the link from before Patch 118 (and POST /api/manage/mod-link without modId) is still in the
//   circle's row: Circles modTokenHash, modTokenAt, modSeenAt, modTipsSeen. It is the moderator "first".
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { newToken, hashToken } = require('./auth');

const TOKEN = /^([a-z0-9-]{1,40})\.([A-Za-z0-9_-]{30,100})$/;
const FIRST = 'first';
const FIRST_NAME = 'Moderator';
const NAME_MAX = 30;
const SEEN_EVERY_MS = 10 * 60_000;   // lastSeen is written at most this often (the page asks every minute)

const rowsOf = async (filter) => {
  const rows = [];
  for await (const r of (await table('Moderators')).listEntities(filter ? { queryOptions: { filter } } : undefined)) rows.push(r);
  return rows;
};
const inCircle = (circleId) => rowsOf(`PartitionKey eq '${circleId}'`);

// The name the operator gives: one line, 1 to 30 characters. Returns { name } or { error } (German)
function checkName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return { error: `Der Name braucht 1 bis ${NAME_MAX} Zeichen.` };
  return { name };
}

// Every moderator by circle, for the operator: Map circleId -> [{ id, name, createdAt, lastSeen }]
async function allModerators(circleRows) {
  const map = new Map();
  const add = (id, m) => { if (!map.has(id)) map.set(id, []); map.get(id).push(m); };
  for (const c of circleRows) if (c.modTokenHash) add(c.rowKey, { id: FIRST, name: FIRST_NAME, createdAt: c.modTokenAt ?? null, lastSeen: c.modSeenAt || null });
  const rows = (await rowsOf()).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  for (const r of rows) add(r.partitionKey, { id: r.rowKey, name: r.name, createdAt: r.createdAt ?? null, lastSeen: r.lastSeen || null });
  return map;
}

// One more moderator. Returns { id, secret }
async function addModerator(circleId, name) {
  const secret = newToken();
  const id = crypto.randomBytes(4).toString('hex');
  await (await table('Moderators')).createEntity({ partitionKey: circleId, rowKey: id, name, tokenHash: hashToken(secret), createdAt: new Date().toISOString() });
  return { id, secret };
}

// A new link for this moderator (the old one stops working). Returns the secret, or null if there
// is no such moderator; "first" is made if need be. The tips come again: maybe someone else has it now.
async function renewModToken(circleId, modId = FIRST) {
  const secret = newToken();
  if (modId === FIRST) {
    await (await table('Circles')).upsertEntity(
      { partitionKey: 'circle', rowKey: circleId, modTokenHash: hashToken(secret), modTokenAt: new Date().toISOString(), modSeenAt: '', modTipsSeen: '' }, 'Merge');
    return secret;
  }
  try {
    await (await table('Moderators')).updateEntity({ partitionKey: circleId, rowKey: modId, tokenHash: hashToken(secret), lastSeen: '', tipsSeen: '' }, 'Merge');
    return secret;
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

async function removeModerator(circleId, modId) {
  if (modId === FIRST) {
    await (await table('Circles')).updateEntity({ partitionKey: 'circle', rowKey: circleId, modTokenHash: '', modTokenAt: '', modSeenAt: '', modTipsSeen: '' }, 'Merge');
    return;
  }
  await (await table('Moderators')).deleteEntity(circleId, modId).catch((err) => { if (err.statusCode !== 404) throw err; });
}
// The circle is deleted
async function removeCircleModerators(circleId) {
  for (const r of await inCircle(circleId)) await removeModerator(circleId, r.rowKey);
}

const sameHash = (stored, given) => typeof stored === 'string' && stored.length === 64
  && crypto.timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(given, 'hex'));

// { circleId, moderator: { id, tipsSeen, lastSeen } } if the header carries a current secret of the
// circle, otherwise null. Read fresh, not from a cache: a renewed or removed link must stop at once.
async function verifyModToken(header) {
  const m = String(header ?? '').trim().match(TOKEN);
  if (!m) return null;
  const circleId = m[1];
  const circle = await getOrNull(await table('Circles'), 'circle', circleId);
  const given = hashToken(m[2]);
  if (sameHash(circle?.modTokenHash, given)) return { circleId, moderator: { id: FIRST, tipsSeen: circle.modTipsSeen, lastSeen: circle.modSeenAt } };
  const row = (await inCircle(circleId)).find((r) => sameHash(r.tokenHash, given));
  return row ? { circleId, moderator: { id: row.rowKey, tipsSeen: row.tipsSeen, lastSeen: row.lastSeen } } : null;
}

// Writes values ({ lastSeen, tipsSeen }) to where this moderator is kept
async function saveModerator(circleId, modId, { lastSeen, tipsSeen }) {
  const given = (values) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
  if (modId === FIRST) await (await table('Circles')).updateEntity({ partitionKey: 'circle', rowKey: circleId, ...given({ modSeenAt: lastSeen, modTipsSeen: tipsSeen }) }, 'Merge');
  else await (await table('Moderators')).updateEntity({ partitionKey: circleId, rowKey: modId, ...given({ lastSeen, tipsSeen }) }, 'Merge');
}

// Notes that the moderator was here. Never throws.
async function touchModerator(circleId, moderator, context) {
  if (Date.now() - (Date.parse(moderator.lastSeen) || 0) < SEEN_EVERY_MS) return;
  await saveModerator(circleId, moderator.id, { lastSeen: new Date().toISOString() })
    .catch((err) => context?.warn?.(`lastSeen of a moderator of ${circleId} not written: ${err.message}`));
}

module.exports = {
  FIRST, checkName, allModerators, addModerator, renewModToken, removeModerator, removeCircleModerators, verifyModToken, saveModerator, touchModerator,
};
