// Removing a pager from the circle. Used by the admin page ("Entfernen") and by the
// daily cleanup for pagers that have been offline for too long.
const { table, registry } = require('./clients');

// - deletes the device in IoT Hub, so its key (and anything derived from it) stops working:
//   MQTT is refused and the send link fails, because verifySender looks the device up there
// - deletes the row in Devices, so dispatch and the delivery count skip it
// - cancels its queued and parked messages; sent messages stay in the history under the old name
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

  // Cancel what it still has waiting. ETag: skip a message the timer is delivering right now.
  const messages = await table('Messages');
  const filter = `PartitionKey eq 'msg' and (status eq 'queued' or status eq 'parked') and from eq '${deviceId}'`;
  let cancelled = 0;
  for await (const m of messages.listEntities({ queryOptions: { filter } })) {
    try {
      await messages.updateEntity(
        { partitionKey: 'msg', rowKey: m.rowKey, status: 'cancelled', cancelledAt: new Date().toISOString() },
        'Merge',
        { etag: m.etag }
      );
      cancelled++;
    } catch (err) {
      if (err.statusCode !== 412) throw err;
    }
  }
  return cancelled;
}

module.exports = { removeDevice };
