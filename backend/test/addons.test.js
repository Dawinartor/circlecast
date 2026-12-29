// Patch 86: add-ons (channels, guest links) for the whole platform and per circle
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const addons = require(src('lib/addons'));
const channels = require(src('lib/channels'));
const feeds = require(src('lib/feeds'));
const { setFetchForTests } = require(src('lib/feeds/fetch'));
const { publish } = require(src('lib/channel-publish'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle, resetCircle } = require(src('lib/circles'));
const handlers = loadFunctions('functions/send.js', 'functions/manage.js');

const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin, outside the quiet hours
const call = (name, opts = {}) => handlers.get(name)({ ...request(opts), url: 'https://cc.test/api/x', params: opts.params ?? {} }, context());
const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
async function mod(name, body = {}, circleId = 'c-ooc') {
  return ACTIONS[name]({ circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' });
}
async function guestLink(circleId = 'c-ooc') {
  const res = await call('manage-guest-create', { body: { circleId, label: 'Tante Uschi', days: 1 } });
  if (!res.jsonBody.ok) return res;
  const [deviceId, token] = res.jsonBody.url.split('#')[1].split('.');
  return { deviceId, token };
}
const send = (g) => call('send', { body: { device: g.deviceId, token: g.token, text: 'Hallo vom Gast' } });

let env;
let ch;
beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', channelsAllowed: true });
  env.addCircle('c-two', { name: 'Zwei' });
  env.addDevice('pager-o1', { circleId: 'c-ooc', connected: true });
  ch = (await channels.createChannel('c-ooc', { name: 'News', tag: 'NEWS', type: 'rss', source: 'https://example.org/feed' })).channel;
  await channels.setPerDay('c-ooc', ch.id, 3);
});
afterEach(() => setFetchForTests(null));

// ---------- Platform switches ----------

test('without a setting channels and guests are on as before, pictures off', async () => {
  assert.deepEqual(await addons.getAddons(), { channels: true, guests: true, images: false, tips: false, help: false, join: false, vault: false, rings: false });
  const ooc = await getCircle('c-ooc', { fresh: true });
  assert.equal(ooc.channelsAllowed, true);
  assert.equal(ooc.guestsAllowed, true, 'circles from before Patch 86 keep their guest links');
  assert.equal((await getCircle('c-two')).channelsAllowed, false, 'channels stay per circle as before');
});

test('addon-set: only known add-ons, only true or false; turning off rests, turning on restores', async () => {
  assert.equal((await op('addon-set', { addon: 'rss', on: false })).status, 400);
  assert.equal((await op('addon-set', { addon: 'channels', on: 'nein' })).status, 400);
  const off = await op('addon-set', { addon: 'channels', on: false });
  assert.deepEqual(off.jsonBody.addons, { channels: false, guests: true, images: false, tips: false, help: false, join: false, vault: false, rings: false });
  const ooc = await getCircle('c-ooc');
  assert.equal(ooc.channelsAllowed, false, 'the circle cache follows at once');
  assert.equal(ooc.channelsGranted, true, 'the circle keeps its own switch');
  assert.ok(await channels.getChannel(ch.id), 'the channel stays');
  await op('addon-set', { addon: 'channels', on: true });
  assert.equal((await getCircle('c-ooc')).channelsAllowed, true);
});

test('operator view: platform switches and both values per circle', async () => {
  await op('addon-set', { addon: 'guests', on: false });
  const { jsonBody } = await call('manage-operator', { method: 'GET' });
  assert.deepEqual(jsonBody.addons, { channels: true, guests: false, images: false, tips: false, help: false, join: false, vault: false, rings: false });
  const ooc = jsonBody.circles.find((c) => c.id === 'c-ooc');
  assert.equal(ooc.guestsGranted, true);
  assert.equal(ooc.guestsAllowed, false);
  assert.equal(ooc.channelsGranted, true);
});

test('a new circle starts without guest links; circle-update allows them', async () => {
  const { jsonBody } = await op('circle-create', { name: 'Neu' });
  assert.equal(jsonBody.circle.guestsAllowed, false);
  assert.equal(jsonBody.circle.channelsAllowed, false);
  const res = await op('circle-update', { circleId: jsonBody.circle.id, guestsAllowed: true });
  assert.equal(res.jsonBody.circle.guestsAllowed, true);
});

test('"Circle zurücksetzen" keeps which add-ons the circle has', async () => {
  await op('circle-update', { circleId: 'c-ooc', guestsAllowed: false });
  await resetCircle('c-ooc');
  const ooc = await getCircle('c-ooc', { fresh: true });
  assert.equal(ooc.guestsGranted, false);
  assert.equal(ooc.channelsGranted, true);
});

// ---------- Channels off ----------

test('channels off: nothing is published, no channels to subscribe, the moderator card is off', async () => {
  await op('addon-set', { addon: 'channels', on: false });
  const result = await publish(ch.id, { text: 'Eilmeldung' }, context());
  assert.deepEqual(result.circles, [{ circleId: 'c-ooc', queued: false, reason: 'channels not allowed' }]);
  assert.deepEqual(await channels.activeChannelsFor(await getCircle('c-ooc')), []);
  const view = await mod('overview');
  assert.equal(view.jsonBody.channelsAllowed, false);
  assert.deepEqual(view.jsonBody.channels, []);
  await op('addon-set', { addon: 'channels', on: true });
  assert.equal((await channels.activeChannelsFor(await getCircle('c-ooc'))).length, 1, 'back as before');
});

test('feeds: no fetch while channels are off (also forced) or the circle may not have them', async () => {
  let calls = 0;
  setFetchForTests(async () => { calls++; throw new Error('offline'); });
  await op('addon-set', { addon: 'channels', on: false });
  assert.deepEqual(await feeds.runFeeds(context(), { force: true }), { checked: 0, off: true });
  await op('addon-set', { addon: 'channels', on: true });
  await op('circle-update', { circleId: 'c-ooc', channelsAllowed: false });
  assert.equal((await feeds.runFeeds(context())).checked, 0);
  assert.equal(calls, 0);
  await op('circle-update', { circleId: 'c-ooc', channelsAllowed: true });
  assert.equal((await feeds.runFeeds(context())).checked, 1);
});

// ---------- Guest links off ----------

test('guests off for the platform: no new links, existing ones rest and work again', async () => {
  const g = await guestLink();
  await op('addon-set', { addon: 'guests', on: false });
  const created = await call('manage-guest-create', { body: { circleId: 'c-ooc', label: 'X', days: 1 } });
  assert.equal(created.status, 403);
  const sent = await send(g);
  assert.equal(sent.status, 403);
  assert.equal(sent.jsonBody.error, 'Gäste-Links sind gerade ausgeschaltet.');
  assert.equal((await call('status', { body: { device: g.deviceId, token: g.token } })).status, 403);
  const view = await mod('overview');
  assert.equal(view.jsonBody.guestsAllowed, false);
  assert.deepEqual(view.jsonBody.guests, []);
  assert.ok(env.t('Devices').get('device', g.deviceId), 'the link stays');
  await op('addon-set', { addon: 'guests', on: true });
  assert.equal((await send(g)).status, 202);
});

test('guests off for one circle only', async () => {
  const g = await guestLink('c-ooc');
  await op('circle-update', { circleId: 'c-ooc', guestsAllowed: false });
  assert.equal((await send(g)).status, 403);
  assert.equal((await call('manage-guest-create', { body: { circleId: 'c-ooc', label: 'X', days: 1 } })).status, 403);
  assert.ok((await guestLink('c-two')).token, 'the other circle still has them');
});
