// Patch 75: ranks, protection time, held messages on pagers
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const priority = require(src('lib/priority'));
const { runDispatch } = require(src('lib/dispatcher'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));
const { sendToken } = require(src('lib/rules'));
const handlers = loadFunctions('functions/send.js');

const MIN = 60_000;
const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin, outside quiet hours
const at = (min) => T10 + min * MIN;

// ---------- Pure rules ----------

const opAnn = { kind: 'instant', by: 'operator' };
const modAnn = { kind: 'instant', by: 'moderator' };
const circleMsg = { source: 'member' };
const guestMsg = { source: 'guest' };
const channelMsg = { source: 'channel' };

test('rankOf: announcements 4/3, the preferred kind 2, the other 1', () => {
  const circleFirst = {};
  const channelFirst = { priority: 'channel' };
  assert.equal(priority.rankOf(opAnn, circleFirst), 4);
  assert.equal(priority.rankOf(modAnn, channelFirst), 3);
  assert.equal(priority.rankOf({ kind: 'instant' }, circleFirst), 3, 'old announcement without "by"');
  assert.equal(priority.rankOf(circleMsg, circleFirst), 2);
  assert.equal(priority.rankOf(guestMsg, circleFirst), 2, 'guests belong to the circle');
  assert.equal(priority.rankOf(channelMsg, circleFirst), 1);
  assert.equal(priority.rankOf(circleMsg, channelFirst), 1);
  assert.equal(priority.rankOf(channelMsg, channelFirst), 2);
});

test('protection times: 60/30/30/0 minutes, from the app settings', (t) => {
  assert.deepEqual([4, 3, 2, 1].map(priority.protectMinutes), [60, 30, 30, 0]);
  process.env.PROTECT_OPERATOR_MIN = '3';
  t.after(() => delete process.env.PROTECT_OPERATOR_MIN);
  assert.equal(priority.protectMinutes(4), 3);
});

test('decide: every rank against every shown rank, inside and outside the protection', () => {
  const msgs = { 4: opAnn, 3: modAnn, 2: circleMsg, 1: channelMsg };
  for (const shown of [1, 2, 3, 4]) {
    for (const rank of [1, 2, 3, 4]) {
      const device = { shownRank: shown, shownUntil: new Date(at(30)).toISOString() };
      const inside = priority.decide(device, msgs[rank], at(10));
      const want = rank >= shown ? 'deliver' : rank === 1 ? 'drop' : 'hold';
      assert.equal(inside, want, `rank ${rank} on shown ${shown}`);
      assert.equal(priority.decide(device, msgs[rank], at(31)), 'deliver', 'after the protection');
    }
  }
  const device = { shownRank: 4, shownUntil: new Date(at(60)).toISOString() };
  assert.equal(priority.decide(device, circleMsg, at(60) - 1), 'hold');
  assert.equal(priority.decide(device, circleMsg, at(60)), 'deliver', 'exactly at shownUntil');
  assert.equal(priority.decide({}, channelMsg, at(0)), 'deliver', 'nothing shown yet');
  // With "channel" first, a circle message is the other kind: held, never dropped
  const channelFirst = { priority: 'channel', shownRank: 2, shownUntil: new Date(at(30)).toISOString() };
  assert.equal(priority.decide(channelFirst, circleMsg, at(10)), 'hold');
});

test('held place: higher rank wins, on the same rank the newer one', () => {
  const a = { rank: 2, rowKey: '100-a' };
  assert.ok(priority.better({ rank: 3, rowKey: '050-x' }, a));
  assert.ok(!priority.better({ rank: 2, rowKey: '090-x' }, a));
  assert.ok(priority.better({ rank: 2, rowKey: '200-x' }, a));
  assert.ok(priority.better(a, null));
});

// ---------- Through dispatch and the announcements ----------

let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addDevice('pager-a1', { connected: true });   // inner
  env.addDevice('pager-a2', { connected: true });   // inner
  env.addDevice('app-a3abcd', { type: 'app' });      // inner
});

