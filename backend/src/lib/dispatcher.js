// One run of the dispatch timer (functions/dispatch.js): brings parked messages back whose time
// has come, then for every active circle delivers the next queued message once the circle's gap
// since its last one has passed. Quiet hours are the same for all circles (and the runbook
// pauses the timer meanwhile). Which message is next and how long the gap is comes from the
// circle's queue settings (lib/queue.js, lib/circles.js).
const { table } = require('./clients');
const { beat } = require('./heartbeat');
const { sendCircleMessage } = require('./delivery');
const { isQuiet } = require('./rules');
const { listCircles } = require('./circles');
const {
  queuedByCircle, releaseDueParked, lastSent, saveLastSent, nextTurns, nextSlot, pickNext, claimForSending, releaseClaim,
} = require('./queue');

// Delivers the next message of one circle if it is due.
// Returns "sent", "skipped" (it changed meanwhile, e.g. cancelled) or null (nothing due).
async function dispatchCircle(circle, queue, context) {
  const settings = { mode: circle.queueMode, gap: circle.gap };
  const last = await lastSent(circle.id);
  if (Date.now() < nextSlot(last, settings)) return null;

  const next = pickNext(queue, settings, last.turns);
  if (!next) return null;

  // Claim it before delivering (ETag): a cancel or "Jetzt senden" in the same moment wins
  if (!(await claimForSending(next))) {
    context.log(`dispatch skipped ${next.rowKey} (changed meanwhile)`);
    return 'skipped';
  }

  // All devices of the circle, including the sender's (as confirmation), plus the listeners
  let result;
  try {
    result = await sendCircleMessage(next, context);
  } catch (err) {
    await releaseClaim(next);   // nothing went out: it waits again
    throw err;
  }
  const { delivered, recipients, twins, twinOnly, listeners } = result;

  const sentAt = new Date().toISOString();
  await (await table('Messages')).updateEntity(
    { partitionKey: 'msg', rowKey: next.rowKey, sentAt, delivered, recipients },
    'Merge'
  );
  await saveLastSent(circle.id, { at: sentAt, from: next.from, turns: nextTurns(last.turns, next.from) });   // turns: for "fair"

  context.log(`Message from ${next.from} sent to ${delivered}/${recipients} pagers, twin updated on ${twins} ` +
    `(${settings.mode}, gap ${settings.gap} min, circle ${circle.id}, twin only ${twinOnly}, listeners ${listeners})`);
  return 'sent';
}

async function runDispatch(context) {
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
}

module.exports = { runDispatch, dispatchCircle };
