const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const handlers = loadFunctions('functions/cleanup.js');
const operator = require(src('lib/operator'));

const NOW = Date.parse('2026-12-06T05:30:00Z');   // 06:30 Berlin
const DAY = 86_400_000;

let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  env = setup();
});

test('cleanup deletes old sent/cancelled messages, expired PINs and old throttle rows; waiting ones stay', async () => {
  env.addMessage({ rowKey: `${NOW - 20 * DAY}-old`, from: 'p', status: 'sent' });
  env.addMessage({ rowKey: `${NOW - 20 * DAY}-oldc`, from: 'p', status: 'cancelled' });
  env.addMessage({ rowKey: `${NOW - 20 * DAY}-wait`, from: 'p', status: 'queued' });
  env.addMessage({ rowKey: `${NOW - 20 * DAY}-park`, from: 'admin', status: 'parked' });
  env.addMessage({ rowKey: `${NOW - 1 * DAY}-new`, from: 'p', status: 'sent' });
  env.t('Pairings').put({ partitionKey: 'pin', rowKey: '111111', expiresAt: new Date(NOW - 60_000).toISOString() });
  env.t('Pairings').put({ partitionKey: 'pin', rowKey: '222222', expiresAt: new Date(NOW + 60_000).toISOString() });
  env.t('Throttle').put({ partitionKey: 'claim', rowKey: '2026-12-06T03:00-abc', fails: 3 });
  env.t('Throttle').put({ partitionKey: 'claim', rowKey: '2026-12-06T05:29-abc', fails: 1 });
  env.t('Throttle').put({ partitionKey: 'iot', rowKey: '2026-11-20-inner', units: 5 });
  env.t('Throttle').put({ partitionKey: 'iot', rowKey: '2026-12-05-inner', units: 5 });

  const res = await handlers.get('manage-cleanup')(request(), context());
  assert.equal(res.jsonBody.messages, 2);
  assert.equal(res.jsonBody.pairings, 1);
  assert.equal(res.jsonBody.throttle, 2);
  assert.deepEqual(env.t('Messages').all().map((m) => m.rowKey.split('-')[1]).sort(), ['new', 'park', 'wait']);
  assert.ok(env.t('State').get('state', 'heartbeat-cleanup'));
});

test('cleanup removes devices offline for more than 60 days', async () => {
  env.addDevice('pager-old', { createdAt: new Date(NOW - 90 * DAY).toISOString() });
  env.addDevice('pager-new', { createdAt: new Date(NOW - 5 * DAY).toISOString() });
  env.addDevice('pager-on', { connected: true, createdAt: new Date(NOW - 90 * DAY).toISOString() });
  const res = await handlers.get('manage-cleanup')(request(), context());
  assert.equal(res.jsonBody.devices, 1);
  assert.deepEqual(env.t('Devices').all().map((d) => d.rowKey).sort(), ['pager-new', 'pager-on']);
});

test('operator view lists circles, devices and today\'s IoT usage', async () => {
  env.addCircle('c-ooc', { name: 'Only One Coffee' });
  env.addDevice('pager-a1', { connected: true });
  env.addDevice('pager-b1', { circleId: 'c-ooc' });
  env.addMessage({ rowKey: `${NOW - DAY}-a`, from: 'pager-a1', status: 'sent' });
  env.t('Throttle').put({ partitionKey: 'iot', rowKey: '2026-12-06-c-ooc', units: 12 });
  const res = await operator.view({ query: new URLSearchParams(), context: context() });
  const body = res.jsonBody ?? res;
  assert.ok(JSON.stringify(body).includes('pager-b1'));
  assert.ok(JSON.stringify(body).includes('Only One Coffee'));
  assert.equal(body.legacyMessages, 0);
  env.addMessage({ rowKey: `${NOW}-old`, from: 'p', legacy: true });
  assert.equal((await operator.view({ query: new URLSearchParams(), context: context() })).jsonBody.legacyMessages, 1);
});
