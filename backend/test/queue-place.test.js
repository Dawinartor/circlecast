// Patch 85: every waiting message of a device with its own place in the queue
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendToken } = require(src('lib/rules'));
const handlers = loadFunctions('functions/send.js');

const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin, outside quiet hours
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', maxWaiting: 3, maxPerDay: 5 });
  env.addDevice('pager-a1', { circleId: 'c-ooc' });
  env.addDevice('pager-b2', { circleId: 'c-ooc' });
});

const tokenOf = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
async function send(id, text) {
  return handlers.get('send')(request({ body: { device: id, token: tokenOf(id), text } }), context());
}
const status = async (id) => (await handlers.get('status')(request({ body: { device: id, token: tokenOf(id) } }), context())).jsonBody;

test('each waiting message gets its own place, not only the first', async (t) => {
  assert.equal((await send('pager-a1', 'Eins')).status, 202);
  t.mock.timers.setTime(T10 + 1000);
  assert.equal((await send('pager-b2', 'Fremd')).status, 202);
  t.mock.timers.setTime(T10 + 2000);
  const res = await send('pager-a1', 'Zwei');
  assert.equal(res.status, 202);
  const list = res.jsonBody.status.waitingList;
  assert.deepEqual(list.map((w) => w.text), ['Eins', 'Zwei']);
  assert.ok(list.every((w) => Number.isInteger(w.position) && w.position > 0), 'each with a place');
  assert.notEqual(list[0].position, list[1].position, 'not the same place twice');
  assert.deepEqual(res.jsonBody.status.waiting, list[0], 'waiting stays the next one (Home Assistant)');
  const s = await status('pager-a1');
  assert.equal(s.waitingList.length, 2);
  assert.equal(s.waitingCount, 2);
});

test('nothing waiting: an empty list', async () => {
  const s = await status('pager-a1');
  assert.deepEqual(s.waitingList, []);
  assert.equal(s.waiting, null);
});
