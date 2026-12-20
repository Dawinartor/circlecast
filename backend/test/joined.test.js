// "Im Circle seit" (Patch 80): the same date for pager, app and Home Assistant
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const ms = require(src('lib/memberships'));
const { joinedAtOf } = require(src('lib/joined'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { createPin } = require(src('lib/pins'));
const { hashToken, newToken } = require(src('lib/auth'));
const handlers = loadFunctions('functions/claim.js', 'functions/send.js', 'functions/device.js');

const NOON = Date.parse('2026-12-06T11:00:00Z');
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  ms.clearCache();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75', appsAllowed: true, createdAt: '2026-12-01' });
  env.addCircle('c-test', { name: 'Test', tag: 'TST', color: '#EF9F27', appsAllowed: true, createdAt: '2026-12-02' });
});

const device = (id) => env.t('Devices').get('device', id);
const claim = (body) => handlers.get('claim')(request({ body, headers: { 'x-forwarded-for': '1.2.3.4' } }), context());
const move = (deviceId, circleId) => OPERATOR_ACTIONS['device-update']({ body: { deviceId, circleId }, context: context() });

function tokenDevice(id, type, circleId, fields = {}) {
  const token = newToken();
  env.addDevice(id, { type, circleId, tokenHash: hashToken(token), ...fields });
  return { authorization: `Bearer ${id}:${token}` };
}
const status = async (headers) => (await handlers.get('status')(request({ headers, body: { details: true } }), context())).jsonBody;

test('joinedAtOf: joinedAt, else the welcome of the last move, else pairing, else the row', () => {
  assert.equal(joinedAtOf({ joinedAt: 'J', welcomeAt: 'W', createdAt: 'C', timestamp: 'T' }), 'J');
  assert.equal(joinedAtOf({ welcomeAt: 'W', createdAt: 'C' }), 'W');
  assert.equal(joinedAtOf({ welcomeAt: '', createdAt: 'C' }), 'C', 'moved without a welcome text: pairing time');
  assert.equal(joinedAtOf({ timestamp: 'T' }), 'T');
  assert.equal(joinedAtOf({}), null);
  assert.equal(joinedAtOf(null), null);
});

test('claim writes joinedAt for pagers, apps and Home Assistant', async () => {
  for (const type of ['pager', 'app', 'ha']) {
    const { pin } = await createPin('c-ooc');
    const res = await claim({ pin, type });
    assert.equal(device(res.jsonBody.deviceId).joinedAt, new Date(NOON).toISOString(), type);
  }
});

test('a move into another home circle sets it again', async (t) => {
  tokenDevice('app-mv0001', 'app', 'c-ooc', { joinedAt: '2026-12-01T10:00:00.000Z' });
  t.mock.timers.setTime(NOON + 86_400_000);
  assert.equal((await move('app-mv0001', 'c-test')).status ?? 200, 200);
  assert.equal(device('app-mv0001').joinedAt, new Date(NOON + 86_400_000).toISOString());
});

test('status: the app gets joinedAt and the circles it reads along in, each with its date', async (t) => {
  const headers = tokenDevice('app-st0001', 'app', 'c-ooc', { joinedAt: '2026-12-05T09:00:00.000Z' });
  await ms.setListen(device('app-st0001'), ['c-test']);
  t.mock.timers.setTime(NOON + 60_000);
  await ms.setListen(device('app-st0001'), ['c-test', 'inner']);
  const d = (await status(headers)).device;
  assert.equal(d.joinedAt, '2026-12-05T09:00:00.000Z');
  assert.equal(d.pairedAt, d.joinedAt, 'the old name stays for apps not yet updated');
  assert.equal(d.circle, 'Only One Coffee');
  assert.deepEqual(d.listens.map((c) => [c.id, c.tag, c.since]), [
    ['c-test', 'TST', new Date(NOON).toISOString()],
    ['inner', d.listens[1].tag, new Date(NOON + 60_000).toISOString()],
  ]);
});

test('status: "*" is one entry "Alle Circles"; Home Assistant gets the same', async () => {
  const headers = tokenDevice('ha-st0002', 'ha', 'c-ooc', { createdAt: '2026-12-03T08:00:00.000Z' });
  await ms.setListen(device('ha-st0002'), '*');
  const d = (await status(headers)).device;
  assert.equal(d.joinedAt, '2026-12-03T08:00:00.000Z', 'row from before Patch 80: pairing time');
  assert.deepEqual(d.listens, [{ id: '*', name: 'Alle Circles', tag: '', color: '', since: new Date(NOON).toISOString() }]);
});

test('status: the old allCircles flag shows as "Alle Circles" without a date', async () => {
  const headers = tokenDevice('app-st0003', 'app', 'c-ooc', { allCircles: true });
  const d = (await status(headers)).device;
  assert.deepEqual(d.listens, [{ id: '*', name: 'Alle Circles', tag: '', color: '', since: null }]);
});
