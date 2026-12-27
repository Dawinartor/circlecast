// Patch 94: tips "Neu in CircleCast", released by the operator, once per device
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { TIPS, usable } = require(src('web/shared/tips'));
const tips = require(src('lib/tips'));
const { hashToken } = require(src('lib/auth'));
const { sendToken } = require(src('lib/rules'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const handlers = loadFunctions('functions/send.js');

const TOKEN = 'T'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', tips: true });
  env.addCircle('c-ooc', { name: 'Only One Coffee', tipsAllowed: true });
  env.addDevice('app-abc123', { circleId: 'c-ooc', type: 'app', tokenHash: hashToken(TOKEN) });
  env.addDevice('ha-abc123', { circleId: 'c-ooc', type: 'ha', tokenHash: hashToken(TOKEN) });
  env.addDevice('pager-a1', { circleId: 'c-ooc', connected: true });
});
const bearer = (id) => ({ authorization: `Bearer ${id}:${TOKEN}` });
const pager = (body = {}) => ({ device: 'pager-a1', token: sendToken(env.iot.devices.get('pager-a1').authentication.symmetricKey.primaryKey), ...body });
const call = (name, opts) => handlers.get(name)(request(opts), context());
const appTips = async () => (await call('status', { body: {}, headers: bearer('app-abc123') })).jsonBody.tips;
const release = (id, on = true) => OPERATOR_ACTIONS['tip-release']({ body: { id, on }, context: context() });

test('the list: IDs usable as table columns and unique, short texts, an action on every page', () => {
  assert.equal(new Set(TIPS.map((t) => t.id)).size, TIPS.length);
  const app = fs.readFileSync(src('web/app/app.js'), 'utf8');
  const page = fs.readFileSync(src('functions/page.js'), 'utf8');
  const mod = fs.readFileSync(src('web/circle.html'), 'utf8');
  const sheet = fs.readFileSync(src('web/shared/tip-sheet.js'), 'utf8');
  for (const t of TIPS) {
    assert.match(t.id, /^[a-z][a-zA-Z0-9]{2,30}$/);
    assert.ok(t.title.length <= 26, `${t.id}: title too long`);
    assert.ok(t.text.length <= 110, `${t.id}: text too long`);
    assert.ok(t.for.length && t.for.every((f) => ['app', 'pager', 'mod'].includes(f)));
    if (t.for.includes('mod')) assert.ok(mod.includes(`    ${t.id}() {`), `${t.id}: no action on the moderator page`);
    if (t.for.includes('app')) assert.ok(app.includes(`    ${t.id}() {`), `${t.id}: no action in the app`);
    if (t.for.includes('pager')) assert.ok(page.includes(`    ${t.id}() {`), `${t.id}: no action on the send page`);
    assert.ok(sheet.includes(`    ${t.demo}(ctx, t) {`), `${t.id}: no demo`);
  }
});

test('a draft reaches nobody; released it is open until the device has seen it', async () => {
  assert.deepEqual(await appTips(), { open: [], all: [] });
  assert.equal((await release('pictures')).jsonBody.ok, true);
  assert.deepEqual(await appTips(), { open: ['pictures'], all: ['pictures'] });
  const res = await call('settings', { body: { tipsSeen: ['pictures'] }, headers: bearer('app-abc123') });
  assert.equal(res.jsonBody.ok, true);
  assert.deepEqual(await appTips(), { open: [], all: ['pictures'] }, 'only to look at again');
  assert.deepEqual((await call('status', { body: pager() })).jsonBody.tips.open, ['pictures'], 'other devices still get it');
});

test('a later tip comes alone, the seen ones stay seen', async () => {
  await release('pictures');
  await call('settings', { body: { tipsSeen: ['pictures'] }, headers: bearer('app-abc123') });
  await release('severalCircles');
  assert.deepEqual((await appTips()).open, ['severalCircles']);
  await call('settings', { body: { tipsSeen: ['severalCircles'] }, headers: bearer('app-abc123') });
  assert.deepEqual(tips.seenOf(env.t('Devices').get('device', 'app-abc123')), ['pictures', 'severalCircles']);
});

test('taken back: gone for everyone', async () => {
  await release('pictures');
  await release('pictures', false);
  assert.deepEqual(await appTips(), { open: [], all: [] });
});

