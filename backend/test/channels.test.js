// Patch 76: channels (grants, moderator choice, publish, dispatch, priority, latest)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const channels = require(src('lib/channels'));
const { publish } = require(src('lib/channel-publish'));
const { runDispatch } = require(src('lib/dispatcher'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle, saveCircle } = require(src('lib/circles'));
const { createPin } = require(src('lib/pins'));
const handlers = loadFunctions('functions/claim.js', 'functions/device.js', 'functions/send.js');

const MIN = 60_000;
const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin
const at = (min) => T10 + min * MIN;

let env;
let ch;
beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', channelsAllowed: true, appsAllowed: true });
  env.addCircle('c-two', { name: 'Zwei', channelsAllowed: true });
  env.addDevice('pager-o1', { circleId: 'c-ooc', connected: true });
  env.addDevice('pager-o2', { circleId: 'c-ooc', connected: true });
  env.addDevice('pager-t1', { circleId: 'c-two', connected: true });
  env.t('Memberships').put({ partitionKey: 'c-ooc', rowKey: 'pager-t1', role: 'listen' });   // t1 reads along in OOC
  ch = (await channels.createChannel({ name: 'Hinweise', tag: 'INFO', color: '#10AEFF' })).channel;
});

const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
async function mod(name, body, circleId = 'c-ooc') {
  const c = { circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' };
  return ACTIONS[name](c);
}
async function activate(perDay = 2, max = Math.max(3, perDay), circleId = 'c-ooc') {
  await op('channel-grant', { circleId, channelId: ch.id, maxPerDay: max });
  return mod('channel-set', { channelId: ch.id, perDay }, circleId);
}

// ---------- Limits and rights ----------

test('operator grants 0-10, the moderator chooses up to that, lowering the grant lowers the choice', async () => {
  assert.equal((await op('channel-grant', { circleId: 'c-ooc', channelId: ch.id, maxPerDay: 11 })).status, 400);
  assert.equal((await activate(3, 3)).jsonBody.grant.perDay, 3);
  assert.equal((await mod('channel-set', { channelId: ch.id, perDay: 4 })).status, 400, 'more than granted');
  await op('channel-grant', { circleId: 'c-ooc', channelId: ch.id, maxPerDay: 1 });
  assert.equal((await channels.getGrant('c-ooc', ch.id)).perDay, 1);
  await op('channel-grant', { circleId: 'c-ooc', channelId: ch.id, maxPerDay: 0 });
  assert.equal(await channels.getGrant('c-ooc', ch.id), null, 'grant removed: channel off');
});

test('at most 5 active channels per circle', async () => {
  for (let i = 0; i < 5; i++) {
    const c = (await channels.createChannel({ name: 'K' + i })).channel;
    await op('channel-grant', { circleId: 'c-ooc', channelId: c.id, maxPerDay: 2 });
    assert.equal((await mod('channel-set', { channelId: c.id, perDay: 1 })).jsonBody.ok, true);
  }
  await op('channel-grant', { circleId: 'c-ooc', channelId: ch.id, maxPerDay: 2 });
  assert.match((await mod('channel-set', { channelId: ch.id, perDay: 1 })).jsonBody.error, /Höchstens 5 Kanäle/);
});

test('moderator: only granted channels of the own circle, only where channels are allowed', async () => {
  assert.equal((await mod('channel-set', { channelId: ch.id, perDay: 1 })).status, 404, 'not granted');
  await op('channel-grant', { circleId: 'c-two', channelId: ch.id, maxPerDay: 3 });
  assert.equal((await mod('channel-set', { channelId: ch.id, perDay: 1 }, 'c-ooc')).status, 404, 'granted to another circle');
  await saveCircle('c-two', { channelsAllowed: false });
  assert.equal((await mod('channel-set', { channelId: ch.id, perDay: 1 }, 'c-two')).status, 403);
  assert.equal(typeof ACTIONS['channel-create'], 'undefined', 'moderators cannot create channels');
});

test('IoT estimate: turning a channel up past 8,000 a day is refused', async () => {
  for (let i = 0; i < 400; i++) env.addDevice(`pager-x${i}`, { circleId: 'c-ooc' });
  await saveCircle('c-ooc', { maxPerDay: 3 });
  await op('channel-grant', { circleId: 'c-ooc', channelId: ch.id, maxPerDay: 10 });
  const res = await mod('channel-set', { channelId: ch.id, perDay: 10 });
  assert.equal(res.status, 400);
  assert.match(res.jsonBody.error, /IoT-Hub-Nachrichten/);
  const view = await require(src('lib/operator')).view({ query: null, context: context() });
  assert.ok(view.jsonBody.iotEstimate.daily > 2000);
});

// ---------- Publish and dispatch ----------

test('a channel message goes to the circle\'s own devices only, with the channel\'s tag and colour', async () => {
  await activate(2);
  await op('channel-post', { channelId: ch.id, text: 'Heute Stromausfall' });
  const ctx = context();
  await runDispatch(ctx);
  const sent = env.iot.sentTo('pager-o1');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'Heute Stromausfall');
  assert.deepEqual(sent[0].circle, { tag: 'INFO', color: '#10AEFF' });
  assert.equal(env.iot.sentTo('pager-t1').length, 0, 'not to devices reading along');
  const msg = env.t('Messages').all().find((m) => m.source === 'channel');
  assert.equal(msg.circleId, 'c-ooc');
  assert.equal(msg.channelName, 'Hinweise');
  assert.equal(msg.status, 'sent');
  assert.ok(ctx.logs.some((l) => l.includes('1 channel message(s) sent')));
});

