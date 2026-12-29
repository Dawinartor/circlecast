// How big a circle gets (Patch 126): at most 12 devices that may write in it, a pager, an app and a
// Home Assistant alike. Typical are 6, the dots of the logo. Counted are the circle's own devices
// and those of other circles that may write here (writingIn in lib/memberships.js). Who only reads along and guest links don't count.
// Checked wherever someone new comes in; a circle that is already bigger keeps everybody.
const { allMemberships, writingIn } = require('./memberships');
const { deviceRows } = require('./delivery');

const MAX_DEVICES = 12;
const FULL = `Dieser Circle ist voll, mehr als ${MAX_DEVICES} Geräte gehen nicht.`;

// Whether one more device (deviceId, if it is known) would be too many. Who is already in it is not new.
async function isFull(circleId, { deviceId, devices, memberships } = {}) {
  const inside = writingIn(circleId, devices ?? await deviceRows(), memberships ?? await allMemberships({ fresh: true }));
  return inside.length >= MAX_DEVICES && !inside.some((d) => d.rowKey === deviceId);
}

module.exports = { MAX_DEVICES, FULL, isFull };
