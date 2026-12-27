// Patch 115: devices of other circles join with a PIN of the moderator (functions/device-circles.js,
// lib/pins.js, lib/memberships.js, circle-admin.js)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { hashToken } = require(src('lib/auth'));
const memberships = require(src('lib/memberships'));
const { openPin } = require(src('lib/pins'));
const handlers = loadFunctions('functions/mod.js', 'functions/device-circles.js', 'functions/claim.js', 'functions/send.js');

const SECRET = 'M'.repeat(43);
const TOKEN = 't'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', join: true });
  env.addCircle('c-a', { name: 'Kaffee', modTokenHash: hashToken(SECRET), joinAllowed: true, appsAllowed: true, maxPerDay: 3 });
  env.addCircle('c-b', { name: 'Tee', appsAllowed: true, maxPerDay: 3 });
  env.addDevice('pager-aaa111', { circleId: 'c-a', connected: true, nickname: 'Lena' });
  app('app-mia001', { nickname: 'Mia' });
});
const app = (id, props) => env.addDevice(id, { circleId: 'c-b', type: 'app', tokenHash: hashToken(TOKEN), ...props });
const say = async (res) => ({ status: res.status ?? 200, body: JSON.parse(JSON.stringify(res.jsonBody ?? null)) });
async function mod(action, body = {}) {
  const req = request({ body, headers: { 'x-circle-token': 'c-a.' + SECRET } });
  req.params = { action };
  return say(await handlers.get('mod')(req, context()));
}
const device = async (name, body, id = 'app-mia001') => say(await handlers.get(name)(request({ body, headers: { authorization: `Bearer ${id}:${TOKEN}` } }), context()));
const pinFor = async (write) => (await mod('pairing', { join: true, write })).body.pin;
const roles = async (id = 'app-mia001') => Object.fromEntries((await memberships.allMemberships({ fresh: true })).filter((r) => r.deviceId === id).map((r) => [r.circleId, r.role]));

test('PIN: look first, then join; the home circle stays; the PIN works once', async () => {
  const pin = await pinFor(true);
  const look = await device('device-join', { pin });
  assert.equal(look.body.circle.name, 'Kaffee');
  assert.equal(look.body.write, true);
  assert.deepEqual(await roles(), {}, 'nothing yet');
  assert.equal((await device('device-join', { pin, confirm: true })).status, 200);
  assert.deepEqual(await roles(), { 'c-a': 'member' });
  assert.equal(env.t('Devices').get('device', 'app-mia001').circleId, 'c-b');
  const status = (await mod('pairing-status', { pin })).body;
  assert.deepEqual([status.used, status.joined, status.nickname], [true, true, 'Mia']);
  app('app-tom001', {});
  assert.equal((await device('device-join', { pin }, 'app-tom001')).status, 403);
  assert.equal((await mod('overview')).body.writers[0].nickname, 'Mia');
});

test('"Nur lesen": by name on the moderator page, may not send there', async () => {
  await device('device-join', { pin: await pinFor(false), confirm: true });
  const data = (await mod('overview')).body;
  assert.deepEqual([data.readers.map((d) => d.nickname), data.writers, data.listeners], [['Mia'], [], 0]);
  assert.doesNotMatch(JSON.stringify(data), /c-b|Tee/, 'not where it comes from');
  const { sendTargets } = require(src('lib/send-targets'));
  assert.deepEqual(await sendTargets({ ...env.t('Devices').get('device', 'app-mia001'), rowKey: 'app-mia001' }, { fresh: true }), ['c-b']);
});

test('a PIN is for a new device or for joining, never both', async () => {
  const claim = async (pin) => say(await handlers.get('claim')(request({ body: { pin, type: 'app' } }), context()));
  const pin = await pinFor(false);
  assert.equal((await claim(pin)).status, 400, 'nobody gets write rights with a PIN for reading');
  assert.equal((await mod('pairing-kind', { pin, join: false })).status, 200);
  assert.equal((await device('device-join', { pin })).status, 403);
  assert.equal((await claim(pin)).status, 200);
  assert.equal((await mod('pairing-kind', { pin, join: true, write: true })).status, 404, 'used up');
  const other = await pinFor(false);
  await mod('pairing-kind', { pin: other, join: true, write: true });
  assert.equal((await openPin(other)).write, true, 'changed while it is open');
});

test('at most 6 circles, each only once, never the own one', async () => {
  for (let i = 1; i <= 4; i++) { env.addCircle('c-x' + i, { name: 'X' + i }); await memberships.setMember({ rowKey: 'app-mia001' }, 'c-x' + i, false); }
  const pin = await pinFor(true);
  assert.equal((await device('device-join', { pin, confirm: true })).status, 200, 'the 5th besides its home');
  assert.match((await device('device-join', { pin: await pinFor(true) })).body.error, /schon/);
  await memberships.dropMember('app-mia001', 'c-a');
  env.addCircle('c-x5', { name: 'X5' }); await memberships.setMember({ rowKey: 'app-mia001' }, 'c-x5', false);
  assert.match((await device('device-join', { pin: await pinFor(true) })).body.error, /Mehr als 6 Circles/);
  app('app-home01', { circleId: 'c-a' });
  assert.match((await device('device-join', { pin: await pinFor(true) }, 'app-home01')).body.error, /schon/);
});

