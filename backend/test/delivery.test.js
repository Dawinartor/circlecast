const { setup, context, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const delivery = require(src('lib/delivery'));
const { sentTodayCount } = require(src('lib/rules'));

let env;
beforeEach(() => {
  env = setup();
  delete process.env.TWIN_ONLY;
  env.addCircle('c-ooc', { name: 'Only One Coffee', tag: 'OOC', color: '#1D9E75' });
  env.addDevice('pager-a1', { connected: true, firmware: 'v0.6.0' });
  env.addDevice('pager-op', { connected: true, firmware: 'v0.5.1' });
  env.t('Memberships').put({ partitionKey: '*', rowKey: 'pager-op', role: 'listen' });
  require(src('lib/memberships')).clearCache();   // operator pager in inner
  env.addDevice('pager-b1', { circleId: 'c-ooc', connected: true, firmware: 'v0.6.0' });
  env.addDevice('ha-b2', { type: 'ha', circleId: 'c-ooc' });
});

test('recipientsFor: own devices plus pagers that receive all circles', async () => {
  const r = await delivery.recipientsFor('c-ooc');
  assert.deepEqual(r.members.map((d) => d.rowKey).sort(), ['ha-b2', 'pager-b1']);
  assert.deepEqual(r.listeners.map((d) => d.rowKey), ['pager-op']);
  const own = await delivery.recipientsFor('inner');
  assert.deepEqual(own.listeners, [], 'not a listener of its own circle');
  assert.equal((await delivery.recipientsFor('*')).members.length, 4);
});

test('sendCircleMessage: C2D and twin; listeners get tag and colour, not counted', async () => {
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-b1', circleId: 'c-ooc', text: 'Kaffee?' }, context());
  assert.deepEqual({ delivered: res.delivered, recipients: res.recipients, listeners: res.listeners }, { delivered: 1, recipients: 1, listeners: 1 });
  const [own] = env.iot.sentTo('pager-b1');
  assert.equal(own.own, true);
  assert.equal(own.circle, undefined);
  const [listener] = env.iot.sentTo('pager-op');
  assert.deepEqual(listener.circle, { tag: 'OOC', color: '#1D9E75' });
  assert.equal(env.iot.desired('pager-op').lastMessage.text, 'Kaffee?');
  assert.equal(env.iot.sentTo('pager-a1').length, 0, 'other circle');
  const units = env.t('Throttle').all().find((r) => r.partitionKey === 'iot');
  assert.match(units.rowKey, /-c-ooc$/);
  assert.equal(units.units, 4, '2 C2D + 2 twin updates');
});

test('TWIN_ONLY: pagers from v0.6.0 only get the twin update', async () => {
  process.env.TWIN_ONLY = 'true';
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'pager-a1', text: 'Nur Twin' }, context());
  assert.equal(env.iot.sentTo('pager-a1').length, 0);
  assert.equal(env.iot.desired('pager-a1').lastMessage.text, 'Nur Twin');
  assert.equal(env.iot.sentTo('pager-op').length, 1, 'v0.5.1 still gets C2D');
  assert.equal(res.delivered, 2);
  assert.equal(res.twinOnly, 1);
  delete process.env.TWIN_ONLY;
});

test('a pager that fails is not counted as delivered', async () => {
  env.iot.failSend.add('pager-b1');
  env.iot.failTwin.add('pager-b1');
  const ctx = context();
  const res = await delivery.sendCircleMessage({ rowKey: '1000-a', from: 'ha-b2', circleId: 'c-ooc', text: 'x' }, ctx);
  assert.equal(res.delivered, 0);
  assert.match(ctx.warnings.join('\n'), /Not delivered to pager-b1/);
});

test('deliverToAll "*": every device, no listeners', async () => {
  const res = await delivery.deliverToAll(() => JSON.stringify({ text: 'Alle' }), context(), { circleId: '*' });
  assert.equal(res.recipients, 3);
  assert.equal(env.iot.sentTo('pager-op')[0].circle, undefined);
});

test('sentTodayCount: a device ID with a quote cannot widen the query (odata)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T11:00:00Z') });
  env.addMessage({ rowKey: '1000-a', from: 'pager-a1', day: '2026-12-06', status: 'sent' });
  env.addMessage({ rowKey: '2000-b', from: 'pager-a1', day: '2026-12-06', status: 'cancelled' });
  env.addMessage({ rowKey: '3000-c', from: 'pager-b1', day: '2026-12-06', status: 'sent' });
  assert.equal(await sentTodayCount('pager-a1'), 1);
  assert.equal(await sentTodayCount("x' or from ne 'y"), 0);
  assert.ok(env.t('Messages').filters.some((f) => f.includes("from eq 'x'' or from ne ''y'")));
});
