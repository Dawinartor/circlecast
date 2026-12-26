// Patch 92: the pager's send page receives (tab "Pager", notifications) and the app's "@"
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { sendToken } = require(src('lib/rules'));
const auth = require(src('lib/auth'));
const delivery = require(src('lib/delivery'));
const push = require(src('lib/push'));
const handlers = loadFunctions('functions/device.js', 'functions/send.js', 'functions/assets.js');

const NOON = Date.parse('2026-12-06T11:00:00Z');
const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } };
let env;
let sent;
const original = { send: push.send, configured: push.configured, publicKey: push.publicKey };
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75' });
  env.addDevice('pager-a1', { circleId: 'c-ooc', connected: true });
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true, push: JSON.stringify(SUB) });
  sent = [];
  push.configured = () => true;
  push.publicKey = () => 'PUBLIC';
  push.send = async (sub, payload) => { sent.push(payload); return 'ok'; };
});
afterEach(() => Object.assign(push, original));

const token = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const header = (id, tok = token(id)) => ({ authorization: `Bearer ${id}:${tok}` });
const call = (name, opts) => handlers.get(name)(request(opts), context());
const row = (id) => env.t('Devices').get('device', id);

// ---------- send token in the header ----------
test('a pager\'s send token works in the header; a wrong one, a guest or a stranger does not', async () => {
  const ok = await auth.authenticateDevice(request({ headers: header('pager-a1') }), {});
  assert.equal(ok.deviceId, 'pager-a1');
  assert.equal(ok.sender.type, 'pager');
  assert.equal(await auth.authenticateDevice(request({ headers: header('pager-a1', token('pager-b1')) }), {}), null);
  assert.equal(await auth.authenticateDevice(request({ headers: header('pager-zz', 'A'.repeat(16)) }), {}), null);
});

test('latest: the pager\'s send page gets its circle\'s newest message, marked as its own', async () => {
  env.addMessage({ rowKey: `${NOON - 5000}-a`, from: 'pager-a1', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T10:00:00Z', text: 'Von mir' });
  await require(src('lib/latest')).saveLatest('c-ooc', { rowKey: `${NOON - 5000}-a`, text: 'Von mir', from: 'pager-a1' }, context());
  const res = await call('device-latest', { method: 'GET', headers: header('pager-a1') });
  assert.equal(res.status ?? 200, 200);
  assert.equal(res.jsonBody.message.text, 'Von mir');
  assert.equal(res.jsonBody.message.own, true);
  const other = await call('device-latest', { method: 'GET', headers: header('pager-b1') });
  assert.equal(other.jsonBody.message.own, false);
  assert.equal((await call('device-latest', { method: 'GET', headers: header('pager-a1', 'x'.repeat(16)) })).status, 401);
});

test('leave and iot stay closed for pagers', async () => {
  assert.equal((await call('device-leave', { headers: header('pager-a1') })).status, 401);
  assert.equal((await call('device-iot', { headers: header('pager-a1') })).status, 401);
  assert.ok(row('pager-a1'), 'still there');
});

// ---------- push subscription of the send page ----------
test('push: a pager\'s send page subscribes and unsubscribes', async () => {
  assert.equal((await call('device-push', { method: 'GET', headers: header('pager-a1') })).jsonBody.publicKey, 'PUBLIC');
  assert.equal((await call('device-push', { body: { subscription: SUB }, headers: header('pager-a1') })).jsonBody.ok, true);
  assert.deepEqual(JSON.parse(row('pager-a1').push), SUB);
  const bad = await call('device-push', { body: { subscription: { ...SUB, endpoint: 'https://evil.example/x123456' } }, headers: header('pager-a1') });
  assert.equal(bad.status, 400);
  await call('device-push', { method: 'DELETE', headers: header('pager-a1') });
  assert.equal(row('pager-a1').push, '');
  assert.equal((await call('device-push', { method: 'GET', headers: header('pager-a1', 'x'.repeat(16)) })).status, 401);
});

// ---------- delivery: a push to pagers with a subscription that got it ----------
test('a circle message: push only to the pager with a subscription, the pager still counts once', async () => {
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-a1', circleId: 'c-ooc', text: 'Hallo' }, context());
  assert.equal(res.delivered, 2);
  assert.equal(res.recipients, 2, 'the push is not an extra recipient');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'message');
  assert.equal(sent[0].text, 'Hallo');
  assert.equal(sent[0].own, false);
});

test('a pager that holds the message back gets no push now, but when dispatch delivers it later', async () => {
  const devices = env.t('Devices');
  devices.put({ ...row('pager-b1'), shownRank: 4, shownUntil: new Date(NOON + 60 * 60_000).toISOString() });
  env.addMessage({ rowKey: '1000-h', from: 'pager-a1', circleId: 'c-ooc', status: 'sent', sentAt: new Date(NOON).toISOString(), text: 'Später' });
  const res = await delivery.sendCircleMessage({ rowKey: '1000-h', from: 'pager-a1', circleId: 'c-ooc', text: 'Später' }, context());
  assert.equal(res.held, 1);
  assert.equal(sent.length, 0);
  const ok = await delivery.deliverHeld(row('pager-b1'), { circleId: 'c-ooc', rowKey: '1000-h', rank: 2 }, context());
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'Später');
});

