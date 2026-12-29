// Patch 129: the counters behind the growth rings (lib/rings-store.js), written by the daily cleanup
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const handlers = loadFunctions('functions/cleanup.js');
const store = require(src('lib/rings-store'));
const { ACTIONS } = require(src('lib/circle-admin'));

const at = (iso) => Date.parse(iso);
const RUN = at('2026-12-28T05:30:00Z');   // Monday 06:30 Berlin
let env;
let n = 0;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: RUN });
  env = setup();
  env.addCircle('c-a');
  env.addCircle('c-b');
});
const sent = (iso, fields = {}) => env.addMessage({ rowKey: `${at(iso)}-${String(n++).padStart(6, '0')}`, from: 'pager-a1', circleId: 'c-a', status: 'sent', sentAt: iso, ...fields });
const cleanup = async () => { const c = context(); const res = await handlers.get('manage-cleanup')(request(), c); return { body: res.jsonBody, c }; };
const rows = (id = 'c-a') => Object.fromEntries(env.t('Rings').all().filter((r) => r.partitionKey === id).map((r) => [r.rowKey, r]));

test('counts what appeared for the circle; no announcements, channels, waiting or cancelled ones', async () => {
  sent('2026-12-27T09:10:00Z');
  sent('2026-12-27T09:50:00Z', { source: 'guest', from: 'guest-1' });
  sent('2026-12-27T19:00:00Z', { from: 'admin' });                    // queued by the moderator
  sent('2026-12-27T19:00:00Z', { kind: 'priority', image: true });    // "Jetzt senden"
  sent('2026-12-27T10:00:00Z', { kind: 'instant', from: 'admin' });
  sent('2026-12-27T10:00:00Z', { source: 'channel' });
  sent('2026-12-27T10:00:00Z', { status: 'cancelled' });
  sent('2026-12-27T10:00:00Z', { status: 'queued', sentAt: '' });
  sent('2026-12-27T10:00:00Z', { circleId: 'c-b' });
  await cleanup();
  const day = rows()['d-2026-12-27'];
  assert.equal(day.n, 4);
  const hours = JSON.parse(day.hours);
  assert.deepEqual([hours[10], hours[20], hours[11]], [2, 2, 0], 'hours of Berlin');
  assert.equal(rows()['y-2026'].n, 4);
  assert.equal(rows('c-b')['d-2026-12-27'].n, 1);
  assert.ok(!JSON.stringify(rows()).includes('pager-a1') && !JSON.stringify(rows()).includes('Hallo'), 'no sender, no text');
});

test('the day it appeared in Berlin, also around midnight and in summer; today waits', async () => {
  sent('2026-12-26T22:59:00Z');
  sent('2026-12-26T23:01:00Z');
  sent('2026-12-28T05:00:00Z');
  await cleanup();
  assert.deepEqual(Object.keys(rows()).sort(), ['d-2026-12-26', 'd-2026-12-27', 'meta', 'y-2026']);
  assert.deepEqual([...store.countDays([{ status: 'sent', sentAt: '2026-07-01T22:30:00Z' }])].map(([d, h]) => [d, h.indexOf(1)]), [['2026-07-02', 0]]);
});

test('a second run changes nothing, even when messages are gone meanwhile', async (t) => {
  sent('2026-12-14T06:00:00Z', { rowKey: `${at('2026-12-14T06:00:00Z')}-aaaaaa` });
  sent('2026-12-27T08:00:00Z');
  await cleanup();
  await cleanup();
  t.mock.timers.setTime(RUN + 3 * 86_400_000);
  sent('2026-12-29T08:00:00Z');
  await cleanup();   // two days were missed
  assert.equal(rows()['d-2026-12-14'].n, 1);
  assert.equal(rows()['d-2026-12-29'].n, 1);
  assert.equal(rows()['y-2026'].n, 3);
  assert.deepEqual([rows().meta.since, rows().meta.countedUntil], ['2026-12-14', '2026-12-30']);
  assert.ok(!env.t('Messages').all().some((m) => m.rowKey.endsWith('aaaaaa')), 'counted before it was deleted');
});

