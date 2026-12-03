// Sends cloud-to-device messages to pagers
const { Client } = require('azure-iothub');
const { Message } = require('azure-iothub/dist/common-core/message');
const { DefaultAzureCredential } = require('@azure/identity');
const { table, registry } = require('./clients');

// payloadFor(deviceId) returns the JSON payload for that pager.
// expiresInMs: IoT Hub drops the message for pagers that stay offline longer than this.
async function deliverTo(deviceIds, payloadFor, context, { expiresInMs } = {}) {
  const client = Client.fromTokenCredential(process.env.IOTHUB_HOST, new DefaultAzureCredential());
  await client.open();
  let delivered = 0;
  try {
    for (const deviceId of deviceIds) {
      const message = new Message(payloadFor(deviceId));
      // Must be a number (ms since epoch): the AMQP encoder throws on a Date object,
      // and the error gets lost inside the SDK, so the send would never finish
      if (expiresInMs) message.expiryTimeUtc = Date.now() + expiresInMs;
      try {
        await client.send(deviceId, message);
        delivered++;
      } catch (err) {
        context.warn(`Not delivered to ${deviceId}: ${err.message}`);
      }
    }
  } finally {
    await client.close();
  }
  return { delivered, recipients: deviceIds.length };
}

// IDs of every paired pager
async function pairedDeviceIds() {
  const devices = await table('Devices');
  const ids = [];
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    ids.push(d.rowKey);
  }
  return ids;
}

// Every paired pager
async function deliverToAll(payloadFor, context, options) {
  return deliverTo(await pairedDeviceIds(), payloadFor, context, options);
}

// Keeps the newest circle message in each pager's device twin (desired property "lastMessage").
// Cloud-to-device messages expire in IoT Hub after a while; the twin does not. A pager reads
// its twin on every connect, so it also gets the message after being switched off for days.
// messageFor(deviceId) returns the message object for that pager.
async function storeLastMessage(deviceIds, messageFor, context) {
  let stored = 0;
  for (const deviceId of deviceIds) {
    try {
      await registry.updateTwin(deviceId, { properties: { desired: { lastMessage: messageFor(deviceId) } } }, '*');
      stored++;
    } catch (err) {
      context.warn(`Twin not updated for ${deviceId}: ${err.message}`);
    }
  }
  return stored;
}

// Sends a circle message from the queue to every pager: as cloud-to-device message and as
// last message in the device twins. Used by the timer and by the admin's "send now".
async function sendCircleMessage(msg, context) {
  // "own" marks the message on the sender's pager, "id" lets the pager recognize a message it already shows.
  // The id starts with the send time, not the time the message was written: the pager ignores a message
  // whose id is older than the one it shows (late redelivery), and since messages can be moved, released
  // after being put aside or sent right away, the order of writing is no longer the order of sending.
  // The pager also counts the retention period from it, so a message put aside for weeks doesn't expire on arrival.
  const id = `${Date.now()}-${msg.rowKey}`;
  // No sender name: the pager only marks its own messages (dot on top)
  const messageFor = (deviceId) => ({ id, text: msg.text, own: deviceId === msg.from });
  const deviceIds = await pairedDeviceIds();
  const { delivered, recipients } = await deliverTo(deviceIds, (id) => JSON.stringify(messageFor(id)), context);
  // Also in the device twin, for pagers that are offline longer than IoT Hub keeps the message
  const twins = await storeLastMessage(deviceIds, messageFor, context);
  return { delivered, recipients, twins };
}

module.exports = { deliverTo, deliverToAll, pairedDeviceIds, storeLastMessage, sendCircleMessage };