test('tips only where they belong: not for Home Assistant, pager tips not in the app', async () => {
  await release('pagerView');
  assert.deepEqual((await appTips()).open, []);
  assert.deepEqual((await call('status', { body: pager() })).jsonBody.tips.open, ['pagerView']);
  assert.equal((await call('status', { body: {}, headers: bearer('ha-abc123') })).jsonBody.tips, undefined);
});

test('an operator pager with its key gets the drafts, without or with a wrong key not', async () => {
  const key = 'K'.repeat(43);
  const row = env.t('Devices').get('device', 'pager-a1');
  env.t('Devices').put({ ...row, operator: true, operatorKeyHash: hashToken(key) });
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', tips: false });
  const get = async (headers) => (await call('status', { body: pager(), headers })).jsonBody.tips?.all;
  assert.equal((await get({ 'x-operator-key': key })).length, TIPS.filter((t) => t.for.includes('pager')).length);
  assert.deepEqual(await get({ 'x-operator-key': 'X'.repeat(43) }), undefined);
  assert.deepEqual(await get({}), undefined);
});

test('nonsense is refused', async () => {
  for (const tipsSeen of [[], 'pictures', ['nope'], [1], [null], Array(50).fill('pictures')]) {
    assert.equal((await call('settings', { body: { tipsSeen }, headers: bearer('app-abc123') })).status, 400);
  }
  assert.equal((await release('nope')).status, 400);
  assert.equal((await release('constructor')).status, 400);
  assert.equal((await release('pictures', 'ja')).status, 400);
});

test('a tip waits until the device can use the function', () => {
  const ids = TIPS.filter((t) => !t.for.includes('mod')).map((t) => t.id);
  const got = (ctx) => usable(ids, ctx).map((t) => t.id);
  assert.deepEqual(got({ images: false, targets: 0, push: 'none' }), ['language', 'orbits', 'composer', 'nightPreview', 'newLook', 'pagerView']);
  assert.ok(got({ images: true, targets: 0, push: 'none' }).includes('pictures'));
  assert.ok(got({ images: false, targets: 2, push: 'none' }).includes('severalCircles'));
  assert.ok(!got({ images: false, targets: 0, push: 'on' }).includes('pagerPush'));
});

// ---------- Patch 112: the moderator page ----------
const modCall = async (secret, action, body = {}) => {
  const req = request({ body, headers: { 'x-circle-token': `c-ooc.${secret}` } });
  req.params = { action };
  return loadFunctions('functions/mod.js').get('mod')(req, context());
};
const { renewModToken } = require(src('lib/mod-token'));
const { getCircle, resetCircle } = require(src('lib/circles'));
const { ACTIONS } = require(src('lib/circle-admin'));

test('the moderator gets the tips once, a new link shows them again', async () => {
  let secret = await renewModToken('c-ooc');
  const open = async () => (await modCall(secret, 'overview')).jsonBody.tips;
  assert.deepEqual(await open(), { open: [], all: [] }, 'drafts');
  await release('modQueue');
  await release('modSend');
  await release('pictures');
  assert.deepEqual(await open(), { open: ['modQueue', 'modSend'], all: ['modQueue', 'modSend'] }, 'not those of the app');
  assert.deepEqual((await appTips()).all, ['pictures'], 'and the app not those of the moderator');
  assert.equal((await modCall(secret, 'tips-seen', { ids: ['modQueue'] })).jsonBody.ok, true);
  assert.deepEqual((await open()).open, ['modSend']);
  await resetCircle('c-ooc');
  assert.deepEqual((await open()).open, ['modSend'], 'also after a reset');
  secret = await renewModToken('c-ooc');
  assert.deepEqual((await open()).open, ['modQueue', 'modSend'], 'maybe someone else now');
});

test('the moderator: no tips without the add-on, nonsense is refused', async () => {
  const secret = await renewModToken('c-ooc');
  await release('modQueue');
  for (const ids of [undefined, [], 'modQueue', ['nope'], ['pictures'], [1]]) assert.equal((await modCall(secret, 'tips-seen', { ids })).status, 400);
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', tips: false });
  require(src('lib/addons')).clearCache();
  assert.equal((await modCall(secret, 'overview')).jsonBody.tips, undefined);
});

test('the operator on the moderator page gets the drafts and has no way to mark them for the moderator', async () => {
  const res = await ACTIONS.overview({ circle: await getCircle('c-ooc', { fresh: true }), body: {}, query: null, context: context(), role: 'operator' });
  assert.equal(res.jsonBody.tips.open.length, TIPS.filter((t) => t.for.includes('mod')).length);
  assert.equal(ACTIONS['tips-seen'], undefined);
});
