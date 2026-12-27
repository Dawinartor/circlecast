// Where a device may send to (Patch 88). Pagers and apps: their home circle and the ones the
// operator lets them write into (Memberships role "member", Patch 91, no key needed). Operator
// pagers with their key: every active circle.
//
// An operator pager is a pager marked as such when it was paired (Devices.operator, set by a PIN
// the operator page made with "Betreiber-Pager", or later in "Gerät bearbeiten"). Sending into
// other circles also needs its operator key (Devices.operatorKeyHash, only the SHA-256 hash is
// stored): made on the operator page, shown once, revocable. The send page sends it in the header
// "x-operator-key", never in the URL. Without flag or without a valid key it has the
// same targets as any other device. With only the home circle the send page has no "@".
//
// One message into several circles is one copy per circle (Messages, each in its circle's
// partition) with a shared sendId. Each copy is a normal member message: queue, rules, daily
// limit and the moderator's actions of that circle apply. State "send-<sendId>" keeps which
// devices already got one of the copies (served), so a device that is in or reads along in several
// of the circles gets the message once, from the first copy that goes out.
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { hashToken } = require('./auth');
const { circleOf, listCircles } = require('./circles');
const { writesOf, allMemberships } = require('./memberships');

const KEY_HEADER = 'x-operator-key';
const PREFIX = 'send-';

// The key from the request's header ('' if none)
const keyFrom = (request) => String(request?.headers?.get?.(KEY_HEADER) ?? '');

const isOperatorPager = (device) => (device?.type || 'pager') === 'pager' && device?.operator === true;

// true if the key is the device's current operator key
function operatorKeyValid(device, key) {
  if (!isOperatorPager(device) || typeof device.operatorKeyHash !== 'string' || !device.operatorKeyHash || !key) return false;
  const expected = Buffer.from(device.operatorKeyHash, 'hex');
  const given = Buffer.from(hashToken(key), 'hex');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

// The circle IDs the device may send to: its home first, then every other active circle for an
// operator pager with a valid key (but no private one, Patch 120), else the active circles it may write into. Guests and Home
// Assistant: their home only. fresh: skip the cache (sending: a right just taken away counts at once).
async function sendTargets(device, { operatorKey, fresh = false } = {}) {
  const home = circleOf(device);
  const all = operatorKeyValid(device, operatorKey);
  const writes = all ? [] : await writesOf(device, await allMemberships({ fresh }));
  if (!all && !writes.length) return [home];
  const others = (await listCircles()).filter((c) => c.status === 'active' && c.id !== home && (all ? !c.private : writes.includes(c.id))).map((c) => c.id);
  return [home, ...others];
}

const newSendId = () => crypto.randomBytes(6).toString('hex');

// Keeps the copies of one send: { circles, served: [] }
async function createSendState(sendId, circleIds, now = new Date()) {
  await (await table('State')).createEntity({
    partitionKey: 'state', rowKey: PREFIX + sendId, circles: JSON.stringify(circleIds), served: '[]', createdAt: now.toISOString(),
  });
}

// The devices that already got a copy of this send (empty if unknown)
async function servedOf(sendId) {
  const row = await getOrNull(await table('State'), 'state', PREFIX + sendId);
  try { return new Set(row?.served ? JSON.parse(row.served) : []); } catch { return new Set(); }
}

// Adds the devices a copy went to (ETag, retried: two circles can go out at the same moment).
// Never throws: at worst a device gets the message twice.
async function markServed(sendId, deviceIds, context) {
  if (!deviceIds.length) return;
  const state = await table('State');
  for (let i = 0; i < 5; i++) {
    try {
      const row = await getOrNull(state, 'state', PREFIX + sendId);
      if (!row) return;
      let served = [];
      try { served = JSON.parse(row.served || '[]'); } catch {}
      const next = [...new Set([...served, ...deviceIds])];
      await state.updateEntity({ partitionKey: 'state', rowKey: PREFIX + sendId, served: JSON.stringify(next) }, 'Merge', { etag: row.etag });
      return;
    } catch (err) {
      if (err.statusCode !== 412) {
        context?.warn?.(`Copies of ${sendId}: served not kept: ${err.message}`);
        return;
      }
    }
  }
  context?.warn?.(`Copies of ${sendId}: served not kept after 5 tries`);
}

// Daily cleanup: send states older than the cutoff (ms). Returns how many.
async function deleteOldSendStates(cutoff) {
  const state = await table('State');
  const old = [];
  for await (const r of state.listEntities({ queryOptions: { filter: `PartitionKey eq 'state' and RowKey ge '${PREFIX}' and RowKey lt 'send.'` } })) {
    if (!(Date.parse(r.createdAt) >= cutoff)) old.push(r.rowKey);
  }
  for (const rk of old) await state.deleteEntity('state', rk).catch((err) => { if (err.statusCode !== 404) throw err; });
  return old.length;
}

module.exports = {
  KEY_HEADER, keyFrom, isOperatorPager, operatorKeyValid, sendTargets, newSendId, createSendState, servedOf, markServed, deleteOldSendStates,
};
