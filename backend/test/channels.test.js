// Patch 76/78/78b: channels (the moderator's, subscriptions, publish, dispatch, priority, latest)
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
  ch = (await channels.createChannel('c-ooc', { name: 'Hinweise', tag: 'INFO', color: '#10AEFF' })).channel;
  subscribe(['pager-o1', 'pager-o2']);   // Patch 78: nothing arrives without
});

// Sets the subscription straight in Devices (the API is tested below)
function subscribe(ids, important = false, channelId = ch.id) {
  for (const id of ids) {
    const row = env.t('Devices').get('device', id);
    const subs = row.channelSubs ? JSON.parse(row.channelSubs) : {};
    subs[channelId] = { important };
    env.t('Devices').put({ ...row, channelSubs: JSON.stringify(subs) });
  }
}

const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
async function mod(name, body, circleId = 'c-ooc') {
  const c = { circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' };
  return ACTIONS[name](c);
}
async function activate(perDay = 2) {
  return mod('channel-set', { channelId: ch.id, perDay });
}
// Another channel of the circle, on with perDay
async function another(name, perDay = 3, extra = {}, circleId = 'c-ooc') {
  const c = (await channels.createChannel(circleId, { name, ...extra })).channel;
  if (perDay) await mod('channel-set', { channelId: c.id, perDay }, circleId);
  return c;
}

// ---------- Limits and rights ----------

test('the moderator creates channels of the own circle and chooses 0-10 a day', async () => {
  const res = await mod('channel-create', { name: 'Tagesschau', tag: 'TS', type: 'rss', source: 'https://www.tagesschau.de/xml/rss2/' });
  assert.equal(res.jsonBody.ok, true);
  assert.equal(res.jsonBody.channel.circleId, 'c-ooc');
  assert.equal(res.jsonBody.channel.perDay, 3, 'on right away with 3 a day');
  assert.equal((await mod('channel-create', { name: 'Aus', perDay: 0 })).jsonBody.channel.perDay, 0);
  assert.equal((await activate(10)).jsonBody.perDay, 10);
  assert.equal((await activate(11)).status, 400);
  const ov = (await mod('overview', {})).jsonBody;
  const byName = (a, b) => a[0].localeCompare(b[0]);
  assert.deepEqual(ov.channels.map((c) => [c.name, c.type, c.perDay]).sort(byName), [['Aus', 'manual', 0], ['Hinweise', 'manual', 10], ['Tagesschau', 'rss', 3]]);
  assert.equal(ov.channels.find((c) => c.type === 'rss').source, 'https://www.tagesschau.de/xml/rss2/');
});

test('at most 5 active and 10 channels per circle', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await mod('channel-create', { name: 'K' + i })).jsonBody.channel.perDay, 3);
  const sixth = await mod('channel-create', { name: 'K5' });
  assert.equal(sixth.jsonBody.channel.perDay, 0);
  assert.match(sixth.jsonBody.warning, /Angelegt, aber aus: Höchstens 5 Kanäle/);
  assert.match((await activate(1)).jsonBody.error, /Höchstens 5 Kanäle/);
  for (let i = 6; i < 9; i++) await mod('channel-create', { name: 'K' + i, perDay: 0 });
  assert.match((await mod('channel-create', { name: 'K9' })).jsonBody.error, /Höchstens 10 Kanäle/);
});

test('moderator: only channels of the own circle, only where the operator allows channels', async () => {
  const two = await another('Zwei-Kanal', 2, {}, 'c-two');
  assert.equal((await mod('channel-set', { channelId: two.id, perDay: 1 })).status, 404, 'another circle\'s');
  assert.equal((await mod('channel-update', { channelId: two.id, name: 'X' })).status, 404);
  assert.equal((await mod('channel-delete', { channelId: two.id })).status, 404);
  assert.equal((await mod('channel-post', { channelId: two.id, text: 'x' })).status, 404);
  await saveCircle('c-two', { channelsAllowed: false });
  for (const [name, body] of [['channel-set', { channelId: two.id, perDay: 1 }], ['channel-create', { name: 'Y' }], ['channel-preview', { source: 'https://x.org' }]]) {
    assert.equal((await mod(name, body, 'c-two')).status, 403, name);
  }
  assert.deepEqual(Object.keys(OPERATOR_ACTIONS).filter((k) => k.startsWith('channel')), [], 'the operator has no channel actions any more');
});

