const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createPin } = require(src('lib/pins'));
const { hashToken } = require(src('lib/auth'));
const handlers = loadFunctions('functions/claim.js', 'functions/device.js');
const claim = (body, ip = '1.2.3.4') => handlers.get('claim')(request({ body, headers: { 'x-forwarded-for': ip } }), context());

let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', appsAllowed: true });
});

test('a pager redeems a PIN once and is created in IoT Hub with its circle', async () => {
  const { pin, deviceId } = await createPin('c-ooc');
  const res = await claim({ pin, type: 'pager' });
  assert.equal(res.jsonBody.deviceId, deviceId);
  assert.match(res.jsonBody.connectionString, new RegExp(`DeviceId=${deviceId};SharedAccessKey=`));
  assert.equal(env.t('Devices').get('device', deviceId).circleId, 'c-ooc');
  assert.equal(env.iot.desired(deviceId).retentionDays, 14);
  assert.equal((await claim({ pin, type: 'pager' })).status, 403, 'only once');
});

test('pagers before v0.6.0 send no type', async () => {
  const { pin, deviceId } = await createPin('inner');
  assert.equal((await claim({ pin })).jsonBody.deviceId, deviceId);
});

test('app: token only as hash, and only where the circle allows apps', async () => {
  const { pin } = await createPin('c-ooc');
  const res = await claim({ pin, type: 'app' });
  assert.match(res.jsonBody.deviceId, /^app-/);
  const row = env.t('Devices').get('device', res.jsonBody.deviceId);
  assert.equal(row.tokenHash, hashToken(res.jsonBody.token));
  assert.ok(!JSON.stringify(row).includes(res.jsonBody.token));
  assert.ok(!env.iot.devices.has(res.jsonBody.deviceId), 'not in IoT Hub');

  const inner = await createPin('inner');
  assert.equal((await claim({ pin: inner.pin, type: 'ha' })).status, 403, 'inner has no apps');
});

test('wrong PINs: 403, then 429 after 10 from one address', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await claim({ pin: '000000' })).status, 403);
  assert.equal((await claim({ pin: '000000' })).status, 429);
  assert.equal((await claim({ pin: '000000' }, '5.6.7.8')).status, 403, 'another address is not blocked');
});

test('unknown device type is refused', async () => {
  const { pin } = await createPin('c-ooc');
  assert.equal((await claim({ pin, type: 'toaster' })).status, 400);
});

// ---------- /api/device/* ----------
async function appDevice(circleId = 'c-ooc') {
  const { pin } = await createPin(circleId);
  const { jsonBody } = await claim({ pin, type: 'app' });
  return { ...jsonBody, headers: { authorization: `Bearer ${jsonBody.deviceId}:${jsonBody.token}` } };
}
const latest = (headers) => handlers.get('device-latest')(request({ method: 'GET', headers }), context());

test('latest: newest sent message of the own circle, ETag and 304', async () => {
  const dev = await appDevice();
  env.addMessage({ rowKey: '1000-a', from: 'pager-x', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T10:00:00Z', text: 'alt' });
  env.addMessage({ rowKey: '2000-b', from: dev.deviceId, circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T11:00:00Z', text: 'neu' });
  env.addMessage({ rowKey: '3000-c', from: 'pager-y', status: 'sent', sentAt: '2026-12-06T12:00:00Z', text: 'anderer Circle' });
  env.addMessage({ rowKey: '4000-d', from: 'pager-x', circleId: 'c-ooc', status: 'queued', text: 'wartet' });
  const res = await latest(dev.headers);
  assert.deepEqual(res.jsonBody.message, { id: '2000-b', text: 'neu', own: true, at: '2026-12-06T11:00:00Z', source: 'member' });
  assert.equal(res.jsonBody.announce, null);
  const again = await latest({ ...dev.headers, 'if-none-match': res.headers.ETag });
  assert.equal(again.status, 304);
});

test('latest: a running announcement of the circle, gone once expired', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T11:00:00Z') });
  const dev = await appDevice();
  env.t('State').put({ partitionKey: 'state', rowKey: 'announce-c-ooc', id: 'x1', text: 'Achtung', until: '2026-12-06T11:03:00Z' });
  assert.equal((await latest(dev.headers)).jsonBody.announce.text, 'Achtung');
  t.mock.timers.setTime(Date.parse('2026-12-06T11:04:00Z'));
  assert.equal((await latest(dev.headers)).jsonBody.announce, null);
});

test('latest/leave: wrong token or removed device -> 401', async () => {
  const dev = await appDevice();
  assert.equal((await latest({ authorization: `Bearer ${dev.deviceId}:${'x'.repeat(43)}` })).status, 401);
  const leave = await handlers.get('device-leave')(request({ headers: dev.headers }), context());
  assert.equal(leave.jsonBody.ok, true);
  assert.equal((await latest(dev.headers)).status, 401);
});

test('push subscription: only allowed hosts are stored', async () => {
  const dev = await appDevice();
  const pushReq = (endpoint) => handlers.get('device-push')(request({
    headers: dev.headers, body: { subscription: { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } } },
  }), context());
  assert.equal((await pushReq('https://evil.example.com/abcdefghijk')).status, 400);
  assert.equal((await pushReq('https://fcm.googleapis.com/fcm/send/abc123')).jsonBody.ok, true);
  assert.match(env.t('Devices').get('device', dev.deviceId).push, /fcm\.googleapis\.com/);
});
