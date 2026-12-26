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
  const sheet = fs.readFileSync(src('web/shared/tip-sheet.js'), 'utf8');
  for (const t of TIPS) {
    assert.match(t.id, /^[a-z][a-zA-Z0-9]{2,30}$/);
    assert.ok(t.title.length <= 26, `${t.id}: title too long`);
    assert.ok(t.text.length <= 110, `${t.id}: text too long`);
    assert.ok(t.for.length && t.for.every((f) => ['app', 'pager'].includes(f)));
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
  assert.equal((await get({ 'x-operator-key': key })).length, TIPS.length);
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
  const ids = TIPS.map((t) => t.id);
  const got = (ctx) => usable(ids, ctx).map((t) => t.id);
  assert.deepEqual(got({ images: false, targets: 0, push: 'none' }), ['nightPreview', 'pagerView']);
  assert.ok(got({ images: true, targets: 0, push: 'none' }).includes('pictures'));
  assert.ok(got({ images: false, targets: 2, push: 'none' }).includes('severalCircles'));
  assert.ok(!got({ images: false, targets: 0, push: 'on' }).includes('pagerPush'));
});
