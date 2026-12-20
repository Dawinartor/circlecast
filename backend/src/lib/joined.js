// Since when a device is in its home circle (Patch 80): shown as "Im Circle seit" on the
// pager's send page, in the app and in Home Assistant, from the same source for every type.
//
// Devices.joinedAt is written when a device is paired (functions/claim.js) and when the
// operator moves it into another home circle (lib/operator.js). Rows from before have none:
// then the time it got the welcome text of its current circle (welcomeAt, only after a move,
// "" = moved without one), else the pairing time (createdAt), else when the row was written.
// No migration: the fallback is only wrong for a device that was moved without a welcome text.
function joinedAtOf(device) {
  if (!device) return null;
  return device.joinedAt || device.welcomeAt || device.createdAt || device.timestamp || null;
}

module.exports = { joinedAtOf };