async function announce(role, text, circleId = 'inner') {
  const c = { circle: await getCircle(circleId, { fresh: true }), body: { text }, query: new URLSearchParams(), context: context(), role };
  return (await ACTIONS.instant(c)).jsonBody;
}
const lastText = (id) => env.iot.desired(id)?.lastMessage?.text;
const shownTexts = (id) => env.iot.sentTo(id).map((p) => p.text);
const row = (id) => env.t('Devices').get('device', id);
function queueMessage(rowKey, text, from = 'pager-a2') {
  return env.addMessage({ rowKey, from, text, createdAt: new Date(Date.now()).toISOString() });
}

test('operator announcement at 10:00, friend message at 10:20 held, delivered at 11:00', async (t) => {
  await announce('operator', 'Wartung');
  assert.deepEqual(shownTexts('pager-a1'), ['Wartung']);
  assert.equal(row('pager-a1').shownRank, 4);

  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f`, 'Kaffee?');
  await runDispatch(context());
  const msg = env.message(`${at(20)}-f`);
  assert.equal(msg.status, 'sent');
  assert.equal(msg.held, 2, 'both pagers hold it');
  assert.equal(msg.delivered, 0, 'no pager yet (the app has no push in the tests)');
  assert.equal(msg.recipients, 3);
  assert.equal(lastText('pager-a1'), undefined, 'not on the pager, not in its twin');
  assert.match(row('pager-a1').heldMessage, new RegExp(`${at(20)}-f`));

  t.mock.timers.setTime(at(59));
  await runDispatch(context());
  assert.equal(lastText('pager-a1'), undefined, 'still protected');

  t.mock.timers.setTime(at(60));
  const ctx = context();
  await runDispatch(ctx);
  assert.equal(lastText('pager-a1'), 'Kaffee?');
  assert.equal(lastText('pager-a2'), 'Kaffee?');
  assert.equal(env.iot.desired('pager-a2').lastMessage.own, true, 'own message stays marked');
  assert.equal(row('pager-a1').heldMessage, '');
  assert.equal(row('pager-a1').shownRank, 2, 'now protected by the friend message');
  assert.equal(env.message(`${at(20)}-f`).delivered, 2);
  assert.equal(env.message(`${at(20)}-f`).held, 0);
  assert.ok(ctx.logs.some((l) => l.includes('2 held message(s) delivered')));

  await runDispatch(context());
  assert.equal(env.iot.sentTo('pager-a1').filter((p) => p.text === 'Kaffee?').length, 1, 'only once');
});

test('moderator announcement within the operator\'s protection waits, a second operator one goes at once', async (t) => {
  await announce('operator', 'Eins');
  t.mock.timers.setTime(at(10));
  const mod = await announce('moderator', 'Moderator');
  assert.equal(mod.held, 2);
  assert.deepEqual(shownTexts('pager-a1'), ['Eins']);

  t.mock.timers.setTime(at(30));
  await announce('operator', 'Zwei');
  assert.deepEqual(shownTexts('pager-a1'), ['Eins', 'Zwei']);
  assert.equal(row('pager-a1').shownUntil, new Date(at(90)).toISOString(), 'protection until 11:30');

  t.mock.timers.setTime(at(60));
  await runDispatch(context());
  assert.deepEqual(shownTexts('pager-a1'), ['Eins', 'Zwei'], 'not yet: extended');

  t.mock.timers.setTime(at(90));
  await runDispatch(context());
  const last = env.iot.sentTo('pager-a1').at(-1);
  assert.equal(last.text, 'Moderator');
  assert.equal(last.showSeconds, 180, 'shown as an announcement again');
});

test('held place: the moderator announcement beats a friend message, the newer of two friend messages wins', async (t) => {
  await announce('operator', 'Betreiber');
  t.mock.timers.setTime(at(5));
  queueMessage(`${at(5)}-f1`, 'Erste');
  await runDispatch(context());
  t.mock.timers.setTime(at(10));
  await announce('moderator', 'Moderator');
  assert.match(row('pager-a1').heldMessage, /"rank":3/);

  t.mock.timers.setTime(at(70));   // the operator's 60 minutes are over
  await runDispatch(context());
  assert.equal(env.iot.sentTo('pager-a1').at(-1).text, 'Moderator', 'the higher rank, the friend message is gone for this pager');

  // Two friend messages within a moderator protection: the newer one is kept
  for (const id of ['pager-a1', 'pager-a2']) env.t('Devices').put({ ...row(id), shownRank: 3, shownUntil: new Date(at(200)).toISOString(), heldMessage: '' });
  queueMessage(`${at(70)}-f2`, 'Zweite');
  await runDispatch(context());
  t.mock.timers.setTime(at(140));
  queueMessage(`${at(140)}-f3`, 'Dritte');
  await runDispatch(context());
  assert.equal(env.message(`${at(140)}-f3`).status, 'sent');
  assert.match(row('pager-a1').heldMessage, new RegExp(`${at(140)}-f3`));
});

test('a pager that just got its held message counts as served: the circle waits a run', async (t) => {
  await announce('operator', 'Wartung');
  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f1`, 'Erste');
  await runDispatch(context());
  t.mock.timers.setTime(at(80));   // protection over and the gap since 10:20 too
  queueMessage(`${at(80)}-f2`, 'Zweite');
  const ctx = context();
  await runDispatch(ctx);
  assert.equal(lastText('pager-a1'), 'Erste');
  assert.equal(env.message(`${at(80)}-f2`).status, 'queued');
  assert.ok(ctx.logs.some((l) => l.includes('dispatch deferred circle inner')));
});

