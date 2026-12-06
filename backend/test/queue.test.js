const { setup, src } = require('./helpers');
const { test, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const queue = require(src('lib/queue'));

const msg = (rowKey, from, extra = {}) => ({ rowKey, from, createdAt: new Date(Number(rowKey.split('-')[0])).toISOString(), ...extra });

let env;
beforeEach(() => { env = setup(); });

test('pickNext "order" takes the first in queue order', () => {
  const q = [msg('1000-a', 'p1'), msg('2000-b', 'p2')];
  assert.equal(queue.pickNext(q, { mode: 'order' }).rowKey, '1000-a');
  assert.equal(queue.pickNext([], { mode: 'order' }), null);
});

test('pickNext "fair": the sender who waited longest since their last message goes first', () => {
  const q = [msg('1000-a', 'p1'), msg('2000-b', 'p1'), msg('3000-c', 'p2'), msg('4000-d', 'p3')];
  // never had a message out -> first; p3 before p2 because p2 had one more recently
  assert.equal(queue.pickNext(q, { mode: 'fair' }, ['p1', 'p2']).rowKey, '4000-d');
  assert.equal(queue.pickNext(q, { mode: 'fair' }, ['p2', 'p3', 'p1']).rowKey, '3000-c');
  // each sender's own messages stay in order
  assert.equal(queue.pickNext(q, { mode: 'fair' }, ['p1', 'p2', 'p3']).rowKey, '1000-a');
});

test('pickNext "random": overdue messages first, otherwise weighted by waiting time', () => {
  const now = 100 * 3600_000;
  const old = msg(`${now - 13 * 3600_000}-old`, 'p1');
  const fresh = msg(`${now - 60_000}-new`, 'p2');
  assert.equal(queue.pickNext([fresh, old], { mode: 'random' }, [], now, () => 0.99).rowKey, old.rowKey);
  const a = msg(`${now - 9 * 60_000}-a`, 'p1');   // weight 10
  const b = msg(`${now - 0}-b`, 'p2');            // weight 1
  assert.equal(queue.pickNext([a, b], { mode: 'random' }, [], now, () => 0).rowKey, a.rowKey);
  assert.equal(queue.pickNext([a, b], { mode: 'random' }, [], now, () => 0.95).rowKey, b.rowKey);
});

test('predictedOrder: exact for order and fair, unknown for random', () => {
  const q = [msg('1000-a', 'p1'), msg('2000-b', 'p1'), msg('3000-c', 'p2')];
  assert.deepEqual(queue.predictedOrder(q, { mode: 'order' }).map((m) => m.rowKey), ['1000-a', '2000-b', '3000-c']);
  assert.deepEqual(queue.predictedOrder(q, { mode: 'fair' }, []).map((m) => m.rowKey), ['1000-a', '3000-c', '2000-b']);
  assert.equal(queue.predictedOrder(q, { mode: 'random' }), null);
});

test('schedule: one slot per gap, skipping quiet hours', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T19:30:00Z') });   // 20:30 Berlin
  const q = [msg('1-a', 'p1'), msg('2-b', 'p1'), msg('3-c', 'p1')];
  const etas = queue.schedule(q, { mode: 'order', gap: 60 }, { at: null });
  assert.deepEqual(etas.map((e) => e.eta), [
    '2026-12-06T19:30:00.000Z',   // now
    '2026-12-06T20:30:00.000Z',   // 21:30 Berlin
    '2026-12-07T06:00:00.000Z',   // 22:30 is quiet -> 7:00 Berlin
  ]);
});

test('releaseDueParked puts due messages at the front of their circle', async () => {
  const now = Date.now();
  env.addMessage({ rowKey: `${now - 5000}-q`, from: 'p1', status: 'queued' });
  env.addMessage({ rowKey: `${now - 9000}-due`, from: 'admin', status: 'parked', parkedUntil: new Date(now - 1000).toISOString() });
  env.addMessage({ rowKey: `${now - 8000}-later`, from: 'admin', status: 'parked', parkedUntil: new Date(now + 60_000).toISOString() });
  env.addMessage({ rowKey: `${now - 7000}-open`, from: 'admin', status: 'parked', parkedUntil: '' });
  assert.equal(await queue.releaseDueParked(now), 1);
  const queued = await queue.queuedMessages('inner');
  assert.deepEqual(queued.map((m) => m.rowKey), [`${now - 9000}-due`, `${now - 5000}-q`]);
});

test('queuedByCircle groups messages, those without circleId belong to "inner"', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1' });
  env.addMessage({ rowKey: '2000-b', from: 'p2', circleId: 'c-1' });
  env.addMessage({ rowKey: '3000-c', from: 'p3', circleId: 'inner' });
  env.addMessage({ rowKey: '4000-d', from: 'p4', status: 'sent' });
  const byCircle = await queue.queuedByCircle();
  assert.deepEqual(byCircle.get('inner').map((m) => m.rowKey), ['1000-a', '3000-c']);
  assert.deepEqual(byCircle.get('c-1').map((m) => m.rowKey), ['2000-b']);
});

test('claimForSending wins once; a changed message is not claimed', async () => {
  const m = env.addMessage({ rowKey: '1000-a', from: 'p1' });
  assert.equal(await queue.claimForSending(m), true);
  assert.equal(env.t('Messages').get('msg', '1000-a').status, 'sent');
  assert.equal(await queue.claimForSending(m), false, 'same ETag again: someone else has it');

  const n = env.addMessage({ rowKey: '2000-b', from: 'p1' });
  await env.t('Messages').updateEntity({ partitionKey: 'msg', rowKey: '2000-b', status: 'cancelled' }, 'Merge');
  assert.equal(await queue.claimForSending(n), false, 'cancelled meanwhile');
  assert.equal(env.t('Messages').get('msg', '2000-b').status, 'cancelled');
});

test('releaseClaim puts the message back as it was', async () => {
  const m = env.addMessage({ rowKey: '1000-a', from: 'p1' });
  await queue.claimForSending(m, { kind: 'priority' });
  await queue.releaseClaim(m);
  const row = env.t('Messages').get('msg', '1000-a');
  assert.equal(row.status, 'queued');
  assert.equal(row.kind, '');
  assert.equal(row.sentAt, '');
});

test('a status with a quote cannot widen the query (odata)', async () => {
  env.addMessage({ rowKey: '1000-a', from: 'p1' });
  const parked = await queue.parkedMessages(null);
  assert.equal(parked.length, 0);
  assert.ok(env.t('Messages').filters.every((f) => f.includes("status eq 'parked'")));
});
