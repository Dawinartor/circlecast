// Patch 73: welcome text for newly paired devices, guest send links
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createPin } = require(src('lib/pins'));
const { renewModToken } = require(src('lib/mod-token'));
const { recipientsFor } = require(src('lib/delivery'));
const { saveCircle } = require(src('lib/circles'));
const handlers = loadFunctions('functions/claim.js', 'functions/device.js', 'functions/send.js', 'functions/manage.js', 'functions/mod.js', 'functions/cleanup.js');

const call = (name, opts = {}) => handlers.get(name)({ ...request(opts), url: 'https://cc.test/api/x', params: opts.params ?? {} }, context());
const claim = (body) => call('claim', { body, headers: { 'x-forwarded-for': '1.2.3.4' } });
const latest = (headers) => call('device-latest', { method: 'GET', headers });

let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', appsAllowed: true, welcomeText: 'Schön, dass du da bist!' });
  env.addCircle('c-two', { name: 'Zwei', appsAllowed: true });
});

// ---------- Welcome ----------

test('welcome: a new pager gets it as lastMessage in its twin, nothing in Messages', async () => {
  const { pin, deviceId } = await createPin('c-ooc');
  await claim({ pin, type: 'pager' });
  const last = env.iot.desired(deviceId).lastMessage;
  assert.equal(last.text, 'Schön, dass du da bist!');
  assert.match(last.id, /^\d+-welcome$/);
  assert.equal(last.own, false);
  assert.equal(env.iot.desired(deviceId).retentionDays, 14, 'the rest of the twin as before');
  assert.equal(env.t('Messages').all().length, 0);
});

test('welcome: empty text sends nothing', async () => {
  const { pin, deviceId } = await createPin('c-two');
  await claim({ pin, type: 'pager' });
  assert.equal(env.iot.desired(deviceId).lastMessage, undefined);
});

test('welcome: the app gets it from latest until the first real message', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  env.addMessage({ rowKey: '1000-a', from: 'pager-x', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-05T10:00:00Z', text: 'gestern' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', messageKey: '1000-a', text: 'gestern', from: 'pager-x', sentAt: '2026-12-05T10:00:00Z' });
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await claim({ pin, type: 'app' });
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };

  const first = await latest(headers);
  assert.deepEqual(first.jsonBody.message, { id: `welcome-${dev.deviceId}-${Date.parse('2026-12-06T10:00:00Z')}`, text: 'Schön, dass du da bist!', own: false, at: '2026-12-06T10:00:00.000Z' });
  assert.equal((await latest({ ...headers, 'if-none-match': first.headers.ETag })).status, 304);

  t.mock.timers.setTime(Date.parse('2026-12-06T11:00:00Z'));
  env.addMessage({ rowKey: '2000-b', from: 'pager-x', circleId: 'c-ooc', status: 'sent', sentAt: '2026-12-06T11:00:00Z', text: 'neu' });
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', messageKey: '2000-b', text: 'neu', from: 'pager-x', sentAt: '2026-12-06T11:00:00Z' });
  const next = await latest({ ...headers, 'if-none-match': first.headers.ETag });
  assert.equal(next.status ?? 200, 200);
  assert.equal(next.jsonBody.message.text, 'neu');
});

test('welcome: no Messages row, daily count of the new device unchanged', async () => {
  const { pin } = await createPin('c-ooc');
  const { jsonBody: dev } = await claim({ pin, type: 'app' });
  const status = await call('status', { headers: { authorization: `Bearer ${dev.deviceId}:${dev.token}` }, body: {} });
  assert.equal(status.jsonBody.sentToday, 0);
  assert.equal(env.t('Messages').all().length, 0);
});

test('welcome text: checked like a message, set on the operator page', async () => {
  assert.match((await saveCircle('c-two', { welcomeText: 'x'.repeat(200) })).error, /Willkommensnachricht/);
  assert.equal((await saveCircle('c-two', { welcomeText: '  Hallo  ' })).circle.welcomeText, 'Hallo');
  assert.equal((await saveCircle('c-two', { welcomeText: '' })).circle.welcomeText, '');
  const res = await call('manage-circle-update', { body: { circleId: 'c-two', welcomeText: 'Willkommen!' } });
  assert.equal(res.jsonBody.circle.welcomeText, 'Willkommen!');
});

// ---------- Welcome after moving to another circle (73b) ----------

