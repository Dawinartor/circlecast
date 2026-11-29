// Timer every minute: delivers the oldest queued message to all pagers
// if at least GAP_MINUTES have passed since the last one and it's not quiet hours.
// Once a minute is about 43,000 runs a month, well below the free grant.
const { app } = require('@azure/functions');
const { Client } = require('azure-iothub');
const { DefaultAzureCredential } = require('@azure/identity');
const { table } = require('../lib/clients');
const { RULES, isQuiet, queuedMessages, lastSentAt } = require('../lib/rules');

app.timer('dispatch', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => {
    if (isQuiet()) return;

    const last = await lastSentAt();
    if (last && Date.now() - last.getTime() < RULES.gapMinutes * 60_000) return;

    const [next] = await queuedMessages();
    if (!next) return;

    // Recipients: all paired pagers, including the sender's (as confirmation)
    const devices = await table('Devices');
    const recipients = [];
    for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      recipients.push(d.rowKey);
    }

    // One payload per device: "own" marks the message on the sender's pager,
    // "id" lets the pager recognize a message it already shows
    const payloadFor = (deviceId) =>
      JSON.stringify({ id: next.rowKey, from: next.fromName, text: next.text, own: deviceId === next.from });
    const client = Client.fromTokenCredential(process.env.IOTHUB_HOST, new DefaultAzureCredential());
    await client.open();
    let delivered = 0;
    try {
      for (const deviceId of recipients) {
        try {
          await client.send(deviceId, payloadFor(deviceId));
          delivered++;
        } catch (err) {
          context.warn(`Not delivered to ${deviceId}: ${err.message}`);
        }
      }
    } finally {
      await client.close();
    }

    const sentAt = new Date().toISOString();
    const messages = await table('Messages');
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey: next.rowKey, status: 'sent', sentAt, delivered, recipients: recipients.length },
      'Merge'
    );
    const state = await table('State');
    await state.upsertEntity({ partitionKey: 'state', rowKey: 'lastSent', at: sentAt });

    context.log(`Message from ${next.fromName} sent to ${delivered}/${recipients.length} pagers`);
  },
});
