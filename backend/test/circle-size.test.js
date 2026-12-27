// Patch 126: a circle has at most 12 devices that may write in it (lib/circle-size.js)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const handlers = loadFunctions('functions/claim.js', 'functions/device-circles.js', 'functions/pairing.js');
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle } = require(src('lib/circles'));
const { clearCache, setMember } = require(src('lib/memberships'));
const { createPin } = require(src('lib/pins'));
const { hashToken } = require(src('lib/auth'));
const { MAX_DEVICES, isFull } = require(src('lib/circle-size'));

const TOKEN = 'T'.repeat(43);
const FULL = /^Dieser Circle ist voll, mehr als 12 Geräte gehen nicht\.$/;
let env;
beforeEach(() => {
  env = setup();
  clearCache();
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', join: true });
  env.addCircle('c-a', { name: 'Kaffee', appsAllowed: true, joinAllowed: true });
  env.addCircle('c-b', { name: 'Tee', appsAllowed: true, joinAllowed: true });
});
const fill = (n) => { for (let i = 0; i < n; i++) env.addDevice(`${['pager', 'app', 'ha'][i % 3]}-a${i}`, { circleId: 'c-a', type: ['pager', 'app', 'ha'][i % 3] }); };
const act = async (name, body = {}, role = 'moderator') => ACTIONS[name]({ circle: await getCircle('c-a', { fresh: true }), body, context: context(), role });

test('pager, app and Home Assistant count alike, guests and who only reads along do not', async () => {
  fill(11);
  env.addDevice('guest-1', { circleId: 'c-a', type: 'guest' });
  const reader = env.addDevice('app-r', { circleId: 'c-b', type: 'app' });
  await setMember(reader, 'c-a', false);
  assert.equal(await isFull('c-a'), false);
  await setMember(reader, 'c-a', true);   // now it writes here: number 12
  assert.equal(await isFull('c-a'), true);
  assert.equal(await isFull('c-a', { deviceId: 'app-r' }), false, 'who is in it already is not new');
  assert.equal(MAX_DEVICES, 12);
});

test('a full circle takes no new device, the PIN still works once there is room', async () => {
  fill(11);
  const { pin } = await createPin('c-a');
  env.addDevice('pager-last', { circleId: 'c-a' });
  const claim = () => handlers.get('claim')(request({ body: { pin, type: 'app' } }), context());
  const res = await claim();
  assert.equal(res.status, 403);
  assert.match(res.jsonBody.error, FULL);
  await env.t('Devices').deleteEntity('device', 'pager-last');
  assert.ok((await claim()).jsonBody.token);
});

test('no PIN for a new device or to write, but one to read along', async () => {
  fill(12);
  for (const body of [{}, { join: true, write: true }]) {
    const res = await act('pairing', body);
    assert.equal(res.status, 409);
    assert.match(res.jsonBody.error, FULL);
  }
  const { pin } = (await act('pairing', { join: true, write: false })).jsonBody;
  assert.equal((await act('pairing-kind', { pin, join: true, write: true })).status, 409);
  assert.equal((await handlers.get('pairing')(request({ body: { circleId: 'c-a' } }), context())).status, 409);
  assert.equal((await act('overview')).jsonBody.full, true);

  env.addDevice('app-b1c2d3', { circleId: 'c-b', type: 'app', tokenHash: hashToken(TOKEN) });
  const join = (p) => handlers.get('device-join')(request({ headers: { authorization: `Bearer app-b1c2d3:${TOKEN}` }, body: { pin: p, confirm: true } }), context());
  const open = await createPin('c-a', { join: true, write: true });
  assert.match((await join(open.pin)).jsonBody.error, FULL);
  assert.equal((await join(pin)).jsonBody.ok, true);
  const more = await act('member-set', { deviceId: 'app-b1c2d3', write: true });
  assert.equal(more.status, 409, 'reading along does not turn into writing');
});

test('the operator can not move one in or let one more write, who is in it stays', async () => {
  fill(13);   // from before the limit
  env.addDevice('pager-b', { circleId: 'c-b' });
  const update = (body) => OPERATOR_ACTIONS['device-update']({ body, context: context() });
  assert.match((await update({ deviceId: 'pager-b', circleId: 'c-a' })).jsonBody.error, FULL);
  assert.equal((await update({ deviceId: 'pager-b', write: ['c-a'] })).jsonBody.error, '„Kaffee“ ist voll, mehr als 12 Geräte gehen nicht.');
  assert.equal(env.t('Devices').get('device', 'pager-b').circleId, 'c-b');
  assert.equal((await update({ deviceId: 'pager-b', listen: ['c-a'] })).jsonBody.ok, true);
  assert.equal((await act('overview')).jsonBody.devices.length, 13);
});
