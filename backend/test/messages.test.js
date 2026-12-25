const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const messages = require(src('lib/messages'));
const { mapLimit } = require(src('lib/concurrency'));
const { readLatest } = require(src('lib/latest'));
const { runDispatch } = require(src('lib/dispatcher'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));
const { sentTodayCount } = require(src('lib/rules'));
const handlers = loadFunctions('functions/cleanup.js', 'functions/send.js');

const NOON = Date.parse('2026-12-06T11:00:00Z');
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC' });
});

test('createMessage puts a message into its circle\'s partition ("*" for all circles)', async () => {
  await messages.createMessage({ rowKey: '1000-a', from: 'p', circleId: 'c-ooc', status: 'queued' });
  await messages.createMessage({ rowKey: '2000-b', from: 'p', circleId: 'inner', status: 'queued' });
  await assert.rejects(messages.createMessage({ rowKey: '2500-x', from: 'p', status: 'queued' }), /without a circle/);
  await messages.createMessage({ rowKey: '3000-c', from: 'admin', circleId: '*', status: 'sent' });
  assert.deepEqual(env.t('Messages').all().map((m) => [m.partitionKey, m.circleId]).sort(),
    [['*', '*'], ['c-ooc', 'c-ooc'], ['inner', 'inner']]);
});

test('listMessages and getMessage read only the partitions of the given circles (Patch 90)', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1', circleId: 'c-ooc' });
  env.addMessage({ rowKey: '4000-d', from: 'p4', circleId: 'c-ooc', status: 'sent' });
  env.addMessage({ rowKey: '5000-e', from: 'p5', circleId: 'inner' });
  env.t('Messages').filters.length = 0;
  assert.deepEqual((await messages.listMessages({ circleIds: ['c-ooc'], status: 'queued' })).map((m) => m.rowKey), ['1000-a']);
  assert.equal(env.t('Messages').filters.length, 1, 'one query, none for the old partition');
  assert.equal((await messages.listMessages({ status: ['queued', 'sent'] })).length, 3, 'null = every partition');
  assert.equal((await messages.getMessage('c-ooc', '1000-a')).from, 'p1');
  assert.equal(await messages.getMessage('inner', '1000-a'), null);
});

test('send: a new message lands in the sender\'s circle partition and counts for today', async () => {
  const { hashToken, newToken } = require(src('lib/auth'));
  const token = newToken();
  env.addCircle('c-ooc', { name: 'OOC', appsAllowed: true, maxPerDay: 3 });
  env.addDevice('app-abc123', { type: 'app', circleId: 'c-ooc', tokenHash: hashToken(token) });
  env.addMessage({ rowKey: `${NOON - 5000}-x`, from: 'app-abc123', circleId: 'c-ooc', day: '2026-12-06', status: 'sent' });
  const res = await handlers.get('send')(request({ body: { text: 'Hallo OOC' }, headers: { authorization: `Bearer app-abc123:${token}` } }), context());
  assert.equal(res.status, 202);
  const mine = env.t('Messages').all().find((m) => m.text === 'Hallo OOC');
  assert.equal(mine.partitionKey, 'c-ooc');
  assert.equal(await sentTodayCount('app-abc123'), 2);
});

test('latest pointer: written on delivery, rebuilt if missing, gone with the circle reset', async () => {
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true });
  env.addMessage({ rowKey: `${NOON - 9000}-old`, from: 'pager-x', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T09:00:00Z', text: 'älter' });
  env.addMessage({ rowKey: `${NOON - 8000}-i`, from: 'admin', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T10:00:00Z', kind: 'instant', text: 'Durchsage' });
  assert.equal((await readLatest('c-ooc')).text, 'älter', 'rebuilt without announcements');
  assert.ok(env.t('State').get('state', 'latest-c-ooc'));

  env.addMessage({ rowKey: `${NOON - 1000}-new`, from: 'pager-b1', circleId: 'c-ooc', text: 'neu' });
  await runDispatch(context());
  const latest = await readLatest('c-ooc');
  assert.deepEqual([latest.rowKey, latest.text, latest.from], [`${NOON - 1000}-new`, 'neu', 'pager-b1']);

  const c = { circle: await getCircle('c-ooc'), body: { scope: 'circle', confirm: 'ZURÜCKSETZEN' }, context: context(), role: 'moderator' };
  await ACTIONS.reset(c);
  assert.equal(env.t('State').get('state', 'latest-c-ooc'), undefined);
});

test('cleanup deletes expired messages and old pointers, waiting ones stay', async () => {
  env.addMessage({ rowKey: `${NOON - 1000}-w`, from: 'p1', circleId: 'c-ooc' });
  env.addMessage({ rowKey: `${NOON - 20 * 86_400_000}-s`, from: 'p1', circleId: 'c-ooc', status: 'sent' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', messageKey: 'x', sentAt: '2026-11-01T00:00:00Z' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-inner', messageKey: 'y', sentAt: '2026-12-05T00:00:00Z' });
  const ctx = context();
  const res = await handlers.get('manage-cleanup')(request(), ctx);
  assert.equal(res.jsonBody.messages, 1, 'expired sent message in the circle partition');
  assert.ok(env.message(`${NOON - 1000}-w`));
  assert.equal(env.t('State').get('state', 'latest-c-ooc'), undefined);
  assert.ok(env.t('State').get('state', 'latest-inner'));
  assert.match(ctx.logs.join('\n'), /deleted 1 newest-message pointer/);
});

test('announcements note who sent them', async () => {
  env.addDevice('pager-b1', { circleId: 'c-ooc' });
  for (const role of ['operator', 'moderator']) {
    await ACTIONS.instant({ circle: await getCircle('c-ooc'), body: { text: `Von ${role}` }, context: context(), role });
    assert.equal(env.t('State').get('state', 'announce-c-ooc').by, role);
    assert.equal(env.t('Messages').all().find((m) => m.text === `Von ${role}`).by, role);
  }
});

test('mapLimit: order kept, at most n at a time, one failure does not stop the rest', async () => {
  let running = 0;
  let most = 0;
  const results = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setImmediate(r));
    running--;
    if (n === 3) throw new Error('drei');
    return n * 10;
  });
  assert.equal(most, 2);
  assert.deepEqual(results.map((r) => r?.error?.message ?? r), [10, 20, 'drei', 40, 50, 60]);
  assert.deepEqual(await mapLimit([], 5, async () => 1), []);
});
