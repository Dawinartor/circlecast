const { setup, context, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { runDispatch, dispatchCircle } = require(src('lib/dispatcher'));
const { getCircle } = require(src('lib/circles'));
const queue = require(src('lib/queue'));

const NOON = Date.parse('2026-12-06T11:00:00Z');   // 12:00 Berlin, outside quiet hours

let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75' });
  env.addDevice('pager-a1', { connected: true });                       // inner
  env.addDevice('pager-a2', { connected: true });                       // inner
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true });    // OOC
});

test('one due message per circle goes out, the sender gets it marked as own', async () => {
  env.addMessage({ rowKey: `${NOON - 2000}-a`, from: 'pager-a1', text: 'Hallo inner' });
  env.addMessage({ rowKey: `${NOON - 1000}-b`, from: 'pager-b1', circleId: 'c-ooc', text: 'Hallo OOC' });
  env.addMessage({ rowKey: `${NOON - 500}-c`, from: 'pager-a2', text: 'Zweite inner' });
  const ctx = context();
  await runDispatch(ctx);

  const m = (rk) => env.t('Messages').get('msg', rk);
  assert.equal(m(`${NOON - 2000}-a`).status, 'sent');
  assert.equal(m(`${NOON - 2000}-a`).delivered, 2);
  assert.equal(m(`${NOON - 1000}-b`).status, 'sent');
  assert.equal(m(`${NOON - 500}-c`).status, 'queued', 'gap: only one per circle and run');

  assert.equal(env.iot.sentTo('pager-a1')[0].own, true);
  assert.equal(env.iot.sentTo('pager-a2')[0].own, false);
  assert.equal(env.iot.sentTo('pager-b1')[0].text, 'Hallo OOC');
  assert.equal(env.iot.desired('pager-a2').lastMessage.text, 'Hallo inner');
  assert.ok(env.t('State').get('state', 'lastSent-inner'));
  assert.ok(env.t('State').get('state', 'heartbeat-dispatch'));
});

test('the gap since the last message is kept', async (t) => {
  await queue.saveLastSent('inner', { at: new Date(NOON - 10 * 60_000).toISOString(), from: 'pager-a2', turns: [] });
  env.addMessage({ rowKey: `${NOON - 1000}-a`, from: 'pager-a1' });
  await runDispatch(context());
  assert.equal(env.t('Messages').get('msg', `${NOON - 1000}-a`).status, 'queued', '10 of 60 minutes');

  t.mock.timers.setTime(NOON + 50 * 60_000);
  await runDispatch(context());
  assert.equal(env.t('Messages').get('msg', `${NOON - 1000}-a`).status, 'sent');
});

test('nothing goes out during quiet hours, parked messages still come back', async (t) => {
  t.mock.timers.setTime(Date.parse('2026-12-06T22:30:00Z'));   // 23:30 Berlin
  env.addMessage({ rowKey: `${NOON}-a`, from: 'pager-a1' });
  env.addMessage({ rowKey: `${NOON}-p`, from: 'admin', status: 'parked', parkedUntil: new Date(NOON).toISOString() });
  await runDispatch(context());
  assert.equal(env.t('Messages').get('msg', `${NOON}-a`).status, 'queued');
  assert.equal(env.t('Messages').get('msg', `${NOON}-p`).status, 'queued');
  assert.equal(env.iot.sent.length, 0);
});

test('a message cancelled between reading and sending is not delivered (Patch 71b)', async () => {
  env.addMessage({ rowKey: `${NOON - 1000}-a`, from: 'pager-a1' });
  const circle = await getCircle('inner');
  const read = (await queue.queuedByCircle()).get('inner');   // dispatch has read the queue ...
  // ... and a moderator cancels the message in this moment
  await env.t('Messages').updateEntity({ partitionKey: 'msg', rowKey: `${NOON - 1000}-a`, status: 'cancelled' }, 'Merge');
  const ctx = context();
  assert.equal(await dispatchCircle(circle, read, ctx), 'skipped');
  assert.equal(env.iot.sent.length, 0);
  assert.equal(env.t('Messages').get('msg', `${NOON - 1000}-a`).status, 'cancelled');
  assert.match(ctx.logs.join('\n'), /dispatch skipped/);
});

test('"send now" in the same moment: the timer does not send it a second time', async () => {
  env.addMessage({ rowKey: `${NOON - 1000}-a`, from: 'pager-a1' });
  const circle = await getCircle('inner');
  const read = (await queue.queuedByCircle()).get('inner');
  assert.equal(await queue.claimForSending(read[0], { kind: 'priority' }), true);   // "Jetzt senden" was faster
  assert.equal(await dispatchCircle(circle, read, context()), 'skipped');
});

test('if the delivery fails, the message waits again', async () => {
  env.addMessage({ rowKey: `${NOON - 1000}-a`, from: 'pager-a1' });
  // Make the delivery itself throw (e.g. the Devices table unreachable)
  const devices = env.t('Devices');
  const list = devices.listEntities;
  devices.listEntities = () => { throw new Error('storage down'); };
  const ctx = context();
  await runDispatch(ctx);
  devices.listEntities = list;
  assert.equal(env.t('Messages').get('msg', `${NOON - 1000}-a`).status, 'queued');
  assert.match(ctx.errors.join('\n'), /Dispatch for circle inner failed: storage down/);
});

test('a paused circle sends nothing', async () => {
  env.addCircle('c-ooc', { name: 'OOC', status: 'paused' });
  env.addMessage({ rowKey: `${NOON - 1000}-b`, from: 'pager-b1', circleId: 'c-ooc' });
  await runDispatch(context());
  assert.equal(env.t('Messages').get('msg', `${NOON - 1000}-b`).status, 'queued');
});
