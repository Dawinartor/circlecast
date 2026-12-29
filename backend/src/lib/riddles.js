// Riddles for the vault (Patch 133, lib/vault.js). A pack is one theme in one language, a JSON file in
// src/riddles: { id, name, lang, version, variations: [[{ q, a } x 8] ...] }. In a variation the entry
// at index i leads to the socket i + 1 (q: the riddle, a: how it is solved, shown after the game).
// Every secret message keeps the riddles it was sent with, so a changed pack never changes a running
// game. The packs exist in German only so far.
const MAX_SOCKETS = 8;
const PACKS = [
  require('../riddles/math.de.json'),
  require('../riddles/physics.de.json'),
  require('../riddles/politics.de.json'),
  require('../riddles/architecture.de.json'),
];

// What the send pages offer: [{ id, name, variations }]
const themes = () => PACKS.map((p) => ({ id: p.id, name: p.name, variations: p.variations.length }));

// The riddles of one variation (counted from 1) for the sockets 1 to n, or null
function riddlesOf(themeId, variation, n = MAX_SOCKETS) {
  const pack = PACKS.find((p) => p.id === themeId);
  const set = Number.isInteger(variation) ? pack?.variations[variation - 1] : undefined;
  return set ? set.slice(0, n) : null;
}

module.exports = { PACKS, MAX_SOCKETS, themes, riddlesOf };
