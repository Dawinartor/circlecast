// The queue: which message goes out next, and when.
//
// Settings, chosen on the admin page (tab Nachrichten) and kept in the State table
// (row "queueSettings"):
//   mode  "order"   in the order the admin sets with the arrows; new messages at the end
//         "fair"    senders take turns (whoever had a message out longest ago goes next),
//                   each sender's own messages in order
//         "random"  by chance, older messages more likely; one that has waited longer than
//                   GUARANTEE_HOURS goes next
//   gap   "fixed"   GAP_MINUTES between two messages
//         "random"  15, 30, 45 or 60 minutes, drawn when a message goes out
//
// Parked messages (status "parked", only the admin's own) wait outside the queue: until a set
// time, or until the admin releases them. Then they go to the front.
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { RULES, nextAllowed, messageTime } = require('./rules');

const QUEUE_MODES = ['order', 'fair', 'random'];
const GAP_MODES = ['fixed', 'random'];
const RANDOM_GAPS = [15, 30, 45, 60];   // minutes
const GUARANTEE_HOURS = 12;             // random mode: nobody waits longer than this
const DEFAULT_SETTINGS = { mode: 'order', gap: 'fixed' };

// ---------- Settings ----------
async function queueSettings() {
  const entry = await getOrNull(await table('State'), 'state', 'queueSettings');
  return {
    mode: QUEUE_MODES.includes(entry?.mode) ? entry.mode : DEFAULT_SETTINGS.mode,
    gap: GAP_MODES.includes(entry?.gap) ? entry.gap : DEFAULT_SETTINGS.gap,
  };
}

async function saveQueueSettings(settings) {
  const state = await table('State');
  await state.upsertEntity({ partitionKey: 'state', rowKey: 'queueSettings', mode: settings.mode, gap: settings.gap }, 'Merge');
}

// ---------- Messages ----------
// Position in the queue: the admin's order if set, otherwise the arrival time (row key prefix)
function sortKey(m) {
  return Number.isFinite(m.order) ? m.order : messageTime(m.rowKey);
}

function created(m) {
  return Date.parse(m.createdAt) || messageTime(m.rowKey);
}

async function listByStatus(status) {
  const messages = await table('Messages');
  const list = [];
  for await (const m of messages.listEntities({ queryOptions: { filter: `PartitionKey eq 'msg' and status eq '${status}'` } })) {
    list.push(m);
  }
  return list;
}

// Waiting messages in queue order (the order the arrows change)
async function queuedMessages() {
  const list = await listByStatus('queued');
  return list.sort((a, b) => sortKey(a) - sortKey(b) || a.rowKey.localeCompare(b.rowKey));
}

// Parked messages, the ones with the earliest release first, those without a time last
async function parkedMessages() {
  const list = await listByStatus('parked');
  const until = (m) => Date.parse(m.parkedUntil) || Infinity;
  return list.sort((a, b) => until(a) - until(b) || a.rowKey.localeCompare(b.rowKey));
}

// Order value that puts a message in front of everything waiting now
function frontOrder(queue) {
  return queue.length ? sortKey(queue[0]) - 1 : Date.now();
}

// Parked messages whose time has come go back to the front of the queue. Returns how many.
async function releaseDueParked(now = Date.now()) {
  const due = (await parkedMessages()).filter((m) => m.parkedUntil && Date.parse(m.parkedUntil) <= now);
  if (!due.length) return 0;
  const messages = await table('Messages');
  let front = frontOrder(await queuedMessages());
  for (const m of due) {
    await messages.updateEntity(
      { partitionKey: 'msg', rowKey: m.rowKey, status: 'queued', order: front--, parkedUntil: '', releasedAt: new Date(now).toISOString() },
      'Merge'
    );
  }
  return due.length;
}

// ---------- Timing ----------
// The last message that went out through the queue: when, from whom, the gap drawn for it,
// and the senders in the order they last had a message out (oldest first, for taking turns)
async function lastSent() {
  const entry = await getOrNull(await table('State'), 'state', 'lastSent');
  let turns = [];
  try { turns = JSON.parse(entry?.turns || '[]'); } catch {}
  return {
    at: entry?.at ? new Date(entry.at) : null,
    from: entry?.from ?? null,
    gapMinutes: Number.isInteger(entry?.gapMinutes) ? entry.gapMinutes : null,
    turns: Array.isArray(turns) ? turns : [],
  };
}

// Turns after a message from "from" went out: it moves to the end (kept short)
function nextTurns(turns, from) {
  return [...turns.filter((f) => f !== from), from].slice(-50);
}

async function lastSentAt() {
  return (await lastSent()).at;
}

// Minutes after the last message before the next may go out
function gapAfter(last, settings) {
  if (settings.gap === 'random' && last.gapMinutes != null) return last.gapMinutes;
  return RULES.gapMinutes;
}

// Earliest time (ms) the next message may go out, quiet hours not yet considered
function nextSlot(last, settings) {
  return last.at ? last.at.getTime() + gapAfter(last, settings) * 60_000 : 0;
}

// Gap after the message that goes out now
function drawGap(settings) {
  return settings.gap === 'random' ? RANDOM_GAPS[crypto.randomInt(RANDOM_GAPS.length)] : RULES.gapMinutes;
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

// Expected send times for messages in delivery order. "exact" for the next one and with a
// fixed gap; with random gaps the later ones are only "earliest" (shortest gap assumed).
function schedule(ordered, settings, last) {
  let slot = new Date(Math.max(Date.now(), nextSlot(last, settings)));
  const step = (settings.gap === 'random' ? Math.min(...RANDOM_GAPS) : RULES.gapMinutes) * 60_000;
  return ordered.map((m, i) => {
    slot = nextAllowed(slot);
    const entry = { rowKey: m.rowKey, eta: slot.toISOString(), exact: i === 0 || settings.gap === 'fixed' };
    slot = new Date(slot.getTime() + step);
    return entry;
  });
}

module.exports = {
  QUEUE_MODES, GAP_MODES, RANDOM_GAPS, GUARANTEE_HOURS,
  queueSettings, saveQueueSettings, sortKey, queuedMessages, parkedMessages, frontOrder, releaseDueParked,
  lastSent, lastSentAt, nextTurns, nextSlot, drawGap, pickNext, predictedOrder, schedule,
};