test('an announcement with app payload: a push to the pager too', async () => {
  await delivery.deliverToAll(() => JSON.stringify({ id: 'x', text: 'Achtung' }), context(), {
    circleId: 'c-ooc', expiresInMs: 180_000, appPayload: { type: 'announce', id: 'x', text: 'Achtung', until: 'later' },
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'announce');
});

test('no push without the VAPID keys, nothing breaks', async () => {
  push.configured = () => false;
  const res = await delivery.sendCircleMessage({ rowKey: '1000-n', from: 'pager-a1', circleId: 'c-ooc', text: 'Still' }, context());
  assert.equal(res.delivered, 2);
  assert.equal(sent.length, 0);
});

// ---------- pages ----------
test('the service worker may cover /api/ and the pages load the shared modules', async () => {
  const sw = await handlers.get('assets')({ ...request({ method: 'GET' }), params: { file: 'pager-sw.js' } });
  assert.equal(sw.headers['Service-Worker-Allowed'], '/api/');
  const other = await handlers.get('assets')({ ...request({ method: 'GET' }), params: { file: 'pager-display.js' } });
  assert.equal(other.headers['Service-Worker-Allowed'], undefined);

  const page = fs.readFileSync(src('functions/page.js'), 'utf8');
  for (const f of ['target-picker.js', 'pager-display.js']) assert.match(page, new RegExp('/api/assets/' + f.replace('.', '\\.')));
  assert.match(page, /data-tab="pager"/);
  assert.match(page, /register\('\/api\/assets\/pager-sw\.js', \{ scope: '\/api\/' \}\)/);
  const start = fs.readFileSync(src('web/app/start.html'), 'utf8');
  for (const f of ['send-choice.js', 'target-picker.js', 'pager-display.js']) assert.match(start, new RegExp('/api/assets/' + f.replace('.', '\\.')));
  assert.match(start, /id="targetChips"/);
  const appSw = fs.readFileSync(src('web/app/sw.js'), 'utf8');
  for (const f of ['send-choice.js?v=5', 'target-picker.js?v=3', 'composer.js?v=1', 'pager-display.js?v=2']) assert.ok(appSw.includes('/api/assets/' + f), f);
});

test('standby texts like the firmware', () => {
  global.self = global;
  require(src('web/shared/pager-display.js'));
  const D = global.PagerDisplay;
  const t = { year: 2026, month: 12, day: 24, wday: 4, hour: 14, minute: 5, second: 30 };
  assert.equal(D.clockText(t, '24h'), '14:05');
  assert.equal(D.clockText(t, '24h-seconds'), '14:05:30');
  assert.equal(D.clockText(t, '12h'), '2:05 PM');
  assert.equal(D.clockText({ ...t, hour: 0 }, '12h'), '12:05 AM');
  assert.equal(D.dateText(t, 'short'), '24.12.');
  assert.equal(D.dateText(t, 'weekday'), 'Do, 24. Dez.');
  assert.equal(D.dateText(t, 'full'), '24.12.2026');
  assert.equal(D.isQuiet({ quietFrom: 22, quietUntil: 6 }, new Date('2026-12-06T23:30:00Z')), true, '00:30 Berlin');
  assert.equal(D.isQuiet({ quietFrom: 22, quietUntil: 6 }, new Date('2026-12-06T11:00:00Z')), false);
  assert.equal(D.isQuiet({ quietFrom: 7, quietUntil: 7 }), false, 'switched off');
});
