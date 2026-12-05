// Timer every minute: brings parked messages back whose time has come, then for every active
// circle delivers the next queued message once the circle's gap since its last one has passed.
// Quiet hours are the same for all circles (and the runbook pauses this timer meanwhile).
// Which message is next and how long the gap is comes from the circle's queue settings
// (lib/queue.js, lib/circles.js). Once a minute is about 43,000 runs a month, well below the free grant.
const { app } = require('@azure/functions');
const { table } = require('../lib/clients');
const { beat } = require('../lib/heartbeat');
const { sendCircleMessage } = require('../lib/delivery');
const { isQuiet } = require('../lib/rules');
const { listCircles } = require('../lib/circles');
const { queuedByCircle, releaseDueParked, lastSent, saveLastSent, nextTurns, nextSlot, pickNext } = require('../lib/queue');

// Delivers the next message of one circle if it is due. Returns true if one went out.
async function dispatchCircle(circle, queue, context) {
  const settings = { mode: circle.queueMode, gap: circle.gap };
  const last = await lastSent(circle.id);
  if (Date.now() < nextSlot(last, settings)) return false;

  const next = pickNext(queue, settings, last.turns);
  if (!next) return false;

  // All devices of the circle, including the sender's (as confirmation), plus the listeners
  const { delivered, recipients, twins, twinOnly, listeners } = await sendCircleMessage(next, context);

  const sentAt = new Date().toISOString();
  const messages = await table('Messages');
  await messages.updateEntity(
    { partitionKey: 'msg', rowKey: next.rowKey, status: 'sent', sentAt, delivered, recipients },
    'Merge'
  );
  await saveLastSent(circle.id, { at: sentAt, from: next.from, turns: nextTurns(last.turns, next.from) });   // turns: for "fair"

  context.log(`Message from ${next.from} sent to ${delivered}/${recipients} pagers, twin updated on ${twins} ` +
    `(${settings.mode}, gap ${settings.gap} min, circle ${circle.id}, twin only ${twinOnly}, listeners ${listeners})`);
  return true;
}

app.timer('dispatch', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => {
    const released = await releaseDueParked();
    if (released) context.log(`${released} parked message(s) back at the front of the queue`);
    await beat('dispatch', context);   // the timer runs; GET /api/health checks this
    if (isQuiet()) return;

    const queued = await queuedByCircle();
    if (!queued.size) return;
    for (const circle of await listCircles()) {
      const queue = queued.get(circle.id);
      if (!queue?.length || circle.status !== 'active') continue;
      try {
        await dispatchCircle(circle, queue, context);
      } catch (err) {
        // One circle failing (e.g. IoT Hub busy) doesn't stop the others; its message stays queued
        context.error(`Dispatch for circle ${circle.id} failed: ${err.message}`);
      }
    }
  },
});
