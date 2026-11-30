// Timer every minute: delivers the oldest queued message to all pagers
// if at least GAP_MINUTES have passed since the last one and it's not quiet hours.
// Once a minute is about 43,000 runs a month, well below the free grant.
const { app } = require('@azure/functions');
const { table } = require('../lib/clients');
const { sendCircleMessage } = require('../lib/delivery');
const { RULES, isQuiet, queuedMessages, lastSentAt } = require('../lib/rules');

app.timer('dispatch', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => {
    if (isQuiet()) return;

    const last = await lastSentAt();
    if (last && Date.now() - last.getTime() < RULES.gapMinutes * 60_000) return;

    const [next] = await queuedMessages();
    if (!next) return;

    // All paired pagers, including the sender's (as confirmation)
    const { delivered, recipients, twins } = await sendCircleMessage(next, context);

    const sentAt = new Date().toISOString();
    const messages = await table('Messages');
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey: next.rowKey, status: 'sent', sentAt, delivered, recipients },
      'Merge'
    );
    const state = await table('State');
    await state.upsertEntity({ partitionKey: 'state', rowKey: 'lastSent', at: sentAt });

    context.log(`Message from ${next.fromName} sent to ${delivered}/${recipients} pagers, twin updated on ${twins}`);
  },
});
