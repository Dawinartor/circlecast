// Patch 81: nickname and icon of a device, only for the device lists of operator and moderator
const { setup, context, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));
const operator = require(src('lib/operator'));

let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee' });
  env.addCircle('c-two', { name: 'Zwei' });
  env.addDevice('pager-a1', { circleId: 'c-ooc' });
  env.addDevice('app-b2', { circleId: 'c-ooc', type: 'app' });
  env.addDevice('ha-c3', { circleId: 'c-ooc', type: 'ha' });
  env.addDevice('pager-t1', { circleId: 'c-two' });
});

async function act(name, body, circleId = 'c-ooc', role = 'moderator') {
  return ACTIONS[name]({ circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role });
}
const listed = async (circleId = 'c-ooc') => (await act('overview', {}, circleId)).jsonBody.devices;

test('default icons by type, no nickname', async () => {
  const d = Object.fromEntries((await listed()).map((x) => [x.deviceId, [x.icon, x.nickname]]));
  assert.deepEqual(d, { 'pager-a1': ['pager', ''], 'app-b2': ['phone', ''], 'ha-c3': ['ha', ''] });
});

test('the moderator sets nickname and icon, the operator sees them (and the other way round)', async () => {
  const res = await act('device-label', { deviceId: 'app-b2', nickname: '  Davids   Laptop ', icon: 'laptop' });
  assert.deepEqual(res.jsonBody, { ok: true, nickname: 'Davids Laptop', icon: 'laptop' });
  const op = (await operator.view({ query: null, context: context() })).jsonBody.devices.find((x) => x.deviceId === 'app-b2');
  assert.deepEqual([op.nickname, op.icon], ['Davids Laptop', 'laptop']);
  await act('device-label', { deviceId: 'pager-a1', nickname: 'Küche' }, 'c-ooc', 'operator');
  const mine = (await listed()).find((x) => x.deviceId === 'pager-a1');
  assert.deepEqual([mine.nickname, mine.icon], ['Küche', 'pager']);
  // "" removes the nickname, icon "" goes back to the default
  await act('device-label', { deviceId: 'app-b2', nickname: '', icon: '' });
  const back = (await listed()).find((x) => x.deviceId === 'app-b2');
  assert.deepEqual([back.nickname, back.icon], ['', 'phone']);
});

test('only devices of the own circle, valid values only', async () => {
  assert.equal((await act('device-label', { deviceId: 'pager-t1', nickname: 'X' })).status, 404);
  assert.equal((await act('device-label', { deviceId: 'pager-a1', nickname: 'x'.repeat(25) })).status, 400);
  assert.equal((await act('device-label', { deviceId: 'pager-a1', nickname: 'a\u0007b' })).status, 400);
  assert.equal((await act('device-label', { deviceId: 'pager-a1', icon: 'toaster' })).status, 400);
  assert.equal((await act('device-label', { deviceId: 'pager-a1' })).status, 400);
  assert.equal((await act('device-label', { deviceId: 'pager-a1', nickname: 'x'.repeat(24) })).jsonBody.ok, true);
});

test('the nickname goes nowhere else: not to the device, not into its status', async () => {
  await act('device-label', { deviceId: 'pager-a1', nickname: 'Küche', icon: 'tablet' });
  assert.equal(env.iot.twinUpdates.length, 0, 'nothing to the pager');
  const row = env.t('Devices').get('device', 'pager-a1');
  assert.deepEqual([row.nickname, row.icon], ['Küche', 'tablet']);
});
