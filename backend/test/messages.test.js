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
  await messages.createMessage({ rowKey: '2000-b', from: 'p', status: 'queued' });
  await messages.createMessage({ rowKey: '3000-c', from: 'admin', circleId: '*', status: 'sent' });
  assert.deepEqual(env.t('Messages').all().map((m) => [m.partitionKey, m.circleId]).sort(),
    [['*', '*'], ['c-ooc', 'c-ooc'], ['inner', 'inner']]);
});

test('listMessages reads the circle partition plus the old one, filtered by circle', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1', circleId: 'c-ooc' });
  env.addMessage({ rowKey: '2000-b', from: 'p2', circleId: 'c-ooc', legacy: true });
  env.addMessage({ rowKey: '3000-c', from: 'p3', legacy: true });   // old row without circleId = inner
  env.addMessage({ rowKey: '4000-d', from: 'p4', circleId: 'c-ooc', status: 'sent' });
  const ooc = await messages.listMessages({ circleIds: ['c-ooc'], status: 'queued' });
  assert.deepEqual(ooc.map((m) => m.rowKey).sort(), ['1000-a', '2000-b']);
  const inner = await messages.listMessages({ circleIds: ['inner'] });
  assert.deepEqual(inner.map((m) => m.rowKey), ['3000-c']);
  assert.equal((await messages.listMessages({ status: ['queued', 'sent'] })).length, 4, 'null = every partition');
});

test('without old rows the old partition is checked only once in a while', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1' });
  await messages.listMessages({ circleIds: ['inner'] });
  await messages.listMessages({ circleIds: ['inner'] });
  const legacyQueries = env.t('Messages').filters.filter((f) => f.includes("PartitionKey eq 'msg'"));
  assert.equal(legacyQueries.length, 1);
});

test('getMessage finds old rows, but only for their own circle', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1', circleId: 'c-ooc', legacy: true });
  assert.equal((await messages.getMessage('c-ooc', '1000-a')).partitionKey, 'msg');
  assert.equal(await messages.getMessage('inner', '1000-a'), null);
  env.addMessage({ rowKey: '2000-b', from: 'p1', circleId: 'c-ooc' });
  assert.equal((await messages.getMessage('c-ooc', '2000-b')).partitionKey, 'c-ooc');
});

test('moveLegacyWaiting moves queued and parked rows, safe to run twice', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1', circleId: 'c-ooc', legacy: true, order: 5 });
  env.addMessage({ rowKey: '2000-b', from: 'admin', status: 'parked', parkedUntil: '', legacy: true });
  env.addMessage({ rowKey: '3000-c', from: 'p1', status: 'sent', legacy: true });
  assert.equal(await messages.moveLegacyWaiting(), 2);
  const a = env.message('1000-a');
  assert.equal(a.partitionKey, 'c-ooc');
  assert.equal(a.order, 5);
  assert.equal(env.message('2000-b').partitionKey, 'inner');
  assert.equal(env.message('3000-c').partitionKey, 'msg', 'sent ones expire where they are');
  assert.equal(await messages.moveLegacyWaiting(), 0);
  assert.equal(env.t('Messages').all().length, 3);
});

test('a copy left by an interrupted move is not duplicated', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1', legacy: true });
  env.addMessage({ rowKey: '1000-a', from: 'p1' });   // copy already there, old row not yet deleted
  assert.equal(await messages.moveLegacyWaiting(), 1);
  assert.deepEqual(env.t('Messages').all().map((m) => m.partitionKey), ['inner']);
});

test('dispatch still delivers a message waiting in the old partition', async () => {
  env.addDevice('pager-a1', { connected: true });
  env.addMessage({ rowKey: `${NOON - 1000}-a`, from: 'pager-a1', legacy: true, text: 'Alt' });
  const ctx = context();
  await runDispatch(ctx);
  assert.equal(env.message(`${NOON - 1000}-a`).status, 'sent');
  assert.equal(env.iot.sentTo('pager-a1')[0].text, 'Alt');
  assert.match(ctx.logs.join('\n'), /dispatch run: 1 circle\(s\) sent in \d+ ms/);
});

test('send: a new message lands in the sender\'s circle partition and counts for today', async () => {
  const { hashToken, newToken } = require(src('lib/auth'));
  const token = newToken();
  env.addCircle('c-ooc', { name: 'OOC', appsAllowed: true, maxPerDay: 3 });
  env.addDevice('app-abc123', { type: 'app', circleId: 'c-ooc', tokenHash: hashToken(token) });
  env.addMessage({ rowKey: `${NOON - 5000}-x`, from: 'app-abc123', circleId: 'c-ooc', day: '2026-12-06', status: 'sent', legacy: true });
  const res = await handlers.get('send')(request({ body: { text: 'Hallo OOC' }, headers: { authorization: `Bearer app-abc123:${token}` } }), context());
  assert.equal(res.status, 202);
  const mine = env.t('Messages').all().find((m) => m.text === 'Hallo OOC');
  assert.equal(mine.partitionKey, 'c-ooc');
  assert.equal(await sentTodayCount('app-abc123'), 2, 'old and new partition');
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

test('cleanup moves old waiting rows and deletes old pointers', async () => {
  env.addMessage({ rowKey: `${NOON - 1000}-w`, from: 'p1', circleId: 'c-ooc', legacy: true });
  env.addMessage({ rowKey: `${NOON - 20 * 86_400_000}-s`, from: 'p1', circleId: 'c-ooc', status: 'sent' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', messageKey: 'x', sentAt: '2026-11-01T00:00:00Z' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-inner', messageKey: 'y', sentAt: '2026-12-05T00:00:00Z' });
  const ctx = context();
  const res = await handlers.get('manage-cleanup')(request(), ctx);
  assert.equal(res.jsonBody.messages, 1, 'expired sent message in the circle partition');
  assert.equal(env.message(`${NOON - 1000}-w`).partitionKey, 'c-ooc');
  assert.equal(env.t('State').get('state', 'latest-c-ooc'), undefined);
  assert.ok(env.t('State').get('state', 'latest-inner'));
  assert.match(ctx.logs.join('\n'), /moved 1 waiting message\(s\).*deleted 1 newest-message pointer/);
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
