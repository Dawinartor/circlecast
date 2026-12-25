// Removing a pager from the circle. Used by the admin page ("Entfernen", the reset in
// Wartung) and by the daily cleanup for pagers that have been offline for too long.
const { table, registry, iotClient } = require('./clients');
const { listMessages, updateMessage, WAITING } = require('./messages');
const { removeDeviceMemberships } = require('./memberships');

// Creates the device in IoT Hub. If it already exists (e.g. on a retry), just reads it.
// Pagers at pairing (claim.js), Home Assistant when it links up (POST /api/device/iot, Patch 80).
async function createOrGetDevice(deviceId) {
  try {
    const { responseBody } = await registry.create({ deviceId, status: 'enabled' });
    return responseBody;
  } catch (err) {
    if (err.name !== 'DeviceAlreadyExistsError') throw err;
    const { responseBody } = await registry.get(deviceId);
    return responseBody;
  }
}

// Home Assistant with its own IoT Hub identity (Patch 80): gets a nudge in its twin instead of
// asking every minute; its online state comes from IoT Hub like a pager's
const isLinkedHa = (d) => d?.type === 'ha' && d.iot === true;
// Devices whose online state IoT Hub knows
const hasHubState = (d) => (d?.type || 'pager') === 'pager' || isLinkedHa(d);

// Remote reset: asks online pagers to forget the circle (direct method "unpair", firmware
// main.cpp). A pager answers, drops its IoT Hub credentials and stored message, keeps its
// Wi-Fi and restarts into the setup portal with the QR code, ready for a new PIN.
// Call it before removeDevice: once the device is gone in IoT Hub, nothing reaches it.
// Pagers that are offline or run firmware before v0.4.5 don't answer; they show an IoT Hub
// error after the removal and need BOOT 8 s -> "Pager zurücksetzen" by hand.
// Returns the IDs that confirmed. Never throws.
async function unpairDevices(deviceIds, context) {
  const confirmed = new Set();
  if (!deviceIds.length) return confirmed;
  const client = iotClient();
  await Promise.all(deviceIds.map((deviceId) => new Promise((resolve) => {
    const method = { methodName: 'unpair', payload: {}, responseTimeoutInSeconds: 10, connectTimeoutInSeconds: 5 };
    try {
      client.invokeDeviceMethod(deviceId, method, (err, result) => {
        if (!err && result?.status === 200) confirmed.add(deviceId);
        else context?.warn?.(`Remote reset of ${deviceId} not confirmed: ${err ? err.message : 'status ' + result?.status}`);
        resolve();
      });
    } catch (err) {
      context?.warn?.(`Remote reset of ${deviceId} failed: ${err.message}`);
      resolve();
    }
  })));
  return confirmed;
}

// Cancels what a device has waiting: in the given circles, null = in every circle. ETag: a message
// the timer is delivering right now goes out. Returns how many.
async function cancelWaiting(deviceId, circleIds) {
  let cancelled = 0;
  for (const m of await listMessages({ circleIds, status: WAITING, from: deviceId })) {
    try {
      await updateMessage(m, { status: 'cancelled', cancelledAt: new Date().toISOString() }, { etag: m.etag });
      cancelled++;
    } catch (err) {
      if (err.statusCode !== 412) throw err;
    }
  }
  return cancelled;
}

// Works for every device type: app devices only have the table row (their token is gone with
// it); the IoT Hub delete then finds nothing, which is fine. Home Assistant linked to IoT Hub
// (Patch 80) loses its identity too: its MQTT connection is refused, it asks the server and
// learns from the 401 that it was removed (sign-in again in Home Assistant).
// - deletes the device in IoT Hub, so its key (and anything derived from it) stops working:
//   MQTT is refused and the send link fails, because verifySender looks the device up there
// - deletes the row in Devices, so dispatch and the delivery count skip it
// - cancels its queued and parked messages in every circle; sent messages stay in the history under the old name
// The pager itself keeps its Wi-Fi and key until it is reset in the setup portal.
// Throws if IoT Hub refuses the delete. Returns the number of cancelled messages.
async function removeDevice(deviceId) {
  try {
    await registry.delete(deviceId);
  } catch (err) {
    if (err.name !== 'DeviceNotFoundError') throw err;
  }
  const devices = await table('Devices');
  try {
    await devices.deleteEntity('device', deviceId);
  } catch (err) {
    if (err.statusCode !== 404) throw err;
  }

  await removeDeviceMemberships(deviceId);   // no more reading along or writing in other circles
  return cancelWaiting(deviceId, null);      // everywhere: it may have copies waiting in several circles
}

// Online state of devices without IoT Hub, from when they last called (lib/auth.js touch):
// the app counts as there while it was opened in the last 7 days, Home Assistant (polls every
// minute, lastSeen written every 10) while it called in the last 15 minutes.
const SEEN_ONLINE_MS = { app: 7 * 24 * 60 * 60_000, ha: 15 * 60_000 };
function onlineFromSeen(entry, now = Date.now()) {
  const limit = SEEN_ONLINE_MS[entry.type];
  const seen = Date.parse(entry.lastSeen);
  if (!limit || !Number.isFinite(seen)) return null;
  return now - seen < limit;
}

module.exports = { removeDevice, cancelWaiting, unpairDevices, onlineFromSeen, createOrGetDevice, isLinkedHa, hasHubState };
