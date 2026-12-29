// One run of the dispatch timer (functions/dispatch.js): brings parked messages back whose time
// has come, then for every active circle delivers the next queued message once the circle's gap
// since its last one has passed. Quiet hours are the same for all circles (and the runbook
// pauses the timer meanwhile). Which message is next and how long the gap is comes from the
// circle's queue settings (lib/queue.js, lib/circles.js).
//
// At most one message per device and run (Patch 72b): if two circles are due in the same run
// and share a device (one reads along in the other), the circle whose message waited longer
// goes first and the other one waits for the next run (a minute later). So every message
// stays at least a minute on the display. Instant announcements don't go through here.
//
// Priority (lib/priority.js, Patch 75): each run first delivers what pagers held back once their
// protection time is over; those pagers count as served for the run. After the circle messages
// come the channel messages (lib/channel-publish.js, Patch 76), at most one per circle and run.
const { beat } = require('./heartbeat');
const { odata } = require('@azure/data-tables');
const { table } = require('./clients');
const { sendCircleMessage, recipientsFor, deviceRows, deliverHeld } = require('./delivery');
const { takeHeld } = require('./priority');
const { loseExpired } = require('./vault-play');
const { dispatchChannels } = require('./channel-publish');
const { isQuiet, messageTime } = require('./rules');
const { listCircles } = require('./circles');
const { updateMessage } = require('./messages');
const {
  queuedByCircle, releaseDueParked, lastSent, saveLastSent, nextTurns, nextSlot, pickNext, claimForSending, releaseClaim,
} = require('./queue');

// The circle's next message if one is due now: { next, last, settings } or null
async function dueMessage(circle, queue) {
  const settings = { mode: circle.queueMode, gap: circle.gap };
  const last = await lastSent(circle.id);
  if (Date.now() < nextSlot(last, settings)) return null;
  const next = pickNext(queue, settings, last.turns);
  return next ? { next, last, settings } : null;
}

// Delivers a due message. Returns { result: "sent" | "skipped", reachedIds }.
async function sendDue(circle, { next, last, settings }, context, devices) {
  // Claim it before delivering (ETag): a cancel or "Jetzt senden" in the same moment wins
  if (!(await claimForSending(next))) {
    context.log(`dispatch skipped ${next.rowKey} (changed meanwhile)`);
    return { result: 'skipped', reachedIds: [] };
  }

  // All devices of the circle, including the sender's (as confirmation), plus the listeners
  let result;
  try {
    result = await sendCircleMessage(next, context, { devices });
  } catch (err) {
    await releaseClaim(next);   // nothing went out: it waits again
    throw err;
  }
  const { delivered, recipients, twins, twinOnly, listeners, held, heldUntil } = result;

  const sentAt = new Date().toISOString();
  await updateMessage(next, { sentAt, delivered, recipients, held, heldUntil });
  await saveLastSent(circle.id, { at: sentAt, from: next.from, turns: nextTurns(last.turns, next.from) });   // turns: for "fair"

  context.log(`Message from ${next.from} sent to ${delivered}/${recipients} pagers, twin updated on ${twins} ` +
    `(${settings.mode}, gap ${settings.gap} min, circle ${circle.id}, twin only ${twinOnly}, listeners ${listeners}, held ${held})`);
  return { result: 'sent', reachedIds: result.reachedIds };
}

// One circle on its own (tests, and the wrapper below). Returns "sent", "skipped" or null.
async function dispatchCircle(circle, queue, context) {
  const due = await dueMessage(circle, queue);
  return due ? (await sendDue(circle, due, context)).result : null;
}

const waitedSince = (m) => Date.parse(m.createdAt) || messageTime(m.rowKey);

// Pagers whose protection time is over get the message they held back. Returns how many.
async function releaseHeld(served, context, now = Date.now()) {
  const rows = [];
  const filter = odata`PartitionKey eq 'device' and heldMessage gt ${''}`;
  for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter } })) rows.push(d);
  let released = 0;
  for (const row of rows) {
    if (served.has(row.rowKey)) continue;
    try {
      const held = await takeHeld(row, now);   // ETag: another run can't take it as well
      if (!held) continue;
      if (await deliverHeld(row, held, context)) {
        served.add(row.rowKey);
        released++;
      } else {
        context.log(`dispatch: held message ${held.rowKey} for ${row.rowKey} gone or not delivered`);
      }
    } catch (err) {
      context.error(`dispatch: held message for ${row.rowKey} failed: ${err.message}`);
    }
  }
  return released;
}

