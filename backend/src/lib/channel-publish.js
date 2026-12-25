// Getting channel messages to the circles (Patch 76).
//
// publish(channelId, { text }) is called by a source (manual: text written into it, Patch 77: a
// feed). If the channel's circle may get it (perDay > 0, channels allowed, circle and channel
// active, today's count below perDay, Patch 78b: one circle per channel) it becomes its candidate,
// State "channel-next-<circleId>"; a newer one replaces it. So a circle gets at most one channel
// message per dispatch run, and one that comes in during the quiet hours waits for the first run
// after them (dispatch doesn't run then).
//
// dispatchChannels() runs in every dispatch run after the circle messages: each candidate is
// delivered unless one of its subscribers in the circle already got something in this run (it waits for
// the next one). Only then it becomes a message of the circle (Messages, source "channel",
// status "sent", in the history until the retention is over) and counts against the day.
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { getCircle } = require('./circles');
const { getChannel, getGrant } = require('./channels');
const { createMessage, updateMessage, listMessages } = require('./messages');
const { berlinParts } = require('./rules');
const { sendChannelMessage, subscribersOf } = require('./delivery');

const NEXT = 'channel-next-';
const senderOf = (channelId) => `channel-${channelId}`;   // "from" of a channel message (never a device ID)

// Channel messages the circle got today (Europe/Berlin)
async function sentToday(circleId, channelId) {
  const rows = await listMessages({ circleIds: [circleId], from: senderOf(channelId), day: berlinParts().day });
  return rows.length;
}

// Whether the circle may get a message of this channel now: { ok } or { ok: false, reason }
async function allowed(circle, channel, grant) {
  if (!circle) return { ok: false, reason: 'circle gone' };
  if (circle.status !== 'active') return { ok: false, reason: 'circle paused' };
  if (!circle.channelsAllowed) return { ok: false, reason: 'channels not allowed' };
  if (!channel || channel.status !== 'active') return { ok: false, reason: 'channel paused or gone' };
  if (!grant || grant.perDay <= 0) return { ok: false, reason: 'not active' };
  if ((await sentToday(circle.id, channel.id)) >= grant.perDay) return { ok: false, reason: 'daily limit' };
  return { ok: true };
}

// text: already checked (checkText). Returns { circles: [{ circleId, queued, reason? }] }.
async function publish(channelId, { text }, context) {
  const channel = await getChannel(channelId);
  const result = { circles: [] };
  if (!channel) return result;
  const state = await table('State');
  for (const grant of [await getGrant(channel.circleId, channel.id)].filter(Boolean)) {
    const circle = await getCircle(grant.circleId);
    const check = await allowed(circle, channel, grant);
    if (!check.ok) {
      result.circles.push({ circleId: grant.circleId, queued: false, reason: check.reason });
      continue;
    }
    await state.upsertEntity({ partitionKey: 'state', rowKey: NEXT + grant.circleId, channelId: channel.id, text, at: new Date().toISOString() }, 'Replace');
    result.circles.push({ circleId: grant.circleId, queued: true });
  }
  context?.log?.(`Channel ${channel.id} published to ${result.circles.filter((c) => c.queued).length} circle(s)`);
  return result;
}

// One dispatch run: the circles' channel candidates. served: devices that got something in this
// run (lib/dispatcher.js); getDevices: the Devices rows, read at most once. Returns how many went out.
async function dispatchChannels(served, getDevices, context) {
  const state = await table('State');
  const rows = [];
  for await (const r of state.listEntities({ queryOptions: { filter: `PartitionKey eq 'state' and RowKey ge '${NEXT}' and RowKey lt 'channel-next.'` } })) rows.push(r);
  let sent = 0;
  for (const row of rows) {
    const circleId = row.rowKey.slice(NEXT.length);
    try {
      const circle = await getCircle(circleId, { fresh: true });
      const channel = await getChannel(row.channelId);
      const grant = circle && channel ? await getGrant(circleId, channel.id) : null;
      const check = await allowed(circle, channel, grant);
      if (!check.ok) {
        await state.deleteEntity('state', row.rowKey, { etag: row.etag }).catch(() => {});
        context.log(`dispatch: channel message for ${circleId} dropped (${check.reason})`);
        continue;
      }
      const devices = await getDevices();
      // Only its subscribers count (Patch 78): the others get nothing of it anyway
      if (subscribersOf(devices, circleId, channel.id).some((d) => served.has(d.rowKey))) {
        context.log(`dispatch deferred channel message of circle ${circleId}`);
        continue;
      }
      // Take it (ETag): a second run at the same moment finds nothing
      try {
        await state.deleteEntity('state', row.rowKey, { etag: row.etag });
      } catch (err) {
        if (err.statusCode === 412 || err.statusCode === 404) continue;
        throw err;
      }
      const now = new Date();
      const msg = await createMessage({
        rowKey: `${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`,
        from: senderOf(channel.id), circleId, text: row.text, status: 'sent', source: 'channel',
        channelId: channel.id, channelName: channel.name, channelTag: channel.tag, channelColor: channel.color, channelType: channel.type,
        day: berlinParts(now).day, createdAt: row.at || now.toISOString(), sentAt: now.toISOString(),
      });
      const result = await sendChannelMessage(msg, channel, context, { devices });
      await updateMessage(msg, { delivered: result.delivered, recipients: result.recipients, held: result.held, dropped: result.dropped });
      for (const id of result.reachedIds) served.add(id);
      sent++;
      context.log(`Channel message of ${channel.id} sent to ${result.delivered}/${result.recipients} devices of circle ${circleId} ` +
        `(held ${result.held}, dropped ${result.dropped})`);
    } catch (err) {
      context.error(`dispatch: channel message for ${circleId} failed: ${err.message}`);
    }
  }
  return sent;
}

module.exports = { publish, dispatchChannels, sentToday, senderOf };