const move = (deviceId, circleId) => call('manage-device-update', { body: { deviceId, circleId } });

test('moving a pager: welcome of the new circle once in the twin, not again for the same circle', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  env.addDevice('pager-m1', { circleId: 'c-two' });
  await move('pager-m1', 'c-ooc');
  const first = env.iot.desired('pager-m1').lastMessage;
  assert.deepEqual(first, { id: `${Date.parse('2026-12-06T10:00:00Z')}-welcome`, text: 'Schön, dass du da bist!', own: false });
  assert.deepEqual(env.iot.sentTo('pager-m1'), [], 'only the twin, no C2D on top');
  assert.equal(env.iot.twinUpdates.filter((u) => u.deviceId === 'pager-m1').length, 1);

  t.mock.timers.setTime(Date.parse('2026-12-06T10:05:00Z'));
  assert.equal((await move('pager-m1', 'c-ooc')).jsonBody.unchanged, true);
  assert.deepEqual(env.iot.desired('pager-m1').lastMessage, first, 'same circle: nothing new');
  assert.equal(env.t('Messages').all().length, 0);
});

test('moving back and forth: the welcome of each circle only once, ever', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  await saveCircle('c-two', { welcomeText: 'Willkommen bei Zwei' });
  const { pin, deviceId } = await createPin('c-ooc');
  await claim({ pin, type: 'pager' });                   // welcome of c-ooc at pairing
  const twinWrites = () => env.iot.twinUpdates.filter((u) => u.deviceId === deviceId && String(u.patch.properties.desired.lastMessage?.id).endsWith('-welcome')).length;
  assert.equal(twinWrites(), 1);

  t.mock.timers.setTime(Date.parse('2026-12-06T10:01:00Z'));
  await move(deviceId, 'c-two');
  assert.equal(env.iot.desired(deviceId).lastMessage.text, 'Willkommen bei Zwei');
  assert.equal(twinWrites(), 2);

  for (const [i, c] of ['c-ooc', 'c-two', 'c-ooc', 'c-two'].entries()) {
    t.mock.timers.setTime(Date.parse('2026-12-06T10:02:00Z') + i * 60_000);
    await move(deviceId, c);
  }
  assert.equal(twinWrites(), 2, 'no welcome again after the first time in each circle');
  assert.equal(env.t('Devices').get('device', deviceId).welcomed, 'c-ooc,c-two');
});

test('rows from before 73b: the circle it leaves counts as already welcomed', async () => {
  env.addDevice('pager-old1', { circleId: 'c-ooc' });   // no "welcomed"
  await move('pager-old1', 'c-two');
  await move('pager-old1', 'c-ooc');
  assert.equal(env.iot.desired('pager-old1').lastMessage.clear, true, 'no welcome, no message: the logo (Patch 79)');
});

test('moving back without welcome: the pager gets the new circle\'s newest message', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  env.addDevice('pager-m3', { circleId: 'c-ooc', welcomed: 'c-ooc,c-two' });
  env.iot.twins.get('pager-m3').desired.lastMessage = { id: '1-welcome', text: 'Schön, dass du da bist!', own: false };
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-two', messageKey: '1765000000000-ab', text: 'Neu bei Zwei', from: 'pager-m3', sentAt: '2026-12-06T09:00:00Z' });
  await move('pager-m3', 'c-two');
  const last = env.iot.desired('pager-m3').lastMessage;
  assert.deepEqual(last, { id: `${Date.parse('2026-12-06T10:00:00Z')}-1765000000000-ab`, text: 'Neu bei Zwei', own: true });
  assert.deepEqual(env.iot.sentTo('pager-m3'), [], 'only the twin');
});

test('moving back into a circle without messages: "clear", the old message goes from the twin (Patch 79)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  env.addDevice('pager-m4', { circleId: 'c-ooc', welcomed: 'c-ooc,c-two' });
  env.iot.twins.get('pager-m4').desired.lastMessage = { id: '1-x', text: 'alt', own: false, circle: { tag: 'OOC', color: '#FF699C' } };
  await move('pager-m4', 'c-two');
  assert.deepEqual(env.iot.desired('pager-m4').lastMessage, { id: `${Date.parse('2026-12-06T10:00:00Z')}-clear`, clear: true }, 'text and mark removed too');
});

