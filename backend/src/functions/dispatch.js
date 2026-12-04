// Timer every minute: brings parked messages back whose time has come, and delivers the next
// queued message to all pagers once the gap since the last one has passed and it's not quiet
// hours. Which message is next and how long the gap is comes from the queue settings
// (lib/queue.js). Once a minute is about 43,000 runs a month, well below the free grant.
const { app } = require('@azure/functions');
const { table } = require('../lib/clients');
const { beat } = require('../lib/heartbeat');
const { sendCircleMessage } = require('../lib/delivery');
const { isQuiet } = require('../lib/rules');
const { queueSettings, queuedMessages, releaseDueParked, lastSent, nextTurns, nextSlot, pickNext } = require('../lib/queue');

app.timer('dispatch', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => {
    const released = await releaseDueParked();
    if (released) context.log(`${released} parked message(s) back at the front of the queue`);
    await beat('dispatch', context);   // the timer runs; GET /api/health checks this
    if (isQuiet()) return;

    const settings = await queueSettings();
    const last = await lastSent();
    if (Date.now() < nextSlot(last, settings)) return;

    const next = pickNext(await queuedMessages(), settings, last.turns);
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
    const turns = JSON.stringify(nextTurns(last.turns, next.from));   // for taking turns ("fair")
    await state.upsertEntity({ partitionKey: 'state', rowKey: 'lastSent', at: sentAt, from: next.from, turns }, 'Replace');

    context.log(`Message from ${next.from} sent to ${delivered}/${recipients} pagers, twin updated on ${twins} (${settings.mode}, gap ${settings.gap} min)`);
  },
});
