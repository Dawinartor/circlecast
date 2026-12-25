// Patch 91: pagers and apps the operator lets write into other circles ("member" memberships)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendToken } = require(src('lib/rules'));
const { hashToken, newToken } = require(src('lib/auth'));
const ms = require(src('lib/memberships'));
const { sendTargets } = require(src('lib/send-targets'));
const { runDispatch } = require(src('lib/dispatcher'));
const { removeDevice } = require(src('lib/devices'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS, view } = require(src('lib/operator'));
const { getCircle, listCircles } = require(src('lib/circles'));
const iotBudget = require(src('lib/iot-budget'));
const SendChoice = require(src('web/shared/send-choice'));
const handlers = loadFunctions('functions/send.js', 'functions/manage.js', 'functions/mod.js');

const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin
let env;
let app;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  ms.clearCache();
  env.addCircle('c-tic', { name: 'The Inner Circle', tag: 'TIC', maxPerDay: 3, maxWaiting: 2 });
  env.addCircle('c-ogs', { name: "OG's", tag: 'OGS', maxPerDay: 2, maxWaiting: 1 });
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', maxPerDay: 3, maxWaiting: 1 });
  env.addDevice('pager-t1', { circleId: 'c-tic', connected: true, nickname: 'Büro' });
  env.addDevice('pager-g1', { circleId: 'c-ogs', connected: true });
  const token = newToken();
  env.addDevice('app-aaaa11', { type: 'app', circleId: 'c-tic', tokenHash: hashToken(token) });
  app = { authorization: `Bearer app-aaaa11:${token}` };
});

