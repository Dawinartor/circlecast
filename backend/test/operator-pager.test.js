// Patch 88: an operator pager writes into several circles (flag, key, copies, no duplicates)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendToken } = require(src('lib/rules'));
const { createPin } = require(src('lib/pins'));
const { sendTargets } = require(src('lib/send-targets'));
const { runDispatch } = require(src('lib/dispatcher'));
const { removeDevice } = require(src('lib/devices'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle } = require(src('lib/circles'));
const handlers = loadFunctions('functions/claim.js', 'functions/send.js', 'functions/manage.js', 'functions/cleanup.js');

const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin, outside quiet hours
const call = (name, opts = {}) => handlers.get(name)({ ...request(opts), url: 'https://cc.test/api/x', params: opts.params ?? {} }, context());
const tokenOf = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const keyHeader = (key) => (key ? { 'x-operator-key': key } : {});
const send = (id, text, circles, key) => call('send', { body: { device: id, token: tokenOf(id), text, ...(circles ? { circles } : {}) }, headers: keyHeader(key) });
const status = async (id, key) => (await call('status', { body: { device: id, token: tokenOf(id), details: true }, headers: keyHeader(key) })).jsonBody;
const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
async function mod(name, body, circleId) {
  return ACTIONS[name]({ circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' });
}
const copies = () => env.t('Messages').all().filter((m) => m.sendId);

let env;
let key;
beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  delete process.env.TWIN_ONLY;
  env.addCircle('c-tic', { name: 'The Inner Circle', tag: 'TIC', maxPerDay: 3, maxWaiting: 1 });
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', maxPerDay: 3, maxWaiting: 1 });
  env.addCircle('c-pau', { name: 'Pause', tag: 'PAU', status: 'paused' });
  env.addDevice('pager-op', { circleId: 'c-tic', connected: true, operator: true });
  env.addDevice('pager-t1', { circleId: 'c-tic', connected: true });
  env.addDevice('pager-o1', { circleId: 'c-ooc', connected: true });
  key = await makeKey('pager-op');
});

async function makeKey(deviceId) {
  const res = await call('manage-operator-key-create', { body: { deviceId } });
  if (!res.jsonBody?.ok) return null;
  return new URL(res.jsonBody.url).hash.split('&k=')[1];
}

// ---------- Flag and key ----------

test('a PIN with "Betreiber-Pager" makes an operator pager; app and HA cannot redeem it', async () => {
  const circle = await getCircle('c-tic', { fresh: true });
  const ctx = (role) => ({ circle, body: { operator: true }, query: new URLSearchParams(), context: context(), role });
  const byMod = await ACTIONS.pairing(ctx('moderator'));
  assert.equal(byMod.jsonBody.operator, false, 'never through a moderator link');
  const { jsonBody: pin } = await ACTIONS.pairing(ctx('operator'));
  assert.equal(pin.operator, true);
  const asApp = await call('claim', { body: { pin: pin.pin, type: 'app' }, headers: { 'x-forwarded-for': '1.2.3.4' } });
  assert.equal(asApp.status, 400);
  assert.equal(env.t('Pairings').get('pin', pin.pin).used, false, 'the PIN stays usable');
  await call('claim', { body: { pin: pin.pin, type: 'pager' }, headers: { 'x-forwarded-for': '1.2.3.4' } });
  assert.equal(env.t('Devices').get('device', pin.deviceId).operator, true);
  const plain = await createPin('c-tic');
  await call('claim', { body: { pin: plain.pin, type: 'pager' }, headers: { 'x-forwarded-for': '1.2.3.4' } });
  assert.equal(env.t('Devices').get('device', plain.deviceId).operator, false);
});

test('the key is shown once, stored as a hash; renewing and revoking end the old one', async () => {
  const row = env.t('Devices').get('device', 'pager-op');
  assert.ok(row.operatorKeyHash && !JSON.stringify(row).includes(key));
  assert.deepEqual((await sendTargets(row, { operatorKey: key })).sort(), ['c-ooc', 'c-tic', 'inner'], 'home plus the other active circles, not the paused one');
  const second = await makeKey('pager-op');
  const now = env.t('Devices').get('device', 'pager-op');
  assert.deepEqual(await sendTargets(now, { operatorKey: key }), ['c-tic'], 'old key no longer works');
  assert.equal((await sendTargets(now, { operatorKey: second })).length, 3);
  await call('manage-operator-key-revoke', { body: { deviceId: 'pager-op' } });
  assert.deepEqual(await sendTargets(env.t('Devices').get('device', 'pager-op'), { operatorKey: second }), ['c-tic']);
  assert.equal(await makeKey('pager-t1'), null, 'only for operator pagers');
});

test('sendTargets: no flag, no key or a wrong key means the home circle only', async () => {
  const t1 = env.t('Devices').get('device', 'pager-t1');
  assert.deepEqual(await sendTargets(t1, { operatorKey: key }), ['c-tic']);
  const opRow = env.t('Devices').get('device', 'pager-op');
  assert.deepEqual(await sendTargets(opRow, {}), ['c-tic']);
  assert.deepEqual(await sendTargets(opRow, { operatorKey: 'x'.repeat(43) }), ['c-tic']);
});

test('switching the flag off drops the key; only pagers can have it', async () => {
  assert.equal((await op('device-update', { deviceId: 'pager-op', operator: false })).jsonBody.ok, true);
  const row = env.t('Devices').get('device', 'pager-op');
  assert.equal(row.operator, false);
  assert.equal(row.operatorKeyHash, '');
  env.addDevice('app-x1', { type: 'app', circleId: 'c-tic' });
  assert.equal((await op('device-update', { deviceId: 'app-x1', operator: true })).status, 400);
});

// ---------- Status and send ----------

test('status: targets only with a valid key; a revoked key is reported', async () => {
  assert.equal((await status('pager-op')).targets, undefined);
  const s = await status('pager-op', key);
  assert.deepEqual(s.targets[0], { id: 'c-tic', name: 'The Inner Circle', tag: 'TIC', color: '', home: true, waiting: 0, waitingToday: 0, sentToday: 0, maxPerDay: 3, maxWaiting: 1, maxLength: s.targets[0].maxLength, images: false, vault: null });
  assert.deepEqual(s.targets.map((x) => x.id).sort(), ['c-ooc', 'c-tic', 'inner'], 'not the paused circle');
  assert.equal((await status('pager-t1', key)).targets, undefined, 'a normal pager never');
  await call('manage-operator-key-revoke', { body: { deviceId: 'pager-op' } });
  const after = await status('pager-op', key);
  assert.equal(after.targets, undefined);
  assert.equal(after.operatorKeyRejected, true);
});

test('send with circles: copies with one sendId, each counted in its own circle; home only when chosen', async () => {
  const res = await send('pager-op', 'Hallo zusammen', ['c-ooc'], key);
  assert.equal(res.status, 202);
  const [copy] = copies();
  assert.equal(copy.circleId, 'c-ooc');
  assert.equal(copies().length, 1, 'no copy in the home circle');
  const s = await status('pager-op', key);
  assert.equal(s.sentToday, 0, 'the copy counts in its circle only');
  assert.deepEqual(s.targets.find((x) => x.id === 'c-ooc').sentToday, 1);
  assert.equal(s.targets.find((x) => x.id === 'c-ooc').waiting, 1);
  const both = await send('pager-op', 'An beide', ['c-tic', 'c-ooc'], key);
  assert.equal(both.status, 429, 'OOC still has one waiting (maxWaiting 1): nothing queued');
  assert.match(both.jsonBody.error, /OOC/);
  assert.equal(copies().length, 1);
});

test('all or nothing at the daily limit; not allowed circles, other devices and no key: 403', async () => {
  for (let i = 0; i < 3; i++) env.addMessage({ from: 'pager-op', circleId: 'c-ooc', status: 'sent', day: '2026-12-06' });
  const res = await send('pager-op', 'Noch eine', ['c-tic', 'c-ooc'], key);
  assert.equal(res.status, 429);
  assert.equal(res.jsonBody.error, 'In OOC hast du heute schon 3 von 3.');
  assert.equal(copies().length, 0);
  assert.equal((await send('pager-op', 'x', ['c-pau'], key)).status, 403, 'paused circle is no target');
  assert.equal((await send('pager-op', 'x', ['c-ooc'])).status, 403, 'without key');
  assert.equal((await send('pager-t1', 'x', ['c-ooc'], key)).status, 403, 'a normal pager');
  assert.equal((await send('pager-op', 'x', [], key)).status, 400);
});

test('without circles sending stays as before, also for an operator pager', async () => {
  const res = await send('pager-op', 'Nur Heimat', undefined, key);
  assert.equal(res.status, 202);
  const [m] = env.t('Messages').all();
  assert.equal(m.circleId, 'c-tic');
  assert.equal(m.sendId, undefined);
});

// ---------- Delivery ----------

test('a device in or reading along in several chosen circles gets the message once', async (t) => {
  await op('device-update', { deviceId: 'pager-t1', listen: ['c-ooc'] });   // t1: home TIC, reads OOC
  assert.equal((await send('pager-op', 'Einmal bitte', ['c-tic', 'c-ooc'], key)).status, 202);
  await runDispatch(context());
  t.mock.timers.setTime(T10 + 61_000);
  await runDispatch(context());
  const ids = env.iot.twinUpdates.filter((u) => u.patch.properties.desired.lastMessage?.text === 'Einmal bitte').map((u) => u.deviceId);
  assert.equal(ids.filter((id) => id === 'pager-t1').length, 1, 'reader of both: once');
  assert.ok(ids.includes('pager-o1'));
  assert.equal(copies().filter((m) => m.status === 'sent').length, 2, 'both copies went out');
});

test('the moderator cancels one copy, the other one still goes out', async () => {
  await send('pager-op', 'Zwei Kopien', ['c-tic', 'c-ooc'], key);
  const ooc = copies().find((m) => m.circleId === 'c-ooc');
  const res = await mod('cancel', { rowKey: ooc.rowKey }, 'c-ooc');
  assert.equal(res.jsonBody.ok, true);
  await runDispatch(context());
  assert.equal(copies().find((m) => m.circleId === 'c-tic').status, 'sent');
  assert.equal(env.message(ooc.rowKey).status, 'cancelled');
});

test('removing the pager drops flag and key with its row', async () => {
  await removeDevice('pager-op');
  assert.equal(env.t('Devices').get('device', 'pager-op'), undefined);
});

test('cleanup deletes copy states past the retention', async (t) => {
  await send('pager-op', 'Alt', ['c-ooc'], key);
  assert.equal(env.t('State').all().filter((r) => r.rowKey.startsWith('send-')).length, 1);
  t.mock.timers.setTime(T10 + 20 * 24 * 3_600_000);
  await call('manage-cleanup', { body: {} });
  assert.equal(env.t('State').all().filter((r) => r.rowKey.startsWith('send-')).length, 0);
});

// ---------- Patch 89: copies in the status, withdraw ----------

test('status lists the waiting copies with their places; waitingList marks them', async () => {
  await send('pager-op', 'An beide', ['c-tic', 'c-ooc'], key);
  const s = await status('pager-op', key);
  assert.deepEqual(s.copies.map((c) => [c.circleId, c.text, c.position]).sort(), [['c-ooc', 'An beide', 1], ['c-tic', 'An beide', 1]]);
  assert.equal(new Set(s.copies.map((c) => c.sendId)).size, 1);
  assert.equal(s.waitingList[0].sendId, s.copies[0].sendId);
  assert.equal((await status('pager-op')).copies, undefined, 'only with the key');
});

test('withdraw takes back every waiting copy of one send, sent ones stay; only own messages', async () => {
  const { jsonBody } = await send('pager-op', 'Zurück', ['c-tic', 'c-ooc'], key);
  const tic = copies().find((m) => m.circleId === 'c-tic');
  await mod('send-now', { rowKey: tic.rowKey }, 'c-tic');
  const other = await call('withdraw', { body: { device: 'pager-t1', token: tokenOf('pager-t1'), sendId: jsonBody.sendId } });
  assert.equal(other.jsonBody.withdrawn, 0, 'another device withdraws nothing');
  const res = await call('withdraw', { body: { device: 'pager-op', token: tokenOf('pager-op'), sendId: jsonBody.sendId }, headers: keyHeader(key) });
  assert.equal(res.jsonBody.withdrawn, 1);
  assert.equal(env.message(tic.rowKey).status, 'sent');
  assert.equal(copies().find((m) => m.circleId === 'c-ooc').status, 'cancelled');
  assert.deepEqual(res.jsonBody.status.copies, []);
  assert.equal((await call('withdraw', { body: { device: 'pager-op', token: tokenOf('pager-op'), sendId: 'x' } })).status, 400);
});
