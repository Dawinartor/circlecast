// Sends one cloud-to-device message to every paired pager
const { Client } = require('azure-iothub');
const { Message } = require('azure-iothub/dist/common-core/message');
const { DefaultAzureCredential } = require('@azure/identity');
const { table } = require('./clients');

// payloadFor(deviceId) returns the JSON payload for that pager.
// expiresInMs: IoT Hub drops the message for pagers that stay offline longer than this.
async function deliverToAll(payloadFor, context, { expiresInMs } = {}) {
  const devices = await table('Devices');
  const recipients = [];
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    recipients.push(d.rowKey);
  }

  const client = Client.fromTokenCredential(process.env.IOTHUB_HOST, new DefaultAzureCredential());
  await client.open();
  let delivered = 0;
  try {
    for (const deviceId of recipients) {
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
  return { delivered, recipients: recipients.length };
}

module.exports = { deliverToAll };