test('daily count: the third of perDay 2 is not published', async () => {
  await activate(2);
  for (const [i, text] of ['Eins', 'Zwei', 'Drei'].entries()) {
    const r = await publish(ch.id, { text }, context());
    await runDispatch(context());
    assert.equal(r.circles[0].queued, i < 2, text);
  }
  assert.equal(env.t('Messages').all().filter((m) => m.source === 'channel').length, 2);
});

test('nothing for a circle without channels, a paused circle or a paused channel', async () => {
  await activate(2);
  await saveCircle('c-ooc', { channelsAllowed: false });
  assert.equal((await publish(ch.id, { text: 'x' }, context())).circles[0].queued, false);
  await saveCircle('c-ooc', { channelsAllowed: true, status: 'paused' });
  assert.equal((await publish(ch.id, { text: 'x' }, context())).circles[0].queued, false);
  await saveCircle('c-ooc', { status: 'active' });
  await op('channel-update', { channelId: ch.id, status: 'paused' });
  assert.equal((await publish(ch.id, { text: 'x' }, context())).circles[0].queued, false);
  assert.equal((await op('channel-post', { channelId: ch.id, text: 'x' })).status, 409);
});

test('two messages before a run: only the newer one goes out', async () => {
  await activate(5);
  await publish(ch.id, { text: 'Alt' }, context());
  await publish(ch.id, { text: 'Neu' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Neu']);
});

test('quiet hours: kept, and the newest goes out in the first run after them', async (t) => {
  await activate(5);
  t.mock.timers.setTime(Date.parse('2026-12-06T22:00:00Z'));   // 23:00 Berlin
  await publish(ch.id, { text: 'Nachts 1' }, context());
  await publish(ch.id, { text: 'Nachts 2' }, context());
  await runDispatch(context());
  assert.equal(env.iot.sentTo('pager-o1').length, 0);
  t.mock.timers.setTime(Date.parse('2026-12-07T06:01:00Z'));   // 07:01 Berlin
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Nachts 2']);
});

test('a circle message in the same run goes first, the channel message waits a run', async (t) => {
  await activate(5);
  env.addMessage({ rowKey: `${T10 - 1000}-f`, from: 'pager-o2', circleId: 'c-ooc', text: 'Freund' });
  await publish(ch.id, { text: 'Kanal' }, context());
  const ctx = context();
  await runDispatch(ctx);
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Freund']);
  assert.ok(ctx.logs.some((l) => l.includes('deferred channel message')));
});

// ---------- Priority ----------

test('priority "circle": a channel message within the protection of a friend message is dropped on the pager', async (t) => {
  await activate(5);
  env.addMessage({ rowKey: `${T10 - 1000}-f`, from: 'pager-o2', circleId: 'c-ooc', text: 'Freund' });
  await runDispatch(context());
  t.mock.timers.setTime(at(5));
  await publish(ch.id, { text: 'Kanal' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Freund'], 'dropped');
  const msg = env.t('Messages').all().find((m) => m.source === 'channel');
  assert.equal(msg.dropped, 2);
  assert.equal(env.t('Devices').get('device', 'pager-o1').heldMessage, undefined, 'not held');
});

test('priority "channel": the channel message goes through and protects 30 minutes, a friend message waits', async (t) => {
  await activate(5);
  for (const id of ['pager-o1', 'pager-o2']) env.t('Devices').put({ ...env.t('Devices').get('device', id), priority: 'channel' });
  await publish(ch.id, { text: 'Kanal' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Kanal']);
  t.mock.timers.setTime(at(10));
  env.addMessage({ rowKey: `${at(10)}-f`, from: 'pager-x', circleId: 'c-ooc', text: 'Freund' });
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Kanal'], 'held');
  t.mock.timers.setTime(at(30));
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Kanal', 'Freund']);
});

// ---------- App, history, settings ----------

test('app: latest shows the channel message with the channel, and keeps the friend message on top within its protection', async (t) => {
  await activate(5);
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.1' } }), context());
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };
  const latest = async () => (await handlers.get('device-latest')(request({ method: 'GET', headers, query: { after: '2026-12-01T00:00:00Z' } }), context())).jsonBody;

  t.mock.timers.setTime(at(1));
  await publish(ch.id, { text: 'Kanal 1' }, context());
  await runDispatch(context());
  let l = await latest();
  assert.equal(l.message.text, 'Kanal 1');
  assert.equal(l.message.source, 'channel');
  assert.deepEqual(l.message.channel, { id: ch.id, name: 'Hinweise', tag: 'INFO', color: '#10AEFF' });

  t.mock.timers.setTime(at(70));
  env.addMessage({ rowKey: `${at(70)}-f`, from: 'pager-o2', circleId: 'c-ooc', text: 'Freund' });
  await runDispatch(context());
  t.mock.timers.setTime(at(80));
  await publish(ch.id, { text: 'Kanal 2' }, context());
  await runDispatch(context());
  l = await latest();
  assert.equal(l.message.text, 'Freund', 'priority circle: the friend message stays on top for 30 minutes');
  assert.deepEqual(l.items.map((i) => i.text), ['Kanal 1', 'Freund', 'Kanal 2'], 'the list has everything');

  // Like on the pager, where the channel message was dropped: the friend message stays the latest
  t.mock.timers.setTime(at(120));
  l = await latest();
  assert.equal(l.message.text, 'Freund');
});

test('reading along: channel messages of another circle never show up in latest/items', async () => {
  await activate(5);
  await publish(ch.id, { text: 'Nur OOC' }, context());
  await runDispatch(context());
  const { pin } = await createPin('c-two');
  await saveCircle('c-two', { appsAllowed: true });
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.2' } }), context());
  env.t('Memberships').put({ partitionKey: 'c-ooc', rowKey: dev.deviceId, role: 'listen' });
  require(src('lib/memberships')).clearCache?.();
  const res = await handlers.get('device-latest')(request({ method: 'GET', headers: { authorization: `Bearer ${dev.deviceId}:${dev.token}` }, query: { after: '2026-12-01T00:00:00Z' } }), context());
  assert.ok(!res.jsonBody.items.some((i) => i.text === 'Nur OOC'));
  assert.notEqual(res.jsonBody.message?.text, 'Nur OOC');
});

test('history: channel name as sender and the channel; moderator overview lists the channels', async () => {
  await activate(2);
  await publish(ch.id, { text: 'Hallo Kanal' }, context());
  await runDispatch(context());
  const ov = (await mod('overview', {})).jsonBody;
  const h = ov.history.find((m) => m.text === 'Hallo Kanal');
  assert.equal(h.sender, 'Hinweise');
  assert.deepEqual(h.channel, { name: 'Hinweise', tag: 'INFO', color: '#10AEFF' });
  assert.deepEqual(ov.channels.map((c) => [c.name, c.perDay, c.maxPerDay, c.sentToday]), [['Hinweise', 2, 3, 1]]);
});

test('status: channelsActive once the circle gets channel messages', async () => {
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.3' } }), context());
  const status = async () => (await handlers.get('status')(request({ body: { details: true }, headers: { authorization: `Bearer ${dev.deviceId}:${dev.token}` } }), context())).jsonBody;
  assert.equal((await status()).channelsActive, false);
  await activate(1);
  assert.equal((await status()).channelsActive, true);
  assert.equal((await status()).settings.priority, 'circle');
});

test('deleting a channel removes its grants, deleting a circle removes the circle\'s grants', async () => {
  await activate(2);
  await op('channel-grant', { circleId: 'c-two', channelId: ch.id, maxPerDay: 2 });
  await op('channel-delete', { channelId: ch.id });
  assert.equal((await channels.allGrants()).length, 0);
  const other = (await channels.createChannel({ name: 'B' })).channel;
  await op('channel-grant', { circleId: 'c-two', channelId: other.id, maxPerDay: 2 });
  await env.t('Devices').deleteEntity('device', 'pager-t1');
  assert.equal((await op('circle-delete', { circleId: 'c-two' })).jsonBody.ok, true);
  assert.equal((await channels.allGrants()).length, 0);
});