test('moving into a circle without welcome text and messages: "clear"', async () => {
  env.addDevice('pager-m2', { circleId: 'c-ooc' });
  await move('pager-m2', 'c-two');
  assert.equal(env.iot.desired('pager-m2').lastMessage.clear, true);
  assert.equal(env.iot.desired('pager-m2').lastMessage.text, undefined);
});

test('moving an app: welcome with a new id, the same on every call, gone after a real message', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  const { pin } = await createPin('c-two');
  const { jsonBody: dev } = await claim({ pin, type: 'app' });
  const headers = { authorization: `Bearer ${dev.deviceId}:${dev.token}` };
  assert.equal((await latest(headers)).jsonBody.message, null, 'c-two has no welcome text');

  t.mock.timers.setTime(Date.parse('2026-12-06T12:00:00Z'));
  await move(dev.deviceId, 'c-ooc');
  const a = await latest(headers);
  assert.equal(a.jsonBody.message.id, `welcome-${dev.deviceId}-${Date.parse('2026-12-06T12:00:00Z')}`);
  assert.equal((await latest({ ...headers, 'if-none-match': a.headers.ETag })).status, 304, 'unchanged: no second time');

  t.mock.timers.setTime(Date.parse('2026-12-06T13:00:00Z'));
  env.t('State').put({ partitionKey: 'state', rowKey: 'latest-c-ooc', messageKey: '3000-c', text: 'echt', from: 'pager-x', sentAt: '2026-12-06T13:00:00Z' });
  assert.equal((await latest(headers)).jsonBody.message.text, 'echt');

  // away and back: c-ooc already welcomed it, the newest message stays
  await move(dev.deviceId, 'c-two');
  t.mock.timers.setTime(Date.parse('2026-12-06T14:00:00Z'));
  await move(dev.deviceId, 'c-ooc');
  assert.equal((await latest(headers)).jsonBody.message.text, 'echt');
});

// ---------- Guest links ----------

async function guestLink(body = {}) {
  const res = await call('manage-guest-create', { body: { circleId: 'c-ooc', label: 'Tante Uschi', days: 2, ...body } });
  if (!res.jsonBody.ok) return res;
  const [deviceId, token] = res.jsonBody.url.split('#')[1].split('.');
  return { ...res.jsonBody, deviceId, token };
}
const send = (g, text = 'Hallo vom Gast') => call('send', { body: { device: g.deviceId, token: g.token, text } });

test('guest-create: 1 to 3 days, link only once, token only as hash', async () => {
  assert.equal((await guestLink({ days: 4 })).status, 400);
  assert.equal((await guestLink({ days: 0 })).status, 400);
  assert.equal((await guestLink({ label: '' })).status, 400);
  const g = await guestLink();
  assert.match(g.url, /^https:\/\/cc\.test\/api\/compose#guest-[0-9a-f]{6}\./);
  const row = env.t('Devices').get('device', g.deviceId);
  assert.equal(row.type, 'guest');
  assert.equal(row.circleId, 'c-ooc');
  assert.ok(!JSON.stringify(row).includes(g.token));
  const days = (Date.parse(row.expiresAt) - Date.parse(row.createdAt)) / 86_400_000;
  assert.equal(days, 2);
});

test('guest: sending lands in the queue as source guest with its label; status has no settings', async () => {
  const g = await guestLink();
  const res = await send(g);
  assert.equal(res.status, 202);
  const [msg] = env.t('Messages').all();
  assert.equal(msg.source, 'guest');
  assert.equal(msg.guestLabel, 'Tante Uschi');
  assert.equal(msg.circleId, 'c-ooc');
  const status = await call('status', { body: { device: g.deviceId, token: g.token, details: true } });
  assert.equal(status.jsonBody.device.type, 'guest');
  assert.equal(status.jsonBody.settings, undefined);
  assert.equal(status.jsonBody.device.joinedAt, undefined, 'no "Im Circle seit" for guests (Patch 80)');
  assert.equal(status.jsonBody.device.listens, undefined);
  assert.equal((await call('brightness', { body: { device: g.deviceId, token: g.token, percent: 50 } })).status, 400);
});

test('guest: the circle\'s daily limit applies per link', async () => {
  await saveCircle('c-ooc', { maxPerDay: 2, maxWaiting: 5 });
  const g = await guestLink();
  assert.equal((await send(g, 'eins')).status, 202);
  assert.equal((await send(g, 'zwei')).status, 202);
  assert.equal((await send(g, 'drei')).status, 429);
  const other = await guestLink({ label: 'Onkel' });
  assert.equal((await send(other, 'vier')).status, 202, 'another link has its own limit');
});

test('guest: expired, revoked or wrong token -> 401 "abgelaufen"', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  const g = await guestLink({ days: 1 });
  assert.equal((await send({ ...g, token: 'x'.repeat(43) })).status, 401);
  t.mock.timers.setTime(Date.parse('2026-12-07T10:00:01Z'));
  const expired = await send(g);
  assert.equal(expired.status, 401);
  assert.equal(expired.jsonBody.error, 'Dieser Link ist abgelaufen.');

  t.mock.timers.setTime(Date.parse('2026-12-06T12:00:00Z'));
  const revoked = await call('manage-guest-revoke', { body: { circleId: 'c-ooc', deviceId: g.deviceId } });
  assert.equal(revoked.jsonBody.ok, true);
  assert.equal((await send(g)).status, 401);
});

