// Patch 90: "inner" becomes a circle like any other, circles can be deleted with their devices
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const circles = require(src('lib/circles'));
const ms = require(src('lib/memberships'));
const handlers = loadFunctions('functions/manage.js', 'functions/mod.js', 'functions/pairing.js', 'functions/claim.js', 'functions/cleanup.js');

const NOON = Date.parse('2026-12-25T11:00:00Z');
const HOUR = 3_600_000;
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  ms.clearCache();
  delete process.env.APPS_ALLOWED;
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', createdAt: '2026-12-05' });
});

const post = (name, body) => handlers.get(name)(request({ body }), context());
const device = (id) => env.t('Devices').get('device', id);
const circle = (id) => env.t('Circles').get('circle', id);
const state = (rk) => env.t('State').get('state', rk);
const snapshot = () => JSON.stringify(['Devices', 'Circles', 'State', 'Memberships', 'Messages'].map((n) => env.t(n).all()));
const migrate = () => post('manage-migrate-inner', { run: true });

function oldInstallation() {
  env.addDevice('pager-a1', { createdAt: '2026-11-28T10:00:00Z', nickname: 'Büro' });
  env.addDevice('pager-op', { createdAt: '2026-11-29T10:00:00Z', allCircles: true });
  env.addDevice('pager-b1', { circleId: 'c-ooc', allCircles: false });
  env.t('State').put({ partitionKey: 'state', rowKey: 'queueSettings', mode: 'fair', gap: 30 });
  env.t('State').put({ partitionKey: 'state', rowKey: 'lastSent', at: '2026-12-24T20:00:00Z', from: 'pager-a1', turns: '["pager-a1"]' });
}

// ---------- migration ----------
test('dry run counts and writes nothing', async () => {
  oldInstallation();
  process.env.APPS_ALLOWED = 'true';
  const before = snapshot();
  const { jsonBody: b } = await post('manage-migrate-inner', {});
  assert.deepEqual([b.done, b.run, b.devices, b.flags, b.queue, b.apps, b.circle], [false, false, 2, 2, true, true, true]);
  assert.equal(snapshot(), before);
});

test('migration writes circle, devices, listening and old settings; a second run changes nothing', async () => {
  oldInstallation();
  process.env.APPS_ALLOWED = 'true';
  assert.equal((await migrate()).jsonBody.done, true);
  assert.equal(device('pager-a1').circleId, 'inner');
  assert.equal(device('pager-a1').nickname, 'Büro', 'the rest of the row stays');
  assert.equal(device('pager-b1').circleId, 'c-ooc');
  assert.ok(!('allCircles' in device('pager-op')) && !('allCircles' in device('pager-b1')));
  assert.deepEqual(env.t('Memberships').all().map((r) => `${r.partitionKey}/${r.rowKey}`), ['*/pager-op']);
  const row = circle('inner');
  assert.deepEqual([row.name, row.createdAt, row.queueMode, row.gap, row.appsAllowed], ['Innerer Kreis', '2026-11-28T10:00:00Z', 'fair', 30, true]);
  assert.equal(state('queueSettings'), undefined);
  assert.equal(state('lastSent'), undefined);
  assert.equal(state('lastSent-inner').from, 'pager-a1');

  const before = snapshot();
  const again = (await migrate()).jsonBody;
  assert.deepEqual([again.done, again.run, again.devices], [true, false, 0]);
  assert.equal(snapshot(), before);
});

test('migration keeps what the circle has saved itself', async () => {
  env.t('Circles').put({ partitionKey: 'circle', rowKey: 'inner', name: 'TIC', tag: 'TIC', queueMode: 'random', gap: 60, createdAt: '2026-12-05' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'queueSettings', mode: 'fair', gap: 30 });
  env.t('State').put({ partitionKey: 'state', rowKey: 'lastSent-inner', at: 'x', from: 'new' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'lastSent', at: 'y', from: 'old' });
  await migrate();
  const row = circle('inner');
  assert.deepEqual([row.name, row.tag, row.queueMode, row.gap, row.appsAllowed], ['TIC', 'TIC', 'random', 60, undefined]);
  assert.equal(state('lastSent-inner').from, 'new');
});