test('old channels (operator\'s, no circle) and grants go with the cleanup', async () => {
  env.t('Channels').put({ partitionKey: 'channel', rowKey: 'ch-old001', name: 'Alt', status: 'active' });
  env.t('ChannelGrants').put({ partitionKey: 'c-ooc', rowKey: 'ch-old001', maxPerDay: 3, perDay: 2 });
  assert.deepEqual((await channels.listChannels()).map((c) => c.id), [ch.id], 'never listed');
  assert.equal(await channels.getGrant('c-ooc', 'ch-old001'), null);
  assert.equal(await channels.removeLegacy(), 2);
  assert.equal(env.t('Channels').get('channel', 'ch-old001'), undefined);
  assert.equal(env.t('Channels').get('channel', ch.id).name, 'Hinweise');
});

test('IoT estimate: turning a channel up past 8,000 a day is refused', async () => {
  for (let i = 0; i < 400; i++) env.addDevice(`pager-x${i}`, { circleId: 'c-ooc' });
  await saveCircle('c-ooc', { maxPerDay: 3 });
  const res = await mod('channel-set', { channelId: ch.id, perDay: 10 });
  assert.equal(res.status, 400);
  assert.match(res.jsonBody.error, /IoT-Hub-Nachrichten/);
  const view = await require(src('lib/operator')).view({ query: null, context: context() });
  assert.ok(view.jsonBody.iotEstimate.daily > 2000);
});

// ---------- Publish and dispatch ----------

