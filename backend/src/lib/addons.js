// Add-ons (Patch 86): functions the operator turns on for the whole platform (operator page,
// tab "Add-Ons") and then allows per circle. A function works in a circle only if both are on.
//   channels  message channels (Patch 76-78b), per circle Circles.channelsAllowed
//   guests    guest send links (Patch 73), per circle Circles.guestsAllowed
//   images    pictures (Patch 93), per circle Circles.imagesAllowed
//   tips      the tips "Neu in CircleCast" (Patch 94), per circle Circles.tipsAllowed
//   help      questions and answers, requests to the operator (Patch 96), per circle Circles.helpAllowed
//   join      devices of other circles join with a PIN of the moderator (Patch 115), per circle
//             Circles.joinAllowed; off: nobody new, who is in stays
//   vault     secret messages (Patch 133, lib/vault.js), per circle Circles.vaultAllowed and how
//             many a device may send a day, Circles.vaultPerDay; off: running games rest
//   rings     the growth rings, how many messages appeared (Patch 130, lib/rings.js), per circle
//             Circles.ringsAllowed; counting goes on without it (lib/rings-store.js)
// Stored in State "addons", one column per add-on. Without the row (or the column) channels
// and guests are on, as before this patch; the others are off until the operator turns them on. Turning one off only rests it: channels, subscriptions, feed state and
// guest links stay and work again as before once it is back on.
const { table, getOrNull } = require('./clients');

const ADDONS = ['channels', 'guests', 'images', 'tips', 'help', 'join', 'vault', 'rings'];
const OFF_AT_FIRST = ['images', 'tips', 'help', 'join', 'vault', 'rings'];
const ROW = 'addons';
const CACHE_MS = 60_000;
let cache = null;   // { value, at }

const fromRow = (row) => Object.fromEntries(ADDONS.map((k) => [k, OFF_AT_FIRST.includes(k) ? row?.[k] === true : row?.[k] !== false]));

// { <add-on>: bool }. fresh: skip the cache.
async function getAddons({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const value = fromRow(await getOrNull(await table('State'), 'state', ROW));
  cache = { value, at: Date.now() };
  return value;
}

// Turns one add-on on or off for every circle. Returns { addons } or { error } (German).
async function setAddon(key, on) {
  if (!ADDONS.includes(key)) return { error: 'Dieses Add-On gibt es nicht.' };
  if (typeof on !== 'boolean') return { error: 'Bitte an oder aus angeben.' };
  await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: ROW, [key]: on }, 'Merge');
  cache = null;
  return { addons: await getAddons({ fresh: true }) };
}

const clearCache = () => { cache = null; };

module.exports = { ADDONS, getAddons, setAddon, clearCache };