const call = (name, opts = {}) => handlers.get(name)({ ...request(opts), url: 'https://cc.test/api/x', params: opts.params ?? {} }, context());
const auth = (id) => (id.startsWith('app') ? { body: {}, headers: app } : { body: { device: id, token: sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey) }, headers: {} });
const post = (name, id, body = {}, headers = {}) => { const a = auth(id); return call(name, { body: { ...a.body, ...body }, headers: { ...a.headers, ...headers } }); };
const send = (id, text, circles) => post('send', id, { text, ...(circles ? { circles } : {}) });
const status = async (id, headers) => (await post('status', id, {}, headers)).jsonBody;
const update = (body) => OPERATOR_ACTIONS['device-update']({ body, context: context() });
const mod = async (name, body, circleId) => ACTIONS[name]({ circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' });
const device = (id) => env.t('Devices').get('device', id);
const rows = () => env.t('Memberships').all().map((r) => `${r.partitionKey}/${r.rowKey}:${r.role}`).sort();
const waiting = () => env.t('Messages').all().filter((m) => m.status === 'queued');

test('device-update sets reading and writing; only the given part changes', async () => {
  assert.equal((await update({ deviceId: 'pager-t1', listen: ['c-ooc'], write: ['c-ogs'] })).jsonBody.ok, true);
  assert.deepEqual(rows(), ['c-ogs/pager-t1:member', 'c-ooc/pager-t1:listen']);
  await update({ deviceId: 'pager-t1', listen: [] });
  assert.deepEqual(rows(), ['c-ogs/pager-t1:member'], 'listen alone leaves the write right');
  await update({ deviceId: 'pager-t1', write: [] });
  assert.deepEqual(rows(), ['c-ogs/pager-t1:listen'], 'write alone: it keeps reading along');
  await update({ deviceId: 'pager-t1', listen: '*', write: ['c-ogs'] });
  assert.deepEqual(rows(), ['*/pager-t1:listen', 'c-ogs/pager-t1:member'], 'reads all, writes in one');
  await update({ deviceId: 'pager-t1', listen: [], write: [] });
  assert.deepEqual(rows(), []);
});

test('write: never "*", the home, unknown circles, Home Assistant or guests', async () => {
  env.addDevice('ha-h1', { type: 'ha', circleId: 'c-tic' });
  for (const write of ['*', ['*'], ['c-tic'], ['c-nope']]) assert.equal((await update({ deviceId: 'pager-t1', write })).status, 400, JSON.stringify(write));
  assert.equal((await update({ deviceId: 'ha-h1', write: ['c-ogs'] })).status, 400);
  assert.equal((await update({ deviceId: 'ha-h1', listen: ['c-ogs'], write: [] })).jsonBody.ok, true, 'reading still works');
  assert.deepEqual(rows(), ['c-ogs/ha-h1:listen']);
  await ms.setListen(device('pager-t1'), '*');
  assert.deepEqual(await sendTargets(device('pager-t1')), ['c-tic'], 'reading everything is no right to write');
});

test('targets: home plus the active circles it may write into; without rights no "@"', async () => {
  assert.equal((await status('pager-t1')).targets, undefined);
  await update({ deviceId: 'pager-t1', listen: ['c-ooc'] });
  assert.equal((await status('pager-t1')).targets, undefined, 'only reading along');
  await update({ deviceId: 'pager-t1', write: ['c-ogs'] });
  const s = await status('pager-t1');
  assert.deepEqual(s.targets.map((x) => x.id), ['c-tic', 'c-ogs']);
  assert.equal(s.operatorKeyRejected, undefined, 'no key came');
  assert.equal(SendChoice.note(s.targets[0]), 'Dein Circle · heute noch 3');
  assert.equal(SendChoice.note(s.targets[1]), 'heute noch 2');
  await OPERATOR_ACTIONS['circle-update']({ body: { circleId: 'c-ogs', status: 'paused' }, context: context() });
  assert.equal((await status('pager-t1')).targets, undefined, 'a paused circle is no target');
  assert.equal((await send('pager-t1', 'x', ['c-ogs'])).status, 403);
});

test('pager and app send into another circle; its own limits apply; all or nothing', async () => {
  for (const id of ['pager-t1', 'app-aaaa11']) {
    await update({ deviceId: id, write: ['c-ogs'] });
    const res = await send(id, 'Hallo', ['c-tic', 'c-ogs']);
    assert.equal(res.status, 202, id);
    assert.equal(res.jsonBody.status.copies.length, 2, id);
    const again = await send(id, 'Nochmal', ['c-tic', 'c-ogs']);
    assert.equal(again.status, 429, 'OGS allows one waiting');
    assert.match(again.jsonBody.error, /OGS/);
    assert.equal(waiting().filter((m) => m.from === id).length, 2, 'nothing queued');
  }
  const res = await send('pager-t1', 'x', ['c-ooc']);
  assert.equal(res.status, 403);
  assert.deepEqual(res.jsonBody.status.targets.map((x) => x.id), ['c-tic', 'c-ogs'], 'the page learns what is left');
  assert.equal((await send('pager-t1', 'Nur daheim')).status, 202);
  assert.equal(waiting().find((m) => m.text === 'Nur daheim').circleId, 'c-tic', 'without a choice: home');
});

test('a writer gets the other circle\'s messages, a copy into both only once', async (t) => {
  await update({ deviceId: 'pager-g1', write: ['c-tic'] });
  await send('pager-g1', 'Einmal', ['c-ogs', 'c-tic']);
  await runDispatch(context());
  t.mock.timers.setTime(T10 + 61_000);
  await runDispatch(context());
  const ids = env.iot.twinUpdates.filter((u) => u.patch.properties.desired.lastMessage?.text === 'Einmal').map((u) => u.deviceId).sort();
  assert.deepEqual(ids, ['pager-g1', 'pager-t1']);
});

test('taking the right away cancels what waits there, nothing else', async () => {
  await update({ deviceId: 'pager-t1', write: ['c-ogs', 'c-ooc'] });
  await send('pager-t1', 'Drei', ['c-tic', 'c-ogs', 'c-ooc']);
  const res = await update({ deviceId: 'pager-t1', listen: ['c-ogs'], write: ['c-ooc'] });
  assert.equal(res.jsonBody.cancelled, 1);
  assert.deepEqual(waiting().map((m) => m.circleId).sort(), ['c-ooc', 'c-tic']);
});

test('moving home keeps the rights in other circles; the new home needs none', async () => {
  await update({ deviceId: 'pager-t1', write: ['c-ogs', 'c-ooc'] });
  await update({ deviceId: 'pager-t1', circleId: 'c-ogs' });
  assert.deepEqual(rows(), ['c-ooc/pager-t1:member']);
  assert.deepEqual(await sendTargets(device('pager-t1')), ['c-ogs', 'c-ooc']);
});

test('removing the device cancels its copies in every circle', async () => {
  await update({ deviceId: 'pager-t1', write: ['c-ogs'] });
  await send('pager-t1', 'Weg', ['c-tic', 'c-ogs']);
  assert.equal(await removeDevice('pager-t1'), 2);
  assert.deepEqual(rows(), []);
});

test('moderator: sees writers without their circle, readers as a number, and can revoke in the own circle only', async () => {
  await update({ deviceId: 'pager-t1', write: ['c-ogs', 'c-ooc'] });
  await update({ deviceId: 'app-aaaa11', listen: '*' });
  await send('pager-t1', 'Hallo', ['c-ogs', 'c-ooc']);
  const { jsonBody: o } = await mod('overview', {}, 'c-ogs');
  assert.deepEqual(o.writers, [{ deviceId: 'pager-t1', type: 'pager', nickname: 'Büro', icon: 'pager', connected: true, sentToday: 1 }]);
  assert.equal(o.listeners, 1);
  assert.equal((await mod('writer-revoke', { deviceId: 'app-aaaa11' }, 'c-ogs')).status, 404, 'only reads');
  assert.equal((await mod('writer-revoke', { deviceId: 'pager-t1' }, 'c-tic')).status, 404, 'not written into from outside');
  const res = await mod('writer-revoke', { deviceId: 'pager-t1' }, 'c-ogs');
  assert.deepEqual(res.jsonBody, { ok: true, cancelled: 1 });
  assert.deepEqual(rows(), ['*/app-aaaa11:listen', 'c-ogs/pager-t1:listen', 'c-ooc/pager-t1:member']);
  assert.deepEqual(waiting().map((m) => m.circleId), ['c-ooc'], 'the other circle is untouched');
  assert.equal((await mod('overview', {}, 'c-ogs')).jsonBody.listeners, 2);
});

test('operator overview: write and read-only apart, counts per circle; IoT estimate counts writers', async () => {
  const devices = () => env.t('Devices').all();
  await update({ deviceId: 'pager-t1', listen: ['c-ogs', 'c-ooc'] });
  const reading = await iotBudget.estimateDaily({ circles: await listCircles(), devices: devices(), grants: [] });
  await update({ deviceId: 'pager-t1', listen: ['c-ooc'], write: ['c-ogs'] });
  assert.ok((await iotBudget.estimateDaily({ circles: await listCircles(), devices: devices(), grants: [] })) > reading);
  const { jsonBody: o } = await view({ query: new URLSearchParams(), context: context() });
  const d = o.devices.find((x) => x.deviceId === 'pager-t1');
  assert.deepEqual([d.listen, d.write], [['c-ooc'], ['c-ogs']]);
  const c = o.circles.find((x) => x.id === 'c-ogs');
  assert.deepEqual([c.writers, c.listeners], [1, 0]);
});

test('operator pager: its key decides about writing, an old write right only reads along', async () => {
  env.addDevice('pager-op', { circleId: 'c-tic', connected: true, operator: true });
  await update({ deviceId: 'pager-op', write: ['c-ogs'] });
  const s = await status('pager-op', { 'x-operator-key': 'x'.repeat(43) });
  assert.equal(s.operatorKeyRejected, true);
  assert.equal(s.targets, undefined, 'without a valid key: home only');
  const { jsonBody: o } = await view({ query: new URLSearchParams(), context: context() });
  const d = o.devices.find((x) => x.deviceId === 'pager-op');
  assert.deepEqual([d.listen, d.write], [['c-ogs'], []]);
  assert.deepEqual((await mod('overview', {}, 'c-ogs')).jsonBody.writers, []);
  await update({ deviceId: 'pager-op', operator: false });
  assert.deepEqual((await status('pager-op')).targets.map((x) => x.id), ['c-tic', 'c-ogs'], 'a normal pager again');
});