test('a device changed meanwhile: not done, the next run finishes', async () => {
  oldInstallation();
  const devices = env.t('Devices');
  const update = devices.updateEntity.bind(devices);
  let once = true;
  devices.updateEntity = async (...a) => {
    if (once && a[0].rowKey === 'pager-a1') { once = false; throw Object.assign(new Error('changed'), { statusCode: 412 }); }
    return update(...a);
  };
  assert.equal((await migrate()).status, 503);
  assert.equal(state('migrated-inner'), undefined);
  assert.equal((await migrate()).jsonBody.done, true);
  assert.equal(device('pager-a1').circleId, 'inner');
});

// ---------- no default circle any more ----------
test('without a circle: 400 instead of "inner"', async () => {
  for (const name of ['manage-pairing', 'manage-mod-link', 'manage-reset', 'pairing']) {
    const res = await post(name, {});
    assert.equal(res.status, 400, name);
    assert.equal(res.jsonBody.error, 'Bitte einen Circle wählen.', name);
  }
  assert.equal((await handlers.get('manage-overview')(request({ method: 'GET' }), context())).status, 400);
  assert.equal((await post('manage-pairing', { circleId: 'c-nope' })).status, 404);
});

test('claim: a PIN without a circle or of a deleted one is refused; APPS_ALLOWED no longer counts', async () => {
  const pin = (rowKey, circleId) => env.t('Pairings').put({ partitionKey: 'pin', rowKey, suffix: 'abc123', deviceId: 'pager-abc123', used: false, expiresAt: new Date(NOON + 60_000).toISOString(), ...(circleId ? { circleId } : {}) });
  pin('111111'); pin('222222', 'c-gone'); pin('333333', 'inner');
  assert.equal((await post('claim', { pin: '111111', type: 'pager' })).status, 403);
  assert.equal((await post('claim', { pin: '222222', type: 'pager' })).status, 403);
  process.env.APPS_ALLOWED = 'true';
  assert.equal((await post('claim', { pin: '333333', type: 'app' })).status, 403);
  assert.equal(env.t('Devices').all().length, 0);
});

// ---------- "inner" like any other ----------
test('"inner": rename, pause, delete when empty, and it stays gone', async () => {
  assert.equal((await post('manage-circle-delete', { circleId: 'inner' })).status, 409, 'only after the migration');
  await migrate();
  assert.equal((await post('manage-circle-update', { circleId: 'inner', name: 'TIC', status: 'paused' })).jsonBody.circle.name, 'TIC');
  env.addDevice('pager-a1', { circleId: 'inner' });
  assert.equal((await post('manage-circle-delete', { circleId: 'inner' })).status, 409, 'a device is in it');
  await post('manage-device-update', { deviceId: 'pager-a1', circleId: 'c-ooc' });
  assert.equal((await post('manage-circle-delete', { circleId: 'inner' })).status ?? 200, 200);
  assert.deepEqual((await circles.listCircles()).map((c) => c.id), ['c-ooc']);
  assert.equal(await circles.getCircle('inner', { fresh: true }), null);
  assert.ok((await circles.saveCircle('inner', { name: 'x' })).error);
  await migrate();
  assert.equal(circle('inner'), undefined, 'the migration does not bring it back');
});

test('the last circle stays, also when forced', async () => {
  await migrate();
  await post('manage-circle-delete', { circleId: 'inner' });
  assert.match((await post('manage-circle-delete', { circleId: 'c-ooc' })).jsonBody.error, /letzte/);
  assert.match((await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: 'OOC' })).jsonBody.error, /letzte/);
  assert.ok(circle('c-ooc'));
});

// ---------- forced ----------
function fullCircle() {
  env.addDevice('pager-on', { circleId: 'c-ooc', connected: true, operator: true });
  env.addDevice('pager-off', { circleId: 'c-ooc' });
  env.addDevice('app-b1', { type: 'app', circleId: 'c-ooc', tokenHash: 'h' });
  env.addDevice('guest-1', { type: 'guest', circleId: 'c-ooc', expiresAt: new Date(NOON + HOUR).toISOString() });
  env.addDevice('pager-a1', { circleId: 'inner', connected: true });
  env.t('Memberships').put({ partitionKey: 'c-ooc', rowKey: 'pager-a1', role: 'listen' });
  env.t('Channels').put({ partitionKey: 'channel', rowKey: 'ch-1', circleId: 'c-ooc', name: 'News', type: 'manual', perDay: 1 });
  env.t('Pairings').put({ partitionKey: 'pin', rowKey: '123456', circleId: 'c-ooc', expiresAt: new Date(NOON + HOUR).toISOString() });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', sentAt: 'x' });
  env.addMessage({ rowKey: `${NOON - 1}-w`, from: 'pager-on', circleId: 'c-ooc' });
  env.addMessage({ rowKey: `${NOON - 2}-g`, from: 'guest-1', circleId: 'c-ooc', status: 'parked' });
  env.addMessage({ rowKey: `${NOON - 3}-s`, from: 'pager-on', circleId: 'c-ooc', status: 'sent' });
  env.addMessage({ rowKey: `${NOON - 4}-i`, from: 'pager-a1', circleId: 'inner' });
}

