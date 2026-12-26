// Moderator link of a circle: https://<host>/api/mod#<circleId>.<secret>
//
// The secret is 32 random bytes (base64url). Only its SHA-256 hash is stored in the circle's
// row (Circles: modTokenHash, modTokenAt). Behind "#" it never reaches a server log. A new link
// replaces the hash, so the old one stops working at once. The moderator page sends it as the
// header "x-circle-token: <circleId>.<secret>".
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { newToken, hashToken } = require('./auth');

const TOKEN = /^([a-z0-9-]{1,40})\.([A-Za-z0-9_-]{30,100})$/;

// Creates a new secret for the circle (the old link stops working). Returns the secret.
async function renewModToken(circleId) {
  const secret = newToken();
  await (await table('Circles')).upsertEntity(
    { partitionKey: 'circle', rowKey: circleId, modTokenHash: hashToken(secret), modTokenAt: new Date().toISOString(), modTipsSeen: '' },   // tips again: maybe someone else has the link now
    'Merge'
  );
  return secret;
}

// The circle's row (read fresh, not from the 60-s cache: a renewed link must stop at once)
// if the header carries its current secret, otherwise null.
async function verifyModToken(header) {
  const m = String(header ?? '').trim().match(TOKEN);
  if (!m) return null;
  const row = await getOrNull(await table('Circles'), 'circle', m[1]);
  if (!row || typeof row.modTokenHash !== 'string' || row.modTokenHash.length !== 64) return null;
  const expected = Buffer.from(row.modTokenHash, 'hex');
  const given = Buffer.from(hashToken(m[2]), 'hex');
  if (!crypto.timingSafeEqual(expected, given)) return null;
  return row;
}

module.exports = { renewModToken, verifyModToken };
