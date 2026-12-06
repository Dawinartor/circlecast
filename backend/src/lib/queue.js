// The queue: which message goes out next, and when.
//
// Every circle has its own queue. Settings, chosen on the admin page (tab Nachrichten) and kept
// with the circle (table Circles, see circles.js):
//   mode  "order"   in the order the admin sets with the arrows; new messages at the end
//         "fair"    senders take turns (whoever had a message out longest ago goes next),
//                   each sender's own messages in order
//         "random"  by chance, older messages more likely; one that has waited longer than
//                   GUARANTEE_HOURS goes next
//   gap   minutes between two messages: 15, 30, 45 or 60 (until chosen: GAP_MINUTES)
// Quiet hours are the same for all circles (rules.js).
//
// Parked messages (status "parked", only the admin's own) wait outside the queue: until a set
// time, or until the admin releases them. Then they go to the front.
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');
const { nextAllowed, messageTime } = require('./rules');
const { DEFAULT_CIRCLE, QUEUE_MODES, GAP_CHOICES, circleOf, getCircle, saveCircle } = require('./circles');

const GUARANTEE_HOURS = 12;             // random mode: nobody waits longer than this

// ---------- Settings ----------
async function queueSettings(circleId = DEFAULT_CIRCLE) {
  const circle = await getCircle(circleId);
  return { mode: circle?.queueMode ?? 'order', gap: circle?.gap ?? GAP_CHOICES[GAP_CHOICES.length - 1] };
}

// Returns { circle } or { error } (see circles.js)
async function saveQueueSettings(circleId, settings) {
  return saveCircle(circleId, { queueMode: settings.mode, gap: settings.gap });
}

// ---------- Messages ----------
// Position in the queue: the admin's order if set, otherwise the arrival time (row key prefix)
function sortKey(m) {
  return Number.isFinite(m.order) ? m.order : messageTime(m.rowKey);
}

function created(m) {
  return Date.parse(m.createdAt) || messageTime(m.rowKey);
}

// Messages with this status; circleId null = of all circles. Filtered here rather than in the
// query, so messages without a circleId (before circles existed) count for the default circle.
async function listByStatus(status, circleId = DEFAULT_CIRCLE) {
  const messages = await table('Messages');
  const list = [];
  for await (const m of messages.listEntities({ queryOptions: { filter: odata`PartitionKey eq 'msg' and status eq ${status}` } })) {
    if (circleId === null || circleOf(m) === circleId) list.push(m);
  }
  return list;
}

const byQueueOrder = (a, b) => sortKey(a) - sortKey(b) || a.rowKey.localeCompare(b.rowKey);

// Waiting messages of a circle in queue order (the order the arrows change)
async function queuedMessages(circleId = DEFAULT_CIRCLE) {
  return (await listByStatus('queued', circleId)).sort(byQueueOrder);
}

// Waiting messages of all circles at once, each list in queue order: Map circleId -> messages.
// One table query for the timer instead of one per circle.
async function queuedByCircle() {
  const byCircle = new Map();
  for (const m of (await listByStatus('queued', null)).sort(byQueueOrder)) {
    const circleId = circleOf(m);
    if (!byCircle.has(circleId)) byCircle.set(circleId, []);
    byCircle.get(circleId).push(m);
  }
  return byCircle;
}

// Parked messages of a circle (null = all), the ones with the earliest release first, those without a time last
async function parkedMessages(circleId = DEFAULT_CIRCLE) {
  const list = await listByStatus('parked', circleId);
  const until = (m) => Date.parse(m.parkedUntil) || Infinity;
  return list.sort((a, b) => until(a) - until(b) || a.rowKey.localeCompare(b.rowKey));
}

// Order value that puts a message in front of everything waiting now
function frontOrder(queue) {
  return queue.length ? sortKey(queue[0]) - 1 : Date.now();
}

// Parked messages whose time has come go back to the front of their circle's queue, in all
// circles. Returns how many.
async function releaseDueParked(now = Date.now()) {
  const due = (await parkedMessages(null)).filter((m) => m.parkedUntil && Date.parse(m.parkedUntil) <= now);
  if (!due.length) return 0;
  const messages = await table('Messages');
  const fronts = new Map();   // circleId -> next order value at the front
  for (const m of due) {
    const circleId = circleOf(m);
    if (!fronts.has(circleId)) fronts.set(circleId, frontOrder(await queuedMessages(circleId)));
    const front = fronts.get(circleId);
    fronts.set(circleId, front - 1);
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey: m.rowKey, status: 'queued', order: front, parkedUntil: '', releasedAt: new Date(now).toISOString() },
      'Merge'
    );
  }
  return due.length;
}

