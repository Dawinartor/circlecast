// Patch 120: a private circle. Operator pagers neither read along nor write, nobody reads along unseen
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const ms = require(src('lib/memberships'));
const { OPERATOR_ACTIONS, view } = require(src('lib/operator'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle, resetCircle } = require(src('lib/circles'));
const { sendTargets } = require(src('lib/send-targets'));
const { recipientsFor } = require(src('lib/delivery'));
const { hashToken } = require(src('lib/auth'));
const handlers = loadFunctions('functions/mod.js', 'functions/device-circles.js', 'functions/claim.js');

const SECRET = 'M'.repeat(43), KEY = 'k'.repeat(43), TOKEN = 't'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-a', { name: 'Kaffee', modTokenHash: hashToken(SECRET), joinAllowed: true });
  env.addCircle('c-b', { name: 'Tee' });
  env.addDevice('pager-lena', { circleId: 'c-a', connected: true, nickname: 'Lena' });
  env.addDevice('pager-op', { circleId: 'c-b', connected: true, operator: true, operatorKeyHash: hashToken(KEY) });
  env.addDevice('pager-all', { circleId: 'c-b' });    // reads every circle
  env.addDevice('app-quiet', { circleId: 'c-b', type: 'app' });   // the operator lets it read along
  env.addDevice('app-mia', { circleId: 'c-b', type: 'app', nickname: 'Mia', tokenHash: hashToken(TOKEN) });   // joined with a PIN
});
const device = (id) => ({ ...env.t('Devices').get('device', id), rowKey: id });
const say = (res) => ({ status: res.status ?? 200, body: JSON.parse(JSON.stringify(res.jsonBody ?? null)) });
async function mod(action, body = {}) {
  const req = request({ body, headers: { 'x-circle-token': 'c-a.' + SECRET } });
  req.params = { action };
  return say(await handlers.get('mod')(req, context()));
}
const op = async (name, body) => say(await OPERATOR_ACTIONS[name]({ body, context: context() }));
const hears = async (id) => (await recipientsFor(id)).listeners.map((d) => d.rowKey).sort();
async function listeners() {
  await ms.setAccess(device('pager-op'), { listen: '*' });
  await ms.setAccess(device('pager-all'), { listen: '*' });
  await ms.setAccess(device('app-quiet'), { listen: ['c-a'] });
  await ms.setMember(device('app-mia'), 'c-a', false);
}

test('private: only who the moderator sees by name still reads along; off again, all as before', async () => {
  await listeners();
  assert.deepEqual(await hears('c-a'), ['app-mia', 'app-quiet', 'pager-all', 'pager-op']);
  assert.equal((await mod('circle-save', { private: true })).status, 200);
  assert.deepEqual(await hears('c-a'), ['app-mia']);
  assert.deepEqual((await recipientsFor('c-a')).members.map((d) => d.rowKey), ['pager-lena'], 'its own devices as ever');
  assert.ok((await hears('c-b')).length === 0);
  for (const id of ['pager-op', 'pager-all', 'app-quiet']) assert.ok(!(await ms.audienceCircles(device(id))).includes('c-a'), id + ' can not fetch it either');
  assert.deepEqual(await ms.audienceCircles(device('app-mia')), ['c-b', 'c-a']);
  const data = (await mod('overview')).body;
  assert.deepEqual([data.private, data.readers.map((d) => d.nickname), data.listeners], [true, ['Mia'], 0]);
  await mod('circle-save', { private: false });
  assert.equal((await hears('c-a')).length, 4);
});

test('an operator pager can not write into it, everyone else as before', async () => {
  const targets = async () => (await sendTargets(device('pager-op'), { operatorKey: KEY, fresh: true })).filter((id) => id !== 'inner');
  assert.deepEqual(await targets(), ['c-b', 'c-a']);
  await mod('circle-save', { private: true });
  assert.deepEqual(await targets(), ['c-b']);
  await ms.setMember(device('app-mia'), 'c-a', true);
  assert.deepEqual(await sendTargets(device('app-mia'), { fresh: true }), ['c-b', 'c-a']);
});

test('only the moderator decides; it survives a reset', async () => {
  const asOperator = async (body) => say(await ACTIONS['circle-save']({ circle: await getCircle('c-a', { fresh: true }), body, context: context(), role: 'operator' }));
  assert.equal((await asOperator({ private: true })).status, 403);
  await mod('circle-save', { private: true });
  assert.equal((await asOperator({ private: false })).status, 403);
  assert.equal((await op('circle-update', { circleId: 'c-a', private: false })).status, 400, 'not a value of the operator');
  assert.equal((await mod('circle-save', { private: 'nein' })).status, 400);
  await resetCircle('c-a');
  assert.equal((await getCircle('c-a', { fresh: true })).private, true);
  assert.equal((await view({ query: null, context: context() })).jsonBody.circles.find((c) => c.id === 'c-a').private, true, 'the operator sees that it is');
});

test('no way in for the operator: no new rights, no operator pager moving in, pairing or joining', async () => {
  await ms.setAccess(device('app-quiet'), { listen: ['c-a'] });
  await mod('circle-save', { private: true });
  assert.match((await op('device-update', { deviceId: 'pager-all', listen: ['c-a'] })).body.error, /privat/);
  assert.match((await op('device-update', { deviceId: 'app-quiet', listen: [], write: ['c-a'] })).body.error, /privat/, 'not from unseen to writing');
  assert.equal((await op('device-update', { deviceId: 'app-quiet', listen: [] })).status, 200, 'taking away still works');
  assert.equal((await op('device-update', { deviceId: 'pager-op', circleId: 'c-a' })).status, 403);
  const c = { circle: await getCircle('c-a', { fresh: true }), context: context(), role: 'operator' };
  assert.equal((await ACTIONS.pairing({ ...c, body: { operator: true } })).status, 403);
  assert.equal((await ACTIONS.pairing({ ...c, body: {} })).status ?? 200, 200, 'a normal device as ever');
  assert.match(ms.joinProblem(device('pager-op'), c.circle, []), /privat/);
  assert.equal(ms.joinProblem(device('app-mia'), c.circle, []), null);
});