test('a held message deleted meanwhile: the place is cleared, nothing is delivered', async (t) => {
  await announce('operator', 'Wartung');
  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f`, 'Weg');
  await runDispatch(context());
  await env.t('Messages').deleteEntity('inner', `${at(20)}-f`);
  t.mock.timers.setTime(at(60));
  await runDispatch(context());
  assert.equal(row('pager-a1').heldMessage, '');
  assert.equal(lastText('pager-a1'), undefined);
});

test('two runs at once: only one takes the held message (ETag)', async (t) => {
  await announce('operator', 'Wartung');
  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f`, 'Einmal');
  await runDispatch(context());
  t.mock.timers.setTime(at(60));
  const stale = { ...row('pager-a1') };
  assert.ok(await priority.takeHeld(stale));
  assert.equal(await priority.takeHeld(stale), null, 'the same row as read: already taken');
});

test('apps are not held: they get everything at once', async (t) => {
  await announce('operator', 'Wartung');
  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f`, 'Kaffee?');
  await runDispatch(context());
  assert.equal(row('app-a3abcd').heldMessage, undefined);
  assert.equal(row('app-a3abcd').shownRank, undefined);
});

test('history shows how many pagers get it later', async (t) => {
  await announce('operator', 'Wartung');
  t.mock.timers.setTime(at(20));
  queueMessage(`${at(20)}-f`, 'Kaffee?');
  await runDispatch(context());
  const c = { circle: await getCircle('inner'), body: {}, query: new URLSearchParams(), context: context(), role: 'moderator' };
  const h = (await ACTIONS.overview(c)).jsonBody.history.find((m) => m.text === 'Kaffee?');
  assert.equal(h.held, 2);
});

// ---------- Setting ----------

test('settings: the device sets its own priority, wrong values and guests refused', async () => {
  const token = sendToken(env.iot.devices.get('pager-a1').authentication.symmetricKey.primaryKey);
  const set = (body) => handlers.get('settings')(request({ body }), context());
  assert.equal((await set({ device: 'pager-a1', token, priority: 'channel' })).jsonBody.priority, 'channel');
  assert.equal(row('pager-a1').priority, 'channel');
  assert.equal(row('pager-a2').priority, undefined, 'only the own device');
  assert.equal((await set({ device: 'pager-a1', token, priority: 'alles' })).status, 400);
  assert.equal((await set({ device: 'pager-a1', token: 'x'.repeat(16), priority: 'circle' })).status, 403);
  const status = await handlers.get('status')(request({ body: { device: 'pager-a1', token, details: true } }), context());
  assert.equal(status.jsonBody.settings.priority, 'channel');
});
