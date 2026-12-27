// Invitations to moderate (Patch 118): the operator makes one for a person and sends the link
// https://<host>/api/mod#einladung-<id>.<secret>. It works once, for 7 days.
//   table Invites   PartitionKey 'invite', RowKey = 8 hex; name (only the operator sees it), circleId
//                   ("": the person makes a circle of their own with it, Patch 119),
//                   tokenHash, createdAt, expiresAt, used
// Opening the link uses nothing up, so the preview in a messenger does no harm; only accepting does
// (functions/invite.js). Then the person gets an access link of their own (lib/mod-token.js).
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { newToken, hashToken } = require('./auth');

const DAYS = 7;
const TOKEN = /^einladung-([0-9a-f]{8})\.([A-Za-z0-9_-]{43})$/;

async function allRows() {
  const rows = [];
  for await (const r of (await table('Invites')).listEntities({ queryOptions: { filter: "PartitionKey eq 'invite'" } })) rows.push(r);
  return rows;
}
const works = (r, now = Date.now()) => r.used !== true && Date.parse(r.expiresAt) > now;

// Returns { id, token, expiresAt }; the token is shown once, only its hash is stored
async function createInvite({ name, circleId = '' }) {
  const id = crypto.randomBytes(4).toString('hex');
  const secret = newToken();
  const now = Date.now();
  const expiresAt = new Date(now + DAYS * 24 * 60 * 60_000).toISOString();
  await (await table('Invites')).createEntity({ partitionKey: 'invite', rowKey: id, name, circleId, tokenHash: hashToken(secret), createdAt: new Date(now).toISOString(), expiresAt, used: false });
  return { id, token: `einladung-${id}.${secret}`, expiresAt };
}

// The ones nobody has used yet, oldest first: [{ id, name, circleId, expiresAt }]
async function openInvites() {
  return (await allRows()).filter((r) => works(r)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((r) => ({ id: r.rowKey, name: r.name, circleId: r.circleId, expiresAt: r.expiresAt }));
}

async function dropInvite(id) {
  await (await table('Invites')).deleteEntity('invite', id).catch((err) => { if (err.statusCode !== 404) throw err; });
}
const dropCircleInvites = async (circleId) => { for (const r of await allRows()) if (r.circleId === circleId) await dropInvite(r.rowKey); };

// The row of an invitation that still works, or null
async function readInvite(token) {
  const m = String(token ?? '').match(TOKEN);
  const row = m ? await getOrNull(await table('Invites'), 'invite', m[1]) : null;
  if (!row || !works(row)) return null;
  const same = crypto.timingSafeEqual(Buffer.from(row.tokenHash, 'hex'), Buffer.from(hashToken(m[2]), 'hex'));
  return same ? row : null;
}

// Uses it up, then does the work; if that fails or says no ({ error }), it works again.
// ETag: only one gets it. Returns what work() returns, or null (someone was faster).
async function useInvite(row, work) {
  const invites = await table('Invites');
  try {
    await invites.updateEntity({ partitionKey: 'invite', rowKey: row.rowKey, used: true }, 'Merge', { etag: row.etag });
  } catch (err) {
    if (err.statusCode === 412 || err.statusCode === 404) return null;
    throw err;
  }
  const giveBack = () => invites.updateEntity({ partitionKey: 'invite', rowKey: row.rowKey, used: false }, 'Merge').catch(() => {});
  let result;
  try { result = await work(); } catch (err) { await giveBack(); throw err; }
  if (result.error) await giveBack();
  else await dropInvite(row.rowKey).catch(() => {});   // used: true is enough, the daily cleanup deletes it
  return result;
}

// Daily cleanup: expired and used ones. Returns how many
async function deleteOldInvites() {
  const old = (await allRows()).filter((r) => !works(r));
  for (const r of old) await dropInvite(r.rowKey);
  return old.length;
}

module.exports = { DAYS, createInvite, openInvites, dropInvite, dropCircleInvites, readInvite, useInvite, deleteOldInvites };
