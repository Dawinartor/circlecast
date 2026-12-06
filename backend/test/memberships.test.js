const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const ms = require(src('lib/memberships'));
const delivery = require(src('lib/delivery'));
const { runDispatch } = require(src('lib/dispatcher'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));
const { hashToken, newToken } = require(src('lib/auth'));
const handlers = loadFunctions('functions/device.js', 'functions/send.js');

const NOON = Date.parse('2026-12-06T11:00:00Z');
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  ms.clearCache();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75', createdAt: '2026-12-01' });
  env.addCircle('c-test', { name: 'Test', tag: 'TST', color: '#EF9F27', createdAt: '2026-12-02' });
  env.addDevice('pager-a1', { connected: true });                        // inner
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true });     // OOC
  env.addDevice('pager-t1', { circleId: 'c-test', connected: true });    // Test
});

const device = (id) => env.t('Devices').get('device', id);
const update = (body) => OPERATOR_ACTIONS['device-update']({ body, context: context() });
const listenRows = () => env.t('Memberships').all().map((r) => `${r.partitionKey}/${r.rowKey}`).sort();

function appDevice(id, circleId) {
  const token = newToken();
  env.addDevice(id, { type: 'app', circleId, tokenHash: hashToken(token), push: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x1', keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }) });
  return { authorization: `Bearer ${id}:${token}` };
}

// ---------- memberships ----------
test('listenersFor: single row, "*", old flag; never the home circle; each once; every type', async () => {
  env.addDevice('ha-h1', { type: 'ha' });
  env.addDevice('app-x1', { type: 'app', circleId: 'c-test' });
  env.addDevice('pager-old', { allCircles: true });
  await ms.setListen(device('ha-h1'), ['c-ooc']);
  await ms.setListen(device('app-x1'), '*');
  await ms.setListen(device('pager-a1'), ['c-ooc', 'c-test']);
  const rows = await ms.allMemberships();
  const ids = (circleId) => ms.listenersFor(circleId, env.t('Devices').all(), rows).map((d) => d.rowKey).sort();
  assert.deepEqual(ids('c-ooc'), ['app-x1', 'ha-h1', 'pager-a1', 'pager-old']);
  assert.deepEqual(ids('c-test'), ['pager-a1', 'pager-old'], 'app-x1 lives in c-test');
  assert.deepEqual(ids('inner'), ['app-x1']);
});

test('setListen: list <-> "*" writes only the difference and drops the old flag', async () => {
  env.addDevice('pager-op', { allCircles: true });
  assert.equal(await ms.listenOf(device('pager-op')), '*', 'old flag counts as "*"');
  assert.deepEqual((await ms.setListen(device('pager-op'), ['c-ooc'])).listen, ['c-ooc']);
  assert.equal(device('pager-op').allCircles, undefined);
  assert.deepEqual(listenRows(), ['c-ooc/pager-op']);
  await ms.setListen(device('pager-op'), '*');
  assert.deepEqual(listenRows(), ['*/pager-op']);
  await ms.setListen(device('pager-op'), ['c-ooc', 'c-test']);
  assert.deepEqual(listenRows(), ['c-ooc/pager-op', 'c-test/pager-op']);
  await ms.setListen(device('pager-op'), []);
  assert.deepEqual(listenRows(), []);
  assert.deepEqual(await ms.listenOf(device('pager-op')), []);
});

test('setListen refuses the home circle and unknown circles', async () => {
  assert.ok((await ms.setListen(device('pager-a1'), ['inner'])).error);
  assert.ok((await ms.setListen(device('pager-a1'), ['c-nope'])).error);
  assert.ok((await ms.setListen(device('pager-a1'), 'alle')).error);
  assert.deepEqual(listenRows(), []);
});

test('audienceCircles: home first; "*" = every active circle', async () => {
  env.addCircle('c-paused', { name: 'P', status: 'paused', createdAt: '2026-12-03' });
  await ms.setListen(device('pager-a1'), '*');
  assert.deepEqual(await ms.audienceCircles(device('pager-a1')), ['inner', 'c-ooc', 'c-test']);
  await ms.setListen(device('pager-b1'), ['c-test']);
  assert.deepEqual(await ms.audienceCircles(device('pager-b1')), ['c-ooc', 'c-test']);
});

// ---------- operator actions and cleanup ----------
test('device-update: listen and the old allCircles; moving home drops that row', async () => {
  assert.equal((await update({ deviceId: 'pager-a1', listen: ['c-ooc', 'c-test'] })).jsonBody.ok, true);
  assert.deepEqual(listenRows(), ['c-ooc/pager-a1', 'c-test/pager-a1']);
  await update({ deviceId: 'pager-a1', circleId: 'c-ooc' });
  assert.deepEqual(listenRows(), ['c-test/pager-a1']);
  await update({ deviceId: 'pager-a1', allCircles: true });
  assert.deepEqual(listenRows(), ['*/pager-a1']);
  assert.equal((await update({ deviceId: 'pager-a1', listen: 'x' })).status, 400);
});

test('removing a device, leaving and deleting a circle clean up Memberships', async () => {
  const headers = appDevice('app-mem001', 'c-test');
  await ms.setListen(device('app-mem001'), ['c-ooc']);
  await ms.setListen(device('pager-a1'), ['c-ooc', 'c-test']);
  await ms.setListen(device('pager-b1'), ['c-test']);
  await handlers.get('device-leave')(request({ headers }), context());
  assert.ok(!listenRows().some((r) => r.endsWith('/app-mem001')));
  await ACTIONS.remove({ circle: await getCircle('c-ooc'), body: { deviceId: 'pager-b1' }, context: context(), role: 'operator' });
  assert.deepEqual(listenRows(), ['c-ooc/pager-a1', 'c-test/pager-a1']);
  await ACTIONS.remove({ circle: await getCircle('c-test'), body: { deviceId: 'pager-t1' }, context: context(), role: 'operator' });
  assert.equal((await OPERATOR_ACTIONS['circle-delete']({ body: { circleId: 'c-test' }, context: context() })).jsonBody.ok, true);
  assert.deepEqual(listenRows(), ['c-ooc/pager-a1']);
});

test('a circle reset leaves the listeners of other circles alone', async () => {
  await ms.setListen(device('pager-a1'), ['c-ooc']);
  await ACTIONS.reset({ circle: await getCircle('c-ooc'), body: { scope: 'pagers', confirm: 'ENTFERNEN' }, context: context(), role: 'moderator' });
  assert.deepEqual(listenRows(), ['c-ooc/pager-a1']);
  assert.ok(device('pager-a1'));
});

// ---------- delivery ----------
test('recipientsFor with three circles: listeners only of the chosen ones, counts unchanged', async () => {
  env.addDevice('ha-h1', { type: 'ha' });
  const headers = appDevice('app-aaa002', 'inner');
  assert.ok(headers);
  await ms.setListen(device('pager-a1'), ['c-ooc']);
  await ms.setListen(device('ha-h1'), ['c-ooc']);
  await ms.setListen(device('app-aaa002'), ['c-ooc']);
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-b1', circleId: 'c-ooc', text: 'Kaffee' }, context());
  assert.equal(res.recipients, 1, 'only pager-b1 counts');
  assert.equal(res.listeners, 3);
  assert.deepEqual(env.iot.sentTo('pager-a1')[0].circle, { tag: 'OOC', color: '#1D9E75' });
  assert.equal(env.iot.sentTo('pager-t1').length, 0);
  const t = await delivery.sendCircleMessage({ rowKey: '2000-b', from: 'pager-t1', circleId: 'c-test', text: 'Test' }, context());
  assert.equal(t.listeners, 0);
});

// ---------- dispatch: one message per device and run ----------
test('two due circles with a shared listener: the older goes first, the other next run (and first)', async (t) => {
  await ms.setListen(device('pager-a1'), ['c-ooc']);
  env.addMessage({ rowKey: `${NOON - 9000}-i`, from: 'pager-a1', text: 'aus inner', createdAt: new Date(NOON - 9000).toISOString() });
  env.addMessage({ rowKey: `${NOON - 5000}-o`, from: 'pager-b1', circleId: 'c-ooc', text: 'aus OOC', createdAt: new Date(NOON - 5000).toISOString() });
  const ctx = context();
  await runDispatch(ctx);
  assert.equal(env.message(`${NOON - 9000}-i`).status, 'sent');
  assert.equal(env.message(`${NOON - 5000}-o`).status, 'queued');
  assert.match(ctx.logs.join('\n'), /dispatch deferred circle c-ooc \(overlap 1\)/);
  assert.equal(env.t('State').get('state', 'lastSent-c-ooc'), undefined, 'lastSent of the deferred circle untouched');

  t.mock.timers.setTime(NOON + 60_000);
  await runDispatch(context());
  assert.equal(env.message(`${NOON - 5000}-o`).status, 'sent');
  assert.deepEqual(env.iot.sentTo('pager-a1').map((m) => m.text), ['aus inner', 'aus OOC']);
});

test('without overlap both circles go out in the same run', async () => {
  env.addMessage({ rowKey: `${NOON - 9000}-i`, from: 'pager-a1' });
  env.addMessage({ rowKey: `${NOON - 5000}-o`, from: 'pager-b1', circleId: 'c-ooc' });
  await runDispatch(context());
  assert.equal(env.message(`${NOON - 9000}-i`).status, 'sent');
  assert.equal(env.message(`${NOON - 5000}-o`).status, 'sent');
});

test('apps that read along get a push with the circle', async () => {
  const push = require(src('lib/push'));
  const sent = [];
  const original = { send: push.send, configured: push.configured };
  push.configured = () => true;
  push.send = async (sub, payload) => { sent.push(payload); return 'ok'; };
  appDevice('app-own001', 'c-ooc');
  appDevice('app-lis001', 'inner');
  await ms.setListen(device('app-lis001'), ['c-ooc']);
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-b1', circleId: 'c-ooc', text: 'Hallo' }, context());
  Object.assign(push, original);
  assert.equal(res.recipients, 2, 'pager-b1 and app-own001');
  const own = sent.find((p) => !p.circle);
  const lis = sent.find((p) => p.circle);
  assert.equal(own.text, 'Hallo');
  assert.deepEqual(lis.circle, { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75' });
});

// ---------- GET /api/device/latest ----------
const latest = (headers, query = {}) => handlers.get('device-latest')(request({ method: 'GET', headers, query }), context());
const sent = (rowKey, circleId, sentAt, text, extra = {}) =>
  env.addMessage({ rowKey, from: 'pager-x', circleId, status: 'sent', sentAt, text, ...extra });

test('latest: newest over home and listened circles, circle only for foreign ones, 304', async () => {
  const headers = appDevice('app-lst001', 'inner');
  await ms.setListen(device('app-lst001'), ['c-ooc']);
  sent(`${NOON - 9000}-a`, 'inner', '2026-12-06T09:00:00Z', 'Heimat');
  sent(`${NOON - 8000}-b`, 'c-ooc', '2026-12-06T10:00:00Z', 'OOC');
  sent(`${NOON - 7000}-c`, 'c-test', '2026-12-06T10:30:00Z', 'nicht gehört');
  const res = await latest(headers);
  assert.equal(res.jsonBody.message.text, 'OOC');
  assert.deepEqual(res.jsonBody.message.circle, { id: 'c-ooc', name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75' });
  assert.equal(res.jsonBody.items, undefined, 'no items without after');
  assert.equal((await latest({ ...headers, 'if-none-match': res.headers.ETag })).status, 304);

  sent(`${NOON - 1000}-d`, 'inner', '2026-12-06T10:59:00Z', 'Heimat neu');
  env.t('State').all().filter((r) => r.rowKey.startsWith('latest-')).forEach((r) => env.t('State').deleteEntity('state', r.rowKey));
  const home = await latest(headers);
  assert.equal(home.jsonBody.message.text, 'Heimat neu');
  assert.equal(home.jsonBody.message.circle, undefined);
});

test('latest ?after: missed messages oldest first, at most 5; bad after -> the newest', async () => {
  const headers = appDevice('app-lst002', 'inner');
  await ms.setListen(device('app-lst002'), ['c-ooc']);
  for (let i = 0; i < 7; i++) sent(`${NOON - 9000 + i}-m${i}`, i % 2 ? 'c-ooc' : 'inner', `2026-12-06T10:0${i}:00Z`, `M${i}`);
  sent(`${NOON - 100}-ann`, 'inner', '2026-12-06T10:30:00Z', 'Durchsage', { kind: 'instant' });
  const items = async (after) => (await latest(headers, after === undefined ? {} : { after })).jsonBody.items;
  assert.deepEqual((await items('2026-12-06T10:04:00Z')).map((m) => m.text), ['M5', 'M6']);
  assert.deepEqual((await items('2026-12-06T09:00:00Z')).map((m) => m.text), ['M2', 'M3', 'M4', 'M5', 'M6']);
  assert.deepEqual((await items('2026-12-06T10:06:00Z')), []);
  assert.deepEqual((await items('quatsch')).map((m) => m.text), ['M2', 'M3', 'M4', 'M5', 'M6']);
  assert.equal((await items('2026-12-06T10:04:00Z'))[0].circle.tag, 'OOC');
});

test('latest: an announcement of a listened circle, with its circle', async () => {
  const headers = appDevice('app-lst003', 'inner');
  await ms.setListen(device('app-lst003'), ['c-ooc']);
  env.t('State').put({ partitionKey: 'state', rowKey: 'announce-c-ooc', id: `${NOON}-x`, text: 'Achtung OOC', until: new Date(NOON + 60_000).toISOString() });
  const res = await latest(headers);
  assert.equal(res.jsonBody.announce.text, 'Achtung OOC');
  assert.equal(res.jsonBody.announce.circle.tag, 'OOC');
});

test('status: the app sees which circles it reads along in', async () => {
  const headers = appDevice('app-lst004', 'inner');
  await ms.setListen(device('app-lst004'), ['c-ooc', 'c-test']);
  const res = await handlers.get('status')(request({ headers, body: { details: true } }), context());
  assert.deepEqual(res.jsonBody.device.listens.map((c) => c.tag), ['OOC', 'TST']);
});