test('add-on off: no PIN, no joining, no new right to write; removing still works', async () => {
  const pin = await pinFor(true);
  await device('device-join', { pin: await pinFor(false), confirm: true });
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', join: false });
  require(src('lib/addons')).clearCache();
  app('app-tom001', {});
  assert.equal((await device('device-join', { pin, confirm: true }, 'app-tom001')).status, 403);
  assert.equal((await mod('pairing', { join: true, write: true })).status, 403);
  assert.equal((await mod('pairing', {})).status, 200, 'new devices as ever');
  assert.equal((await mod('member-set', { deviceId: 'app-mia001', write: true })).status, 403);
  assert.equal((await mod('member-remove', { deviceId: 'app-mia001' })).status, 200);
  assert.deepEqual(await roles(), {});
});

test('too many IoT Hub messages: a pager is refused, an app that only reads costs nothing', async () => {
  const budget = require(src('lib/iot-budget'));
  env.t('Circles').put({ ...env.t('Circles').get('circle', 'c-a'), maxPerDay: 50 });
  for (let i = 0; i < 90; i++) env.addDevice('pager-f' + String(i).padStart(5, '0'), { circleId: 'c-a' });
  const args = { circles: await require(src('lib/circles')).listCircles(), devices: [...env.t('Devices').rows.values()], grants: [] };
  assert.ok(await budget.estimateDaily({ ...args, memberships: [] }) > budget.LIMIT);
  const row = (deviceId, write) => memberships.withMember([], deviceId, 'c-a', write);
  env.addDevice('pager-new001', { circleId: 'c-b' });
  args.devices = [...env.t('Devices').rows.values()];
  assert.equal(await budget.tooMuch({ ...args, before: [], after: row('pager-new001', false) }), true);
  assert.equal(await budget.tooMuch({ ...args, before: [], after: row('app-mia001', false) }), false);
  assert.equal(await budget.tooMuch({ ...args, before: [], after: row('app-mia001', true) }), true, 'what it writes goes to every pager');
});

test('the moderator changes and ends it for the own circle only; waiting messages go', async () => {
  await device('device-join', { pin: await pinFor(true), confirm: true });
  await memberships.setMember({ rowKey: 'app-mia001' }, 'c-other', true);
  env.addMessage({ from: 'app-mia001', circleId: 'c-a', text: 'Eins' });
  env.addMessage({ from: 'app-mia001', circleId: 'c-b', text: 'Zu Hause' });
  assert.equal((await mod('member-set', { deviceId: 'app-mia001', write: false })).body.cancelled, 1);
  assert.deepEqual(await roles(), { 'c-a': 'listen', 'c-other': 'member' });
  assert.equal((await mod('member-remove', { deviceId: 'app-mia001' })).body.cancelled, 0, 'the one at home stays');
  assert.deepEqual(await roles(), { 'c-other': 'member' });
  assert.equal((await mod('member-remove', { deviceId: 'app-mia001' })).status, 404);
  assert.equal((await mod('member-set', { deviceId: 'pager-aaa111', write: false })).status, 404, 'not for own devices');
});

test('who the operator lets read along stays a number and out of reach', async () => {
  await memberships.setAccess({ ...env.t('Devices').get('device', 'app-mia001'), rowKey: 'app-mia001' }, { listen: ['c-a'] });
  const data = (await mod('overview')).body;
  assert.deepEqual([data.readers, data.listeners], [[], 1]);
  assert.equal((await mod('member-remove', { deviceId: 'app-mia001' })).status, 404);
});

test('leaving by itself: any circle but the home', async () => {
  await device('device-join', { pin: await pinFor(true), confirm: true });
  assert.equal((await device('device-leave-circle', { circleId: 'c-b' })).status, 400);
  assert.equal((await device('device-leave-circle', { circleId: 'c-a' })).status, 200);
  assert.equal((await device('device-leave-circle', { circleId: 'c-a' })).status, 404);
  assert.deepEqual(await roles(), {});
});

test('Home Assistant, guests and strangers can not join', async () => {
  env.addDevice('ha-aaa001', { circleId: 'c-b', type: 'ha', tokenHash: hashToken(TOKEN) });
  const pin = await pinFor(true);
  assert.equal((await device('device-join', { pin, confirm: true }, 'ha-aaa001')).status, 403);
  assert.equal((await device('device-join', { pin, confirm: true }, 'app-nobody')).status, 401);
});
