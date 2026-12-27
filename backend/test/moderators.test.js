// Patch 118: several moderators per circle, each with an own link (lib/mod-token.js), and
// invitations (lib/invites.js, functions/invite.js)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { OPERATOR_ACTIONS, view } = require(src('lib/operator'));
const { hashToken } = require(src('lib/auth'));
const { setReleased } = require(src('lib/tips'));
const handlers = loadFunctions('functions/mod.js', 'functions/invite.js', 'functions/manage.js', 'functions/cleanup.js');

const OLD = 'M'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-a', { name: 'Kaffee', color: '#5AA9E6', modTokenHash: hashToken(OLD), modTokenAt: '2026-12-01T10:00:00Z' });
  env.addCircle('c-b', { name: 'Tee' });
});
const say = (res) => ({ status: res.status ?? 200, body: JSON.parse(JSON.stringify(res.jsonBody ?? null)) });
const url = 'https://cc.test/api/manage/x';
const op = async (name, body) => say(await OPERATOR_ACTIONS[name]({ body, context: context(), request: { url } }));
const invite = async (body) => say(await handlers.get('invite')(request({ body }), context()));
async function mod(key, action = 'overview', body = {}) {
  const req = request({ body, headers: { 'x-circle-token': key } });
  req.params = { action };
  return say(await handlers.get('mod')(req, context()));
}
const renew = async (body) => say(await handlers.get('manage-mod-link')({ ...request({ body }), url }, context()));
const circles = async () => Object.fromEntries((await view({ query: null, context: context() })).jsonBody.circles.map((c) => [c.id, c.moderators]));
const tokenOf = (res) => res.body.url.split('#')[1];
async function join(name, circleId = 'c-a') {
  const token = tokenOf(await op('invite-create', { name, circleId }));
  return (await invite({ invite: token, accept: true })).body.key;
}

test('the link from before still works, and stands in the list', async () => {
  assert.equal((await mod('c-a.' + OLD)).status, 200);
  const list = (await circles())['c-a'];
  assert.deepEqual([list.length, list[0].id, list[0].name], [1, 'first', 'Moderator']);
  assert.ok(list[0].lastSeen, 'was just here');
  assert.deepEqual((await circles())['c-b'], []);
});

