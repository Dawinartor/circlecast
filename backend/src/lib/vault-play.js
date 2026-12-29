// Playing the vault (Patch 133): what happens around lib/vault.js when somebody plugs a cable or the
// 24 hours are over. The pagers get every change, app and send page a notification at the end.
const { getCircle, listCircles, circleOf } = require('./circles');
const { audienceCircles, writesOf } = require('./memberships');
const { getMessage, updateMessage } = require('./messages');
const { sendVaultUpdate } = require('./delivery');
const { vaultsOf, itemFor, isMissing, hasCable, plug, expiredVaults, expire } = require('./vault');

// The circles whose vaults a device sees: its own and those it reads along in, where the add-on is on
async function vaultCircles(sender) {
  const circles = [];
  for (const id of await audienceCircles(sender)) {
    const c = await getCircle(id);
    if (c?.vaultAllowed) circles.push(c);
  }
  // An operator pager may have sent one into a circle it doesn't read along in: it plays there too (Patch 144)
  if (sender.operator === true) {
    for (const c of await listCircles()) {
      if (!c.vaultAllowed || c.private || c.status !== 'active' || circles.some((x) => x.id === c.id)) continue;
      if ((await vaultsOf(c.id)).some((row) => hasCable(row, sender.rowKey))) circles.push({ ...c, onlyOwn: true });
    }
  }
  return circles;
}
// The vaults of one of these circles this device sees
const seenIn = async (c, deviceId) => (await vaultsOf(c.id)).filter((row) => !c.onlyOwn || hasCable(row, deviceId));

// Why a device has no cable in this circle, see itemFor
async function whyNot(sender, circleId) {
  if (circleOf(sender) === circleId || (await writesOf(sender)).includes(circleId)) return 'late';
  return sender.operator === true ? 'operator' : 'reads';
}

// Everything a device sees in its vault, newest first, and how many wait for its cable
async function listFor(sender) {
  const items = [];
  let missing = 0;
  const circles = await vaultCircles(sender);
  for (const c of circles) {
    const why = await whyNot(sender, c.id);
    for (const row of await seenIn(c, sender.rowKey)) {
      if (isMissing(row, sender.rowKey)) missing++;
      items.push({ ...itemFor(row, sender.rowKey, why), circle: { id: c.id, name: c.name, tag: c.tag, color: c.color } });
    }
  }
  return { on: circles.length > 0, missing, items: items.sort((a, b) => String(b.at).localeCompare(String(a.at))) };
}

// How many secret messages still wait for this device's cable (for the number at the menu), null: no vault
async function missingFor(sender) {
  const circles = await vaultCircles(sender);
  if (!circles.length) return null;
  let missing = 0;
  for (const c of circles) for (const row of await seenIn(c, sender.rowKey)) if (isMissing(row, sender.rowKey)) missing++;
  return missing;
}

// After a change: the text into the message once it is cracked, then everybody hears of it.
// Never throws: the cable is in, whatever the pagers do.
async function tell(row, over, context) {
  try {
    const msg = await getMessage(row.partitionKey, row.rowKey);
    if (!msg) return;
    if (row.state === 'cracked') {
      await updateMessage(msg, { text: row.text, vaultState: 'cracked' });
      msg.text = row.text;
    } else if (row.state === 'lost') {
      await updateMessage(msg, { vaultState: 'lost' });
    }
    const pagers = await sendVaultUpdate(msg, over, context);
    context.log(`Vault ${row.rowKey} ${row.state}, sent to ${pagers} pager(s)`);
  } catch (err) {
    context.error(`Vault ${row.rowKey} not told: ${err.message}`);
  }
}

// { item, outcome } or { error, status, item? }. sender: the device's row
async function play(sender, { circleId, id, socket }, context) {
  const circles = await vaultCircles(sender);
  if (!circles.some((c) => c.id === circleId)) return { status: 404, error: 'Diese Nachricht gibt es nicht mehr.' };
  const result = await plug(circleId, id, sender.rowKey, socket);
  const item = result.row ? itemFor(result.row, sender.rowKey) : undefined;
  if (result.error) return { status: result.status, error: result.error, item };
  const { row, outcome } = result;
  if (outcome !== 'wrong') await tell(row, row.state === 'open' ? null : row.state, context);   // a fuse is nobody else's business
  return { item, outcome };
}

// Dispatch: vaults nobody cracked in time. Quiet: no notification. Returns how many
async function loseExpired(context, now = Date.now()) {
  let lost = 0;
  for (const open of await expiredVaults(now)) {
    const row = await expire(open, now);
    if (!row) continue;
    lost++;
    await tell(row, 'late', context);
  }
  return lost;
}

module.exports = { listFor, missingFor, play, loseExpired };