test('forced delete: counts first and changes nothing, a wrong tag is refused', async () => {
  fullCircle();
  const before = snapshot();
  const { jsonBody: b } = await post('manage-circle-delete-force', { circleId: 'c-ooc' });
  assert.equal(b.word, 'OOC');
  assert.deepEqual(b.counts, { pagers: 2, apps: 1, ha: 0, operatorPagers: 1, listeners: 1, waiting: 2, channels: 1, guests: 1 });
  assert.equal((await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: 'TIC' })).status, 400);
  assert.equal((await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: '' })).status, 400);
  assert.equal(snapshot(), before);
});

test('forced delete: devices removed, listeners keep their home, everything of the circle gone', async () => {
  fullCircle();
  const { jsonBody: b } = await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: ' ooc ' });
  assert.deepEqual([b.ok, b.devices, b.reset, b.failed], [true, 3, 1, 0]);
  assert.deepEqual(env.iot.methods, [{ deviceId: 'pager-on', methodName: 'unpair' }]);
  assert.deepEqual(env.t('Devices').all().map((d) => d.rowKey), ['pager-a1']);
  assert.equal(device('pager-a1').circleId, 'inner');
  assert.deepEqual([...env.iot.devices.keys()], ['pager-a1']);
  for (const t of ['Memberships', 'Channels', 'Pairings']) assert.equal(env.t(t).all().length, 0, t);
  assert.equal(state('latest-c-ooc'), undefined);
  assert.equal(circle('c-ooc'), undefined);
  assert.deepEqual(['w', 'g', 's', 'i'].map((x, i) => env.message(`${NOON - 1 - i}-${x}`).status), ['cancelled', 'cancelled', 'sent', 'queued']);
});

test('forced delete: a device that cannot be removed keeps the circle, paused; again finishes it', async () => {
  fullCircle();
  const remove = env.iot.registry.delete;
  env.iot.registry.delete = async (id) => { if (id === 'pager-off') throw new Error('IoT Hub down'); return remove(id); };
  const res = await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: 'OOC' });
  assert.equal(res.status, 503);
  assert.equal(circle('c-ooc').status, 'paused');
  assert.ok(device('pager-off'));
  env.iot.registry.delete = remove;
  assert.equal((await post('manage-circle-delete-force', { circleId: 'c-ooc', confirm: 'OOC' })).jsonBody.ok, true);
  assert.equal(circle('c-ooc'), undefined);
});

test('a moderator can neither delete nor migrate', async () => {
  const { ACTIONS } = require(src('lib/circle-admin'));
  for (const a of ['circle-delete', 'circle-delete-force', 'migrate-inner']) assert.equal(ACTIONS[a], undefined);
});

// ---------- leftovers in IoT Hub ----------
test('cleanup removes devices without a row only when a later run finds them again', async (t) => {
  env.addDevice('pager-a1', { circleId: 'inner', connected: true });
  env.iot.addDevice('pager-01');
  env.iot.addDevice('pager-new');
  const run = () => handlers.get('manage-cleanup')(request(), context());
  await run();
  await run();
  assert.ok(env.iot.devices.has('pager-01'), 'not by pressing the button twice');
  env.addDevice('pager-new', { circleId: 'inner' });   // was just being paired
  t.mock.timers.setTime(NOON + 24 * HOUR);
  await run();
  assert.deepEqual([...env.iot.devices.keys()].sort(), ['pager-a1', 'pager-new']);
  assert.deepEqual(JSON.parse(state('hub-orphans').ids), {});
});

test('cleanup leaves IoT Hub alone if the table Devices is empty', async (t) => {
  env.iot.addDevice('pager-01');
  const run = () => handlers.get('manage-cleanup')(request(), context());
  await run();
  t.mock.timers.setTime(NOON + 48 * HOUR);
  await run();
  assert.ok(env.iot.devices.has('pager-01'));
});