async function runDispatch(context) {
  const started = Date.now();
  const circles = await listCircles();
  const ids = circles.map((c) => c.id);
  const released = await releaseDueParked(Date.now(), ids);
  if (released) context.log(`${released} parked message(s) back at the front of the queue`);
  await beat('dispatch', context);   // the timer runs; GET /api/health checks this
  if (isQuiet()) return;

  const served = new Set();             // devices that got a message in this run
  let sent = 0;
  try {
    const held = await releaseHeld(served, context);
    if (held) context.log(`dispatch: ${held} held message(s) delivered`);
  } catch (err) {
    context.error(`dispatch: held messages not readable: ${err.message}`);
  }

  try {
    const late = await loseExpired(context);   // secret messages nobody cracked in 24 hours (Patch 133)
    if (late) context.log(`dispatch: ${late} vault(s) closed for good`);
  } catch (err) {
    context.error(`dispatch: vaults not readable: ${err.message}`);
  }

  // Devices: read once per run, and only if something goes out
  let devicesRead = null;
  const getDevices = () => (devicesRead ??= deviceRows());

  try {
    sent += await dispatchQueued(circles, ids, served, getDevices, context);
  } catch (err) {
    context.error(`Dispatch failed: ${err.message}`);
  }
  // Channel messages (Patch 76) after the circle messages: a circle's own message goes first
  try {
    const channels = await dispatchChannels(served, getDevices, context);
    if (channels) context.log(`dispatch: ${channels} channel message(s) sent`);
    sent += channels;
  } catch (err) {
    context.error(`dispatch: channel messages failed: ${err.message}`);
  }
  // Duration in the workbook: a run must stay well below the minute until the next one
  if (sent) context.log(`dispatch run: ${sent} circle(s) sent in ${Date.now() - started} ms`);
}

// The due queue messages of all circles. Returns how many circles sent one.
async function dispatchQueued(circles, ids, served, getDevices, context) {
  const queued = await queuedByCircle(ids);
  if (!queued.size) return 0;

  // Due circles, the one whose message waited longest first (a deferred circle is first next run)
  const due = [];
  for (const circle of circles) {
    const queue = queued.get(circle.id);
    if (!queue?.length || circle.status !== 'active') continue;
    try {
      const d = await dueMessage(circle, queue);
      if (d) due.push({ circle, due: d });
    } catch (err) {
      context.error(`Dispatch for circle ${circle.id} failed: ${err.message}`);
    }
  }
  if (!due.length) return 0;
  due.sort((a, b) => waitedSince(a.due.next) - waitedSince(b.due.next));

  let devices;
  try {
    devices = await getDevices();   // once per run for every circle
  } catch (err) {
    context.error(`Dispatch failed, devices not readable: ${err.message}`);   // everything stays queued
    return 0;
  }
  let sent = 0;
  for (const { circle, due: d } of due) {
    try {
      if (served.size) {
        const { members, listeners } = await recipientsFor(circle.id, { devices });
        const overlap = [...members, ...listeners].filter((x) => served.has(x.rowKey)).length;
        if (overlap) {
          context.log(`dispatch deferred circle ${circle.id} (overlap ${overlap})`);
          continue;   // no claim, no lastSent: the message stays queued for the next run
        }
      }
      const { result, reachedIds } = await sendDue(circle, d, context, devices);
      if (result === 'sent') {
        sent++;
        for (const id of reachedIds) served.add(id);
      }
    } catch (err) {
      // One circle failing (e.g. IoT Hub busy) doesn't stop the others; its message stays queued
      context.error(`Dispatch for circle ${circle.id} failed: ${err.message}`);
    }
  }
  return sent;
}

module.exports = { runDispatch, dispatchCircle };
