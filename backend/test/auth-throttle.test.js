const { setup, request, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const auth = require(src('lib/auth'));
const throttle = require(src('lib/throttle'));
const { sendToken } = require(src('lib/rules'));

let env;
beforeEach(() => { env = setup(); });

test('bearer header: device ID and token', () => {
  const token = 'a'.repeat(43);
  assert.deepEqual(auth.bearer(request({ headers: { authorization: `Bearer app-abc123:${token}` } })), { deviceId: 'app-abc123', token });
  assert.equal(auth.bearer(request({ headers: { authorization: 'Bearer nonsense' } })), null);
  assert.equal(auth.bearer(request()), null);
});

test('app/HA token: only the stored hash, wrong token or type refused', async () => {
  const token = auth.newToken();
  env.addDevice('app-abc123', { type: 'app', tokenHash: auth.hashToken(token) });
  env.addDevice('pager-xyz', { tokenHash: auth.hashToken(token) });
  assert.equal((await auth.verifyTokenDevice('app-abc123', token)).rowKey, 'app-abc123');
  assert.equal(await auth.verifyTokenDevice('app-abc123', auth.newToken()), null);
  assert.equal(await auth.verifyTokenDevice('pager-xyz', token), null, 'pagers use the send token');
  assert.equal(await auth.verifyTokenDevice('app-gone99', token), null);
});

test('pager send token from the device key', async () => {
  env.addDevice('pager-a1');
  const key = env.iot.devices.get('pager-a1').authentication.symmetricKey.primaryKey;
  const ok = await auth.authenticateDevice(request(), { device: 'pager-a1', token: sendToken(key) });
  assert.equal(ok.deviceId, 'pager-a1');
  assert.equal(ok.sender.type, 'pager');
  assert.equal(await auth.authenticateDevice(request(), { device: 'pager-a1', token: 'x'.repeat(16) }), null);
});

test('authenticateDevice notes lastSeen of app devices', async () => {
  const token = auth.newToken();
  env.addDevice('app-abc123', { type: 'app', tokenHash: auth.hashToken(token), lastSeen: '2026-01-01T00:00:00Z' });
  const res = await auth.authenticateDevice(request({ headers: { authorization: `Bearer app-abc123:${token}` } }));
  assert.equal(res.deviceId, 'app-abc123');
  assert.notEqual(env.t('Devices').get('device', 'app-abc123').lastSeen, '2026-01-01T00:00:00Z');
});

test('clientIp takes the last X-Forwarded-For entry, without port (Patch 71b)', () => {
  const ip = (xff) => throttle.clientIp(request({ headers: { 'x-forwarded-for': xff } }));
  assert.equal(ip('1.2.3.4:5678'), '1.2.3.4');
  assert.equal(ip('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(ip('6.6.6.6, 1.2.3.4:5678'), '1.2.3.4', 'a forged first entry is ignored');
  assert.equal(throttle.clientIp(request()), 'unknown');
});

test('blocked after 10 failures from one address; forging X-Forwarded-For does not help', async () => {
  const from = (forged) => request({ headers: { 'x-forwarded-for': `${forged}, 9.9.9.9:1000` } });
  for (let i = 0; i < throttle.MAX_PER_IP; i++) await throttle.fail('claim', from(`10.0.0.${i}`));
  assert.equal(await throttle.blocked('claim', from('10.0.0.99')), true);
  assert.equal(await throttle.blocked('claim', request({ headers: { 'x-forwarded-for': '8.8.8.8:1' } })), false, 'other caller still fine');
  assert.ok(env.t('Throttle').all().every((r) => !r.rowKey.includes('9.9.9.9')), 'IP only as hash');
});

test('the global cap blocks everybody', async () => {
  const minute = throttle.minuteOf();
  env.t('Throttle').put({ partitionKey: 'claim', rowKey: `${minute}-all`, fails: throttle.MAX_GLOBAL });
  assert.equal(await throttle.blocked('claim', request({ headers: { 'x-forwarded-for': '1.1.1.1' } })), true);
});
