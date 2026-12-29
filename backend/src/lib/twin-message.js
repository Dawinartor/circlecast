// The desired property "lastMessage" of a pager's device twin, always written whole.
// A twin patch merges objects key by key: a message without "circle" or "channel" would keep
// those of the one before (e.g. a channel's tag on the next friend message after a reconnect).
// So every key the firmware reads is written, the missing ones as null (null removes them).
//   id, text, own        the message (text missing: not a message)
//   circle { tag, color }   another circle's (listener) or, for older firmware, a channel's mark
//   channel { tag, color, type }  a channel message (firmware v0.8.0 on, Patch 79)
//   image                 a picture's reference (firmware v0.9.0 on, Patch 93); "text" is then for older firmware
//   vault { state, seats }  a secret message (firmware v0.10.0 on, Patch 133, lib/vault.js vaultView): "text"
//                         is what everybody may read right now, the rest of it noise
//   clear                 true: nothing to show, the pager drops its message and shows the logo
//                         (Patch 79; older firmware ignores it, it has no text)
const KEYS = ['id', 'text', 'own', 'circle', 'channel', 'image', 'vault', 'clear'];

function twinMessage(m) {
  return Object.fromEntries(KEYS.map((k) => [k, m?.[k] ?? null]));
}

module.exports = { twinMessage, KEYS };