// ---------- Sending ----------
// Marks a waiting message as sent before it is delivered. The ETag makes sure nobody changed it
// since it was read: a moderator cancelling it or pressing "Jetzt senden" at the same moment
// wins, and the message neither goes out after all nor twice. extra: more fields to set
// (e.g. kind "priority" for "send now"). Returns true if the message is ours to deliver,
// false if it changed meanwhile (skip it).
async function claimForSending(msg, extra = {}) {
  try {
    await (await table('Messages')).updateEntity(
      { partitionKey: 'msg', rowKey: msg.rowKey, status: 'sent', sentAt: new Date().toISOString(), ...extra },
      'Merge',
      { etag: msg.etag }
    );
    return true;
  } catch (err) {
    if (err.statusCode === 412 || err.statusCode === 404) return false;
    throw err;
  }
}

// Delivery failed after claimForSending: the message waits again as before
async function releaseClaim(msg) {
  await (await table('Messages')).updateEntity(
    { partitionKey: 'msg', rowKey: msg.rowKey, status: msg.status, kind: msg.kind ?? '', sentAt: '' },
    'Merge'
  );
}

// ---------- Timing ----------
// State row of a circle's last message out. The default circle used "lastSent" before
// circles existed; that row is still read until the next message goes out.
const lastSentKey = (circleId) => `lastSent-${circleId}`;

// The last message that went out through a circle's queue: when, from whom,
// and the senders in the order they last had a message out (oldest first, for taking turns)
async function lastSent(circleId = DEFAULT_CIRCLE) {
  const state = await table('State');
  let entry = await getOrNull(state, 'state', lastSentKey(circleId));
  if (!entry && circleId === DEFAULT_CIRCLE) entry = await getOrNull(state, 'state', 'lastSent');
  let turns = [];
  try { turns = JSON.parse(entry?.turns || '[]'); } catch {}
  return {
    at: entry?.at ? new Date(entry.at) : null,
    from: entry?.from ?? null,
    turns: Array.isArray(turns) ? turns : [],
  };
}

// Remembers a message that went out through the queue (dispatch)
async function saveLastSent(circleId, { at, from, turns }) {
  const state = await table('State');
  await state.upsertEntity({ partitionKey: 'state', rowKey: lastSentKey(circleId), at, from, turns: JSON.stringify(turns) }, 'Replace');
}

// Turns after a message from "from" went out: it moves to the end (kept short)
function nextTurns(turns, from) {
  return [...turns.filter((f) => f !== from), from].slice(-50);
}

async function lastSentAt(circleId = DEFAULT_CIRCLE) {
  return (await lastSent(circleId)).at;
}

// Earliest time (ms) the next message may go out, quiet hours not yet considered
function nextSlot(last, settings) {
  return last.at ? last.at.getTime() + settings.gap * 60_000 : 0;
}

// ---------- Choosing the next message ----------
// queue in queue order; turns = senders by their last message out, oldest first
function pickNext(queue, settings, turns = [], now = Date.now(), random = Math.random) {
  if (!queue.length) return null;
  if (settings.mode === 'fair') {
    // Each sender's first message, in queue order. The sender whose last message went out
    // longest ago is next; never had one = first. Ties keep the queue order.
    const heads = [];
    const seen = new Set();
    for (const m of queue) {
      if (!seen.has(m.from)) { seen.add(m.from); heads.push(m); }
    }
    const turn = (m) => turns.indexOf(m.from);   // -1 = not yet
    return heads.reduce((best, m) => (turn(m) < turn(best) ? m : best));
  }
  if (settings.mode === 'random') {
    const overdue = queue.filter((m) => now - created(m) > GUARANTEE_HOURS * 3600_000);
    if (overdue.length) return overdue.reduce((a, b) => (created(b) < created(a) ? b : a));
    // Weight = minutes waited + 1: a message waiting twice as long is twice as likely
    const weights = queue.map((m) => Math.max(0, (now - created(m)) / 60_000) + 1);
    let r = random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < queue.length; i++) {
      r -= weights[i];
      if (r < 0) return queue[i];
    }
    return queue[queue.length - 1];
  }
  return queue[0];
}

// Expected order of delivery: exact for "order" and "fair", unknown (null) for "random"
function predictedOrder(queue, settings, turns = []) {
  if (settings.mode === 'order') return queue;
  if (settings.mode === 'random') return null;
  const rest = [...queue];
  const result = [];
  let t = turns;
  while (rest.length) {
    const next = pickNext(rest, settings, t);
    result.push(next);
    rest.splice(rest.indexOf(next), 1);
    t = nextTurns(t, next.from);
  }
  return result;
}

// Expected send times for messages in delivery order
function schedule(ordered, settings, last) {
  let slot = new Date(Math.max(Date.now(), nextSlot(last, settings)));
  return ordered.map((m) => {
    slot = nextAllowed(slot);
    const entry = { rowKey: m.rowKey, eta: slot.toISOString() };
    slot = new Date(slot.getTime() + settings.gap * 60_000);
    return entry;
  });
}

module.exports = {
  QUEUE_MODES, GAP_CHOICES, GUARANTEE_HOURS,
  queueSettings, saveQueueSettings, sortKey, claimForSending, releaseClaim, queuedMessages, queuedByCircle, parkedMessages, frontOrder, releaseDueParked,
  lastSent, lastSentKey, saveLastSent, lastSentAt, nextTurns, nextSlot, pickNext, predictedOrder, schedule,
};
