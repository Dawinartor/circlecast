// Patch 80: Home Assistant linked to IoT Hub, a nudge in its twin instead of asking every minute
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const delivery = require(src('lib/delivery'));
const channels = require(src('lib/channels'));
const iotBudget = require(src('lib/iot-budget'));
const { removeDevice } = require(src('lib/devices'));
const { listCircles, getCircle } = require(src('lib/circles'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { createPin } = require(src('lib/pins'));
const handlers = loadFunctions('functions/claim.js', 'functions/device.js', 'functions/manage.js');

const call = (name, opts = {}) => handlers.get(name)({ ...request(opts), url: 'https://cc.test/api/x', params: opts.params ?? {} }, context());
const bearer = (dev) => ({ authorization: `Bearer ${dev.deviceId}:${dev.token}` });

let env;
let ha;
let app;
beforeEach(async () => {
  env = setup();
  delete process.env.TWIN_ONLY;
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75', appsAllowed: true, channelsAllowed: true });
  env.addCircle('c-two', { name: 'Zwei', appsAllowed: true });
  env.addDevice('pager-o1', { circleId: 'c-ooc', connected: true, firmware: 'v0.8.0' });
  ha = (await call('claim', { body: { pin: (await createPin('c-ooc')).pin, type: 'ha' }, headers: { 'x-forwarded-for': '1.2.3.4' } })).jsonBody;
  app = (await call('claim', { body: { pin: (await createPin('c-ooc')).pin, type: 'app' }, headers: { 'x-forwarded-for': '1.2.3.4' } })).jsonBody;
});

const link = (dev) => call('device-iot', { method: 'POST', headers: bearer(dev) });
const nudge = (deviceId) => env.iot.desired(deviceId)?.nudge;

// ---------- Linking ----------

test('device/iot: Home Assistant gets its own identity once, the key every time', async () => {
  assert.equal(env.iot.desired(ha.deviceId), undefined, 'claim alone creates nothing in IoT Hub');
  const first = await link(ha);
  assert.equal(first.jsonBody.host, process.env.IOTHUB_HOST);
  assert.equal(first.jsonBody.deviceId, ha.deviceId);
  assert.ok(first.jsonBody.key);
  assert.equal(env.t('Devices').get('device', ha.deviceId).iot, true);
  assert.match(nudge(ha.deviceId), /-link$/);
  const again = await link(ha);
  assert.equal(again.jsonBody.key, first.jsonBody.key);
});

test('device/iot: not for the app, not without a valid token', async () => {
  assert.equal((await link(app)).status, 400);
  assert.equal((await link({ deviceId: ha.deviceId, token: 'x'.repeat(43) })).status, 401);
});

// ---------- Nudges ----------

test('a circle message nudges linked Home Assistant and counts it; not linked: nothing', async () => {
  const before = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-o1', circleId: 'c-ooc', text: 'Kaffee?' }, context());
  assert.deepEqual({ delivered: before.delivered, recipients: before.recipients }, { delivered: 1, recipients: 2 }, 'pager and app (no push set up here)');
  await link(ha);
  const linked = nudge(ha.deviceId);
  const res = await delivery.sendCircleMessage({ rowKey: '2000-b', from: 'pager-o1', circleId: 'c-ooc', text: 'Jetzt?' }, context());
  assert.notEqual(nudge(ha.deviceId), linked);
  assert.deepEqual({ delivered: res.delivered, recipients: res.recipients }, { delivered: 2, recipients: 3 });
  assert.equal(env.t('State').get('state', 'latest-c-ooc').messageKey, '2000-b', 'the newest message is kept before the nudge');
});

test('Home Assistant reading along gets the nudge too, without counting', async () => {
  await link(ha);
  const listen = await OPERATOR_ACTIONS['device-update']({ body: { deviceId: ha.deviceId, listen: ['c-two'] }, context: context() });
  assert.equal(listen.jsonBody.ok, true);
  const linked = nudge(ha.deviceId);
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'x', circleId: 'c-two', text: 'Hallo' }, context());
  assert.notEqual(nudge(ha.deviceId), linked);
  assert.equal(res.recipients, 0);
});

test('an announcement is kept for the devices before Home Assistant is nudged', async () => {
  await link(ha);
  const linked = nudge(ha.deviceId);
  const circle = await getCircle('c-ooc', { fresh: true });
  const res = await ACTIONS.instant({ circle, body: { text: 'Gleich geht es los' }, query: new URLSearchParams(), context: context(), role: 'moderator' });
  assert.equal(res.jsonBody.ok, true);
  assert.notEqual(nudge(ha.deviceId), linked);
  assert.equal(env.t('State').get('state', 'announce-c-ooc').text, 'Gleich geht es los');
  const latest = await call('device-latest', { method: 'GET', headers: bearer(ha) });
  assert.equal(latest.jsonBody.announce.text, 'Gleich geht es los');
});

test('a channel message nudges only Home Assistant that subscribed', async () => {
  await link(ha);
  const ch = (await channels.createChannel('c-ooc', { name: 'Hinweise', tag: 'INFO' })).channel;
  const msg = { rowKey: '1000-c', circleId: 'c-ooc', text: 'Info', source: 'channel', channelId: ch.id };
  const linked = nudge(ha.deviceId);
  await delivery.sendChannelMessage(msg, ch, context());
  assert.equal(nudge(ha.deviceId), linked, 'not subscribed');
  const row = env.t('Devices').get('device', ha.deviceId);
  env.t('Devices').put({ ...row, channelSubs: JSON.stringify({ [ch.id]: { important: false } }) });
  const res = await delivery.sendChannelMessage({ ...msg, rowKey: '2000-c' }, ch, context());
  assert.notEqual(nudge(ha.deviceId), linked);
  assert.equal(res.delivered, 1);
});

test('moving Home Assistant to another circle nudges it', async () => {
  await link(ha);
  const linked = nudge(ha.deviceId);
  const res = await OPERATOR_ACTIONS['device-update']({ body: { deviceId: ha.deviceId, circleId: 'c-two' }, context: context() });
  assert.equal(res.jsonBody.ok, true);
  assert.notEqual(nudge(ha.deviceId), linked);
});

// ---------- Removal, online state, budget ----------

test('removing Home Assistant deletes its identity; the token then answers 401', async () => {
  await link(ha);
  await removeDevice(ha.deviceId);
  assert.equal(env.iot.desired(ha.deviceId), undefined);
  assert.equal((await call('device-latest', { method: 'GET', headers: bearer(ha) })).status, 401);
});

test('linked Home Assistant: online state from IoT Hub, counted in the IoT estimate like a pager', async () => {
  const circles = await listCircles();
  const rows = () => env.t('Devices').all();
  const without = await iotBudget.estimateDaily({ circles, devices: rows(), grants: [] });
  await link(ha);
  env.iot.devices.get(ha.deviceId).connectionState = 'Connected';
  const withHa = await iotBudget.estimateDaily({ circles, devices: rows(), grants: [] });
  assert.ok(withHa > without);
  const view = await call('manage-operator', { method: 'GET' });
  assert.equal(view.jsonBody.devices.find((d) => d.deviceId === ha.deviceId).connected, true);
});