test('moderator: may list and revoke guest links of the own circle, not create, not elsewhere', async () => {
  const g = await guestLink();
  const ooc = `c-ooc.${await renewModToken('c-ooc')}`;
  const two = `c-two.${await renewModToken('c-two')}`;
  const mod = (action, token, body = {}) => call('mod', { params: { action }, headers: { 'x-circle-token': token }, body });

  assert.equal((await mod('guest-create', ooc, { label: 'X', days: 1 })).status, 404, 'no such moderator action');
  const ov = await mod('overview', ooc);
  assert.deepEqual(ov.jsonBody.guests.map((x) => x.deviceId), [g.deviceId]);
  assert.ok(!ov.jsonBody.devices.some((d) => d.deviceId === g.deviceId), 'not among the devices');

  assert.equal((await mod('guest-revoke', two, { deviceId: g.deviceId })).status, 404, 'other circle');
  assert.ok(env.t('Devices').get('device', g.deviceId));
  assert.equal((await mod('guest-revoke', ooc, { deviceId: g.deviceId })).jsonBody.ok, true);
  assert.equal(env.t('Devices').get('device', g.deviceId), undefined);
});

test('guest messages show the label and the source in the moderator queue', async () => {
  const g = await guestLink();
  await send(g);
  const mod = `c-ooc.${await renewModToken('c-ooc')}`;
  const ov = await call('mod', { params: { action: 'overview' }, headers: { 'x-circle-token': mod }, body: {} });
  assert.equal(ov.jsonBody.queue[0].sender, 'Tante Uschi');
  assert.equal(ov.jsonBody.queue[0].source, 'guest');
});

test('cleanup deletes expired guest links, their waiting messages stay', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00Z') });
  const g = await guestLink({ days: 1 });
  const keep = await guestLink({ days: 3, label: 'Lange' });
  await send(g);
  t.mock.timers.setTime(Date.parse('2026-12-07T11:00:00Z'));
  await call('manage-cleanup');
  assert.equal(env.t('Devices').get('device', g.deviceId), undefined);
  assert.ok(env.t('Devices').get('device', keep.deviceId));
  assert.equal(env.t('Messages').all()[0].status, 'queued');
});

test('guests never receive', async () => {
  env.addDevice('pager-o1', { circleId: 'c-ooc' });
  const g = await guestLink();
  const { members, listeners } = await recipientsFor('c-ooc');
  assert.deepEqual(members.map((d) => d.rowKey), ['pager-o1']);
  assert.ok(![...members, ...listeners].some((d) => d.rowKey === g.deviceId));
  const all = await recipientsFor('*');
  assert.ok(!all.members.some((d) => d.rowKey === g.deviceId));
});

test('operator view: guests only counted, a circle with only guests can be deleted', async () => {
  const g = await guestLink({ circleId: 'c-two' });
  const view = await call('manage-operator', { method: 'GET' });
  assert.ok(!view.jsonBody.devices.some((d) => d.deviceId === g.deviceId));
  assert.equal(view.jsonBody.circles.find((c) => c.id === 'c-two').guests, 1);
  assert.equal(view.jsonBody.circles.find((c) => c.id === 'c-two').devices, 0);
  assert.equal((await call('manage-circle-delete', { body: { circleId: 'c-two' } })).jsonBody.ok, true);
  assert.equal(env.t('Devices').get('device', g.deviceId), undefined);
});