test('invitation: looking uses nothing up, accepting works once and gives an own access', async () => {
  const token = tokenOf(await op('invite-create', { name: ' Mia ', circleId: 'c-a' }));
  assert.match(token, /^einladung-[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/);
  for (let i = 0; i < 3; i++) assert.deepEqual((await invite({ invite: token })).body, { circle: { name: 'Kaffee', color: '#5AA9E6' } });
  const { status, body } = await invite({ invite: token, accept: true });
  assert.equal(status, 200);
  assert.equal((await mod(body.key)).body.circle.name, 'Kaffee');
  assert.equal((await invite({ invite: token, accept: true })).status, 401);
  assert.equal((await mod('c-a.' + OLD)).status, 200, 'the first moderator keeps the link');
  assert.deepEqual((await circles())['c-a'].map((m) => m.name), ['Moderator', 'Mia']);
  assert.doesNotMatch(JSON.stringify([env.t('Invites').all(), env.t('Moderators').all()]), new RegExp(body.key.split('.')[1]), 'only the hash is stored');
});

test('two at the same moment: only one gets in', async () => {
  const token = tokenOf(await op('invite-create', { name: 'Mia', circleId: 'c-a' }));
  const both = await Promise.all([invite({ invite: token, accept: true }), invite({ invite: token, accept: true })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401]);
  assert.equal(env.t('Moderators').all().length, 1);
});

test('new link and removing hit only the one', async () => {
  const mia = await join('Mia'), tom = await join('Tom');
  const id = (await circles())['c-a'].find((m) => m.name === 'Mia').id;
  const next = tokenOf(await renew({ circleId: 'c-a', modId: id }));
  assert.deepEqual([(await mod(mia)).status, (await mod(next)).status, (await mod(tom)).status], [401, 200, 200]);
  await op('mod-remove', { circleId: 'c-a', modId: id });
  assert.deepEqual([(await mod(next)).status, (await mod(tom)).status, (await mod('c-a.' + OLD)).status], [401, 200, 200]);
  await op('mod-remove', { circleId: 'c-a', modId: 'first' });
  assert.deepEqual([(await mod('c-a.' + OLD)).status, (await mod(tom)).status], [401, 200]);
  assert.equal((await renew({ circleId: 'c-a', modId: '00000000' })).status, 404);
  assert.equal((await mod('c-b.' + tom.split('.')[1])).status, 401, 'only for its circle');
});

test('tips: each moderator sees them once', async () => {
  const { setAddon } = require(src('lib/addons'));
  await setAddon('tips', true);
  await op('circle-update', { circleId: 'c-a', tipsAllowed: true });
  await setReleased('modQueue', true);
  const mia = await join('Mia');
  await mod(mia, 'tips-seen', { ids: ['modQueue'] });
  assert.deepEqual((await mod(mia)).body.tips.open, []);
  assert.deepEqual((await mod('c-a.' + OLD)).body.tips.open, ['modQueue']);
});

test('invitations: taken back, expired, nonsense; the cleanup clears them', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T10:00:00Z') });
  const a = await op('invite-create', { name: 'A', circleId: 'c-a' });
  t.mock.timers.tick(1000);
  const b = await op('invite-create', { name: 'B', circleId: 'c-a' });
  assert.deepEqual((await view({ query: null, context: context() })).jsonBody.invites.map((i) => i.name), ['A', 'B']);
  await op('invite-drop', { id: a.body.id });
  assert.equal((await invite({ invite: tokenOf(a) })).status, 401);
  assert.equal((await invite({ invite: tokenOf(b) })).status, 200);
  t.mock.timers.setTime(Date.parse('2027-01-03T10:00:02Z'));
  assert.equal((await invite({ invite: tokenOf(b), accept: true })).status, 401, 'after 7 days');
  await handlers.get('manage-cleanup')(request({ body: {} }), context());
  assert.equal(env.t('Invites').all().length, 0);
  for (const x of [undefined, '', 'einladung-1.x', { a: 1 }]) assert.equal((await invite({ invite: x })).status, 401);
  for (const name of ['', 'x'.repeat(31)]) assert.equal((await op('invite-create', { name, circleId: 'c-a' })).status, 400);
  assert.equal((await op('invite-create', { name: 'A', circleId: 'c-none' })).status, 404);
});

test('deleting a circle takes its moderators and invitations along', async () => {
  await join('Mia', 'c-b');
  await op('invite-create', { name: 'Tom', circleId: 'c-b' });
  await join('Lena', 'c-a');
  assert.equal((await op('circle-delete', { circleId: 'c-b' })).status, 200);
  assert.deepEqual([env.t('Moderators').all().map((m) => m.name), env.t('Invites').all().length], [['Lena'], 0]);
});

test('an own circle (Patch 119): name and colour, app allowed, tutorial and help as far as they are on', async () => {
  const { setAddon } = require(src('lib/addons'));
  await setAddon('tips', true);
  const token = tokenOf(await op('invite-create', { name: 'Mia' }));
  assert.deepEqual((await invite({ invite: token })).body, { own: true });
  for (const bad of [{}, { name: ' ' }, { name: 'Sommer', color: '#123456' }]) assert.equal((await invite({ invite: token, accept: true, ...bad })).status, 400);
  assert.equal(env.t('Circles').all().length, 2, 'nothing made yet, and the invitation still works');
  const { body } = await invite({ invite: token, accept: true, name: 'Familie Sommer', color: '#63A6FF', guestsAllowed: true, maxPerDay: 50 });
  const row = env.t('Circles').all().find((c) => c.name === 'Familie Sommer');
  assert.deepEqual([row.color, row.appsAllowed, row.tipsAllowed, row.helpAllowed, row.guestsAllowed, row.maxPerDay, row.modTokenHash], ['#63A6FF', true, true, false, false, undefined, undefined]);
  assert.equal((await mod(body.key)).body.circle.name, 'Familie Sommer');
  assert.deepEqual((await circles())[row.rowKey].map((m) => m.name), ['Mia']);
  assert.equal((await invite({ invite: token, accept: true, name: 'Noch einer' })).status, 401, 'one invitation, one circle');
  assert.equal((await mod('c-a.' + body.key.split('.')[1])).status, 401, 'no way into other circles');
});
