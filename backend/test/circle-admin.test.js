const { setup, context, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));

let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC' });
  env.addDevice('pager-a1', { connected: true });                       // inner (TIC)
  env.addDevice('app-a2', { type: 'app', circleId: 'inner' });
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true });    // OOC
  env.iot.addDevice('pager-old');                                       // only in IoT Hub (old test device)
});

async function act(name, { circleId = 'inner', role = 'operator', body = {} } = {}) {
  const c = { circle: await getCircle(circleId), body, query: new URLSearchParams(), context: context(), role };
  return { res: await ACTIONS[name](c), ctx: c.context };
}

const ids = (env) => env.t('Devices').all().map((d) => d.rowKey).sort();

test('operator reset keeps the pagers of other circles and leftovers in IoT Hub (Patch 71b, 90)', async () => {
  const { res } = await act('reset', { body: { scope: 'pagers', confirm: 'ENTFERNEN' } });
  assert.equal(res.status, 200);
  assert.equal(res.jsonBody.pagers, 2, 'pager-a1 and app-a2');
  assert.deepEqual(ids(env), ['pager-b1']);
  assert.ok(env.iot.devices.has('pager-b1'), 'OOC pager still in IoT Hub');
  assert.ok(env.iot.devices.has('pager-old'), 'a leftover without a row is up to the cleanup');
  assert.deepEqual(env.iot.methods.map((m) => m.deviceId), ['pager-a1'], 'only the own online pager is reset remotely');
});

test('a moderator reset never touches leftovers or other circles', async () => {
  const { res } = await act('reset', { circleId: 'c-ooc', role: 'moderator', body: { scope: 'pagers', confirm: 'entfernen' } });
  assert.equal(res.status, 200);
  assert.deepEqual(ids(env), ['app-a2', 'pager-a1']);
  assert.ok(env.iot.devices.has('pager-old'));
});

test('reset needs the confirm word', async () => {
  const { res } = await act('reset', { body: { scope: 'circle', confirm: 'ja' } });
  assert.equal(res.status, 400);
  assert.equal(ids(env).length, 3);
});

test('circle reset deletes only this circle\'s messages', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'pager-a1', status: 'sent' });
  env.addMessage({ rowKey: '2000-b', from: 'pager-b1', circleId: 'c-ooc', status: 'queued' });
  await act('reset', { circleId: 'c-ooc', role: 'moderator', body: { scope: 'circle', confirm: 'ZURÜCKSETZEN' } });
  assert.deepEqual(env.t('Messages').all().map((m) => m.rowKey), ['1000-a']);
});

test('cancel: only waiting messages of the own circle', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'pager-a1' });
  env.addMessage({ rowKey: '2000-b', from: 'pager-b1', circleId: 'c-ooc' });
  assert.equal((await act('cancel', { circleId: 'c-ooc', role: 'moderator', body: { rowKey: '1000-a' } })).res.status, 404);
  const { res } = await act('cancel', { circleId: 'c-ooc', role: 'moderator', body: { rowKey: '2000-b' } });
  assert.equal(res.jsonBody.ok, true);
  assert.equal(env.message('2000-b').status, 'cancelled');
  assert.equal((await act('cancel', { circleId: 'c-ooc', role: 'moderator', body: { rowKey: '2000-b' } })).res.status, 404);
});

test('send now delivers at once and marks it as priority', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'pager-a1', text: 'Jetzt' });
  const { res } = await act('send-now', { body: { rowKey: '1000-a' } });
  assert.equal(res.jsonBody.ok, true);
  const row = env.message('1000-a');
  assert.equal(row.status, 'sent');
  assert.equal(row.kind, 'priority');
  assert.equal(env.iot.sentTo('pager-a1')[0].text, 'Jetzt');
});

test('send now fails: the message waits again', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'pager-a1' });
  const devices = env.t('Devices');
  const list = devices.listEntities;
  devices.listEntities = () => { throw new Error('down'); };
  const { res } = await act('send-now', { body: { rowKey: '1000-a' } });
  devices.listEntities = list;
  assert.equal(res.status, 502);
  const row = env.message('1000-a');
  assert.equal(row.status, 'queued');
  assert.equal(row.kind, '');
});

test('broadcast queues a page message in the own circle', async () => {
  const { res } = await act('broadcast', { circleId: 'c-ooc', role: 'moderator', body: { text: 'Treffen um 8' } });
  assert.equal(res.status, 202);
  const [m] = env.t('Messages').all();
  assert.equal(m.circleId, 'c-ooc');
  assert.equal(m.from, 'admin');
  assert.equal(m.status, 'queued');
});

test('remove: device of another circle is "not found" for a moderator', async () => {
  const other = await act('remove', { circleId: 'c-ooc', role: 'moderator', body: { deviceId: 'pager-a1' } });
  assert.equal(other.res.status, 404);
  const { res } = await act('remove', { circleId: 'c-ooc', role: 'moderator', body: { deviceId: 'pager-b1' } });
  assert.equal(res.jsonBody.reset, true, 'online: remote reset');
  assert.ok(!env.iot.devices.has('pager-b1'));
});

test('overview shows only the own devices; other circles\' listeners only as a number', async () => {
  env.addDevice('pager-op', { connected: true });   // lives in inner, listens everywhere
  env.t('Memberships').put({ partitionKey: '*', rowKey: 'pager-op', role: 'listen' });
  require(src('lib/memberships')).clearCache();
  for (const role of ['moderator', 'operator']) {
    const { res } = await act('overview', { circleId: 'c-ooc', role });
    assert.deepEqual(res.jsonBody.devices.map((d) => d.deviceId), ['pager-b1']);
    assert.equal(res.jsonBody.listeners, 1);
  }
  assert.equal((await act('overview', { circleId: 'inner', role: 'moderator' })).res.jsonBody.listeners, 0, 'not a listener of its own circle');
});