test('a channel message goes to the circle\'s own devices only, with the channel\'s tag and colour', async () => {
  await activate(2);
  await mod('channel-post', { channelId: ch.id, text: 'Heute Stromausfall' });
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

test('pager payload: "channel" for v0.8.0 and "circle" for older firmware; the next friend message clears both in the twin', async (t) => {
  await activate(2);
  await mod('channel-post', { channelId: ch.id, text: 'Kanal' });
  await runDispatch(context());
  const sent = env.iot.sentTo('pager-o1').at(-1);
  assert.deepEqual(sent.channel, { tag: 'INFO', color: '#10AEFF', type: 'manual' });
  assert.deepEqual(sent.circle, { tag: 'INFO', color: '#10AEFF' });
  assert.deepEqual(env.iot.desired('pager-o1').lastMessage.channel, sent.channel);
  t.mock.timers.setTime(at(70));
  env.addMessage({ rowKey: `${at(70)}-f`, from: 'pager-o2', circleId: 'c-ooc', text: 'Freund' });
  await runDispatch(context());
  const last = env.iot.desired('pager-o1').lastMessage;
  assert.equal(last.text, 'Freund');
  assert.equal(last.channel, undefined, 'merged twin: the channel is gone');
  assert.equal(last.circle, undefined);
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
  await mod('channel-update', { channelId: ch.id, status: 'paused' });
  assert.equal((await publish(ch.id, { text: 'x' }, context())).circles[0].queued, false);
  assert.equal((await mod('channel-post', { channelId: ch.id, text: 'x' })).status, 409);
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

test('not important: a channel message within the protection of a friend message is dropped on the pager', async (t) => {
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

test('important: the channel message goes through a friend message\'s protection and protects 30 minutes itself', async (t) => {
  await activate(5);
  subscribe(['pager-o1', 'pager-o2'], true);
  env.addMessage({ rowKey: `${T10 - 1000}-f`, from: 'pager-x', circleId: 'c-ooc', text: 'Freund 1' });
  await runDispatch(context());
  t.mock.timers.setTime(at(5));
  await publish(ch.id, { text: 'Kanal 1' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Freund 1', 'Kanal 1'], 'same rank as the circle');
  assert.ok(env.t('Devices').get('device', 'pager-o1').shownUntil.startsWith('2026-12-06T09:35'), 'protects 30 minutes');
  // An unimportant channel can't take the display within it
  const other = await another('Sport', 3, { tag: 'SPO' });
  subscribe(['pager-o1'], false, other.id);
  t.mock.timers.setTime(at(10));
  await publish(other.id, { text: 'Tor!' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Freund 1', 'Kanal 1']);
});

test('important on one pager only: the other drops it', async (t) => {
  await activate(5);
  subscribe(['pager-o1'], true);
  env.addMessage({ rowKey: `${T10 - 1000}-f`, from: 'pager-x', circleId: 'c-ooc', text: 'Freund' });
  await runDispatch(context());
  t.mock.timers.setTime(at(5));
  await publish(ch.id, { text: 'Kanal' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Freund', 'Kanal']);
  assert.deepEqual(env.iot.sentTo('pager-o2').map((p) => p.text), ['Freund']);
});

// ---------- Subscriptions (Patch 78) ----------

test('opt-in: a pager without a subscription gets nothing, recipients count subscribers only', async () => {
  env.addDevice('pager-o3', { circleId: 'c-ooc', connected: true });
  await activate(5);
  await publish(ch.id, { text: 'Kanal' }, context());
  await runDispatch(context());
  assert.equal(env.iot.sentTo('pager-o3').length, 0);
  assert.equal(env.iot.sentTo('pager-o1').length, 1);
  const msg = env.t('Messages').all().find((m) => m.source === 'channel');
  assert.equal(msg.recipients, 2);
  assert.equal(msg.status, 'sent', 'still in the history');
});

test('a run that served only non-subscribers does not hold the channel message back', async () => {
  env.addDevice('pager-o3', { circleId: 'c-ooc', connected: true });
  for (const id of ['pager-o1', 'pager-o2']) env.t('Devices').put({ ...env.t('Devices').get('device', id), channelSubs: '' });
  subscribe(['pager-o3']);
  await activate(5);
  // o1 reads along in Zwei and is served by its message in this run; only o3 subscribed
  env.t('Memberships').put({ partitionKey: 'c-two', rowKey: 'pager-o1', role: 'listen' });
  require(src('lib/memberships')).clearCache?.();
  env.addMessage({ rowKey: `${T10 - 1000}-z`, from: 'pager-t1', circleId: 'c-two', text: 'Zwei' });
  await publish(ch.id, { text: 'Kanal' }, context());
  await runDispatch(context());
  assert.deepEqual(env.iot.sentTo('pager-o1').map((p) => p.text), ['Zwei']);
  assert.deepEqual(env.iot.sentTo('pager-o3').map((p) => p.text), ['Kanal']);
});

test('settings: subscribe, important, unsubscribe; only active channels, never guests', async () => {
  await activate(5);
  const other = await another('Andere', 0, {}, 'c-two');
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.4' } }), context());
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };
  const set = (body) => handlers.get('settings')(request({ body, headers }), context());
  const status = async () => (await handlers.get('status')(request({ body: { details: true }, headers }), context())).jsonBody;

  let st = await status();
  assert.deepEqual(st.channels.map((c) => [c.name, c.subscribed, c.important]), [['Hinweise', false, false]], 'opt-in');
  let res = await set({ channels: { [ch.id]: { subscribed: true, important: true } } });
  assert.deepEqual(res.jsonBody.channels.map((c) => [c.subscribed, c.important]), [[true, true]]);
  assert.deepEqual(JSON.parse(env.t('Devices').get('device', dev.deviceId).channelSubs), { [ch.id]: { important: true } });
  await set({ channels: { [ch.id]: { subscribed: true, important: false } } });
  assert.equal((await status()).channels[0].important, false);
  await set({ channels: { [ch.id]: { subscribed: false, important: true } } });
  assert.deepEqual(JSON.parse(env.t('Devices').get('device', dev.deviceId).channelSubs), {}, 'important counts only while subscribed');

  assert.equal((await set({ channels: { [other.id]: { subscribed: true } } })).status, 400, 'not granted');
  assert.equal((await set({ channels: { [ch.id]: { subscribed: 'ja' } } })).status, 400);
  assert.equal((await set({})).status, 400);
  assert.equal((await set({ priority: 'channel' })).jsonBody.ok, true, 'Home Assistant 0.3.0: accepted, no effect');

  // Turned off by the moderator: gone from the list, the choice kept for later
  await set({ channels: { [ch.id]: { subscribed: true, important: true } } });
  await mod('channel-set', { channelId: ch.id, perDay: 0 });
  st = await status();
  assert.deepEqual(st.channels, []);
  assert.equal(st.channelsActive, false);
  assert.equal((await set({ channels: { [ch.id]: { subscribed: true } } })).status, 400);
  await mod('channel-set', { channelId: ch.id, perDay: 2 });
  assert.equal((await status()).channels[0].important, true, 'back with the old choice');

  // Guests have no settings
  env.addDevice('guest-aaaaaa', { circleId: 'c-ooc', type: 'guest' });
  const g = await handlers.get('settings')(request({ body: { device: 'guest-aaaaaa', token: 'x'.repeat(16), channels: { [ch.id]: { subscribed: true } } } }), context());
  assert.ok(g.status >= 400);
});

// ---------- App, history, settings ----------

test('app: latest shows the channel message with the channel, and keeps the friend message on top within its protection', async (t) => {
  await activate(5);
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.1' } }), context());
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };
  const latest = async () => (await handlers.get('device-latest')(request({ method: 'GET', headers, query: { after: '2026-12-01T00:00:00Z' } }), context())).jsonBody;
  subscribe([dev.deviceId]);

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
  assert.equal(l.message.text, 'Freund', 'not important: the friend message stays on top for 30 minutes');
  assert.deepEqual(l.items.map((i) => i.text), ['Kanal 1', 'Freund', 'Kanal 2'], 'the list has everything');

  // Like on the pager, where the channel message was dropped: the friend message stays the latest
  t.mock.timers.setTime(at(120));
  l = await latest();
  assert.equal(l.message.text, 'Freund');
});

test('app: latest and items only show subscribed channels; an important one stays on top like a circle message', async (t) => {
  await activate(5);
  const sport = await another('Sport', 3, { tag: 'SPO' });
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.5' } }), context());
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };
  const latest = async () => (await handlers.get('device-latest')(request({ method: 'GET', headers, query: { after: '2026-12-01T00:00:00Z' } }), context())).jsonBody;
  subscribe([dev.deviceId], true);   // Hinweise important, Sport not subscribed

  t.mock.timers.setTime(at(1));
  await publish(ch.id, { text: 'Hinweis' }, context());
  await runDispatch(context());
  t.mock.timers.setTime(at(70));
  await publish(sport.id, { text: 'Tor!' }, context());
  await runDispatch(context());
  let l = await latest();
  assert.equal(l.message.text, 'Hinweis', 'Sport not subscribed');
  assert.deepEqual(l.items.map((i) => i.text), ['Hinweis']);

  subscribe([dev.deviceId], false, sport.id);
  l = await latest();
  assert.equal(l.message.text, 'Tor!');
  assert.deepEqual(l.items.map((i) => i.text), ['Hinweis', 'Tor!']);

  // An important channel message keeps an unimportant newer one below it within its protection
  t.mock.timers.setTime(at(140));
  await publish(ch.id, { text: 'Wichtig' }, context());
  await runDispatch(context());
  t.mock.timers.setTime(at(150));
  await publish(sport.id, { text: 'Noch ein Tor' }, context());
  await runDispatch(context());
  assert.equal((await latest()).message.text, 'Wichtig');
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
  assert.deepEqual(ov.channels.map((c) => [c.name, c.perDay, c.maxPerDay, c.sentToday, c.subscribers]), [['Hinweise', 2, 10, 1, 2]]);
});

test('status: the channels once the circle gets channel messages', async () => {
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await handlers.get('claim')(request({ body: { pin, type: 'app' }, headers: { 'x-forwarded-for': '1.1.1.3' } }), context());
  const status = async () => (await handlers.get('status')(request({ body: { details: true }, headers: { authorization: `Bearer ${dev.deviceId}:${dev.token}` } }), context())).jsonBody;
  assert.equal((await status()).channelsActive, false);
  await activate(1);
  assert.equal((await status()).channelsActive, true);
  assert.deepEqual((await status()).channels, [{ id: ch.id, name: 'Hinweise', tag: 'INFO', color: '#10AEFF', type: 'manual', subscribed: false, important: false }]);
  assert.equal((await status()).settings.priority, undefined, 'the old choice is gone');
});

test('deleting a channel, deleting a circle removes its channels and pointers', async () => {
  await activate(2);
  assert.equal((await mod('channel-delete', { channelId: ch.id })).jsonBody.ok, true);
  assert.equal(await channels.getChannel(ch.id), null);
  const other = await another('B', 2, {}, 'c-two');
  await env.t('Devices').deleteEntity('device', 'pager-t1');
  const state = env.t('State');
  for (const rk of [`latest-ch-c-two-${other.id}`, 'latest-ch-c-two', `latest-ch-c-two2-${other.id}`]) state.put({ partitionKey: 'state', rowKey: rk, sentAt: 'x' });
  assert.equal((await op('circle-delete', { circleId: 'c-two' })).jsonBody.ok, true);
  assert.equal(await channels.getChannel(other.id), null);
  assert.deepEqual(state.all().filter((r) => r.rowKey.startsWith('latest-ch-')).map((r) => r.rowKey), [`latest-ch-c-two2-${other.id}`], 'pointers gone, not another circle\'s');
});
