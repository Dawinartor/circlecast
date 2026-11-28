// Timer jede Minute: liefert die älteste wartende Nachricht an alle Pager aus,
// wenn seit der letzten Nachricht mindestens GAP_MINUTES vergangen sind und keine Nachtruhe ist.
// Jede Minute sind ca. 43.000 Ausführungen im Monat, weit unter dem Freikontingent.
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

    // Empfänger: alle gekoppelten Pager, auch der des Absenders (als Bestätigung)
    const devices = await table('Devices');
    const recipients = [];
    for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
      recipients.push(d.rowKey);
    }

    const payload = JSON.stringify({ von: next.fromName, text: next.text });
    const client = Client.fromTokenCredential(process.env.IOTHUB_HOST, new DefaultAzureCredential());
    await client.open();
    let delivered = 0;
    try {
      for (const deviceId of recipients) {
        try {
          await client.send(deviceId, payload);
          delivered++;
        } catch (err) {
          context.warn(`An ${deviceId} nicht zugestellt: ${err.message}`);
        }
      }
    } finally {
      await client.close();
    }

    const sentAt = new Date().toISOString();
    const messages = await table('Messages');
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey: next.rowKey, status: 'sent', sentAt, delivered },
      'Merge'
    );
    const state = await table('State');
    await state.upsertEntity({ partitionKey: 'state', rowKey: 'lastSent', at: sentAt });

    context.log(`Nachricht von ${next.fromName} an ${delivered}/${recipients.length} Pager verschickt`);
  },
});