test('counting fails: the messages stay for the next run', async () => {
  sent('2026-11-01T08:00:00Z');
  const table = env.t('Rings');
  const create = table.createEntity;
  table.createEntity = async () => { throw new Error('busy'); };
  const { body, c } = await cleanup();
  assert.equal(body.messages, null);
  assert.equal(env.t('Messages').all().length, 1);
  assert.match(c.errors.join('\n'), /Rings: circle c-a not counted: busy/);
  assert.match(c.logs.join('\n'), /Cleanup done/);
  table.createEntity = create;
  assert.equal((await cleanup()).body.messages, 1);
  assert.equal(rows()['d-2026-11-01'].n, 1);
});

test('an interrupted run is finished by the next one', async () => {
  sent('2026-12-26T08:00:00Z'); sent('2026-12-27T08:00:00Z');
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'd-2026-12-26', n: 1, hours: JSON.stringify(new Array(24).fill(0)) });
  await cleanup();
  assert.equal(rows()['y-2026'].n, 2);
});

test('new year: both years are summed', async (t) => {
  t.mock.timers.setTime(at('2027-01-02T05:30:00Z'));
  sent('2026-12-31T22:59:00Z'); sent('2026-12-31T23:01:00Z');
  await cleanup();
  assert.equal(rows()['y-2026'].n, 1);
  assert.equal(rows()['y-2027'].n, 1);
});

test('days older than 5 years go, the sum of their year stays', async () => {
  const day = (d, k) => env.t('Rings').put({ partitionKey: 'c-a', rowKey: `d-${d}`, n: k, hours: '[]' });
  day('2021-12-27', 7); day('2021-12-28', 2); day('2020-05-01', 9);
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'y-2021', n: 900 });
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'meta', since: '2020-05-01', countedUntil: '2026-12-26' });
  sent('2026-12-27T08:00:00Z');
  const { c } = await cleanup();
  assert.ok(!rows()['d-2021-12-27']);
  assert.ok(rows()['d-2021-12-28']);
  assert.ok(rows()['d-2020-05-01'], 'its year is not summed: it stays');
  assert.deepEqual(await store.readYears('c-a'), { 2021: 900, 2026: 1 });
  assert.match(c.logs.join('\n'), /counted 1 day\(s\) for the rings, dropped 1 old/);
});

test('reading: stored days plus the ones since, today included', async (t) => {
  sent('2026-12-20T08:00:00Z'); sent('2026-12-27T08:00:00Z');
  await cleanup();
  t.mock.timers.setTime(at('2026-12-29T12:00:00Z'));
  sent('2026-12-28T08:00:00Z'); sent('2026-12-29T08:00:00Z'); sent('2026-12-29T08:30:00Z');
  const { days, since } = await store.readDays('c-a', '2026-12-21');
  assert.deepEqual([...days].map(([d, h]) => [d, store.sum(h)]).sort(), [['2026-12-27', 1], ['2026-12-28', 1], ['2026-12-29', 2]]);
  assert.equal(since, '2026-12-20');
  assert.deepEqual(await store.readYears('c-a'), { 2026: 5 });
  assert.equal((await store.readDays('c-b', '2026-01-01')).since, null);
});

test('resetting the circle takes the counters, removing its devices does not', async () => {
  sent('2026-12-27T08:00:00Z'); sent('2026-12-27T08:00:00Z', { circleId: 'c-b' });
  await cleanup();
  const { getCircle } = require(src('lib/circles'));
  const act = async (scope, confirm) => ACTIONS.reset({ circle: await getCircle('c-a'), role: 'moderator', body: { scope, confirm }, context: context(), query: new URLSearchParams() });
  await act('pagers', 'ENTFERNEN');
  assert.ok(rows().meta);
  await act('circle', 'ZURÜCKSETZEN');
  assert.deepEqual(rows(), {});
  assert.ok(rows('c-b').meta, 'the other circle keeps its own');
});

test('deleting a circle takes the counters', async () => {
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'meta', since: '2026-12-01', countedUntil: '2026-12-27' });
  const operator = require(src('lib/operator'));
  const res = await operator.OPERATOR_ACTIONS['circle-delete']({ body: { circleId: 'c-a' }, context: context() });
  assert.equal(res.jsonBody.ok, true, JSON.stringify(res));
  assert.deepEqual(rows(), {});
});
