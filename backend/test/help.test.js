// Patch 96: questions and answers, requests to the operator with their history
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { hashToken } = require(src('lib/auth'));
const { sendToken } = require(src('lib/rules'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { removeDevice } = require(src('lib/devices'));
const handlers = loadFunctions('functions/send.js', 'functions/help.js');

const NOON = Date.parse('2026-12-26T11:00:00Z');
const TOKEN = 'T'.repeat(43);
let env;
let log;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  env = setup();
  log = context();
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', help: true });
  env.addCircle('c-ooc', { name: 'Only One Coffee', helpAllowed: true });
  env.addCircle('c-tic', { name: 'Tee' });
  for (const [id, circleId, type] of [['app-abc123', 'c-ooc', 'app'], ['app-def456', 'c-ooc', 'app'], ['app-tic111', 'c-tic', 'app'], ['ha-abc123', 'c-ooc', 'ha']]) {
    env.addDevice(id, { circleId, type, tokenHash: hashToken(TOKEN), ...(id === 'app-abc123' ? { nickname: 'Küche' } : {}) });
  }
  env.addDevice('pager-a1', { circleId: 'c-ooc', connected: true, firmware: 'v0.9.1' });
});
const help = (body = {}, id = 'app-abc123', headers = {}) => handlers.get('help')(request({ body, headers: { authorization: `Bearer ${id}:${TOKEN}`, ...headers } }), log);
const ask = (text = 'Mein Display ist dunkel.', id) => help({ ask: { topic: 'pager', text } }, id);
const op = async (name, body = {}) => OPERATOR_ACTIONS[name]({ body, context: log });
const list = async () => (await op('help-list')).jsonBody.requests;
const status = async (id = 'app-abc123') => (await handlers.get('status')(request({ body: {}, headers: { authorization: `Bearer ${id}:${TOKEN}` } }), context())).jsonBody;

test('only with the add-on in the home circle, not for guests or Home Assistant', async () => {
  assert.equal((await help()).jsonBody.ok, true);
  assert.equal((await help({}, 'app-tic111')).status, 403);
  assert.equal((await help({}, 'ha-abc123')).status, 403);
  assert.equal((await help({}, 'app-zzzzzz')).status, 401);
  assert.deepEqual([(await status()).addons.help, (await status('app-tic111')).addons.help], [true, false]);
  await op('addon-set', { addon: 'help', on: false });
  assert.equal((await help()).status, 403);
});

test('a request carries what is known about the device; the text is never logged', async () => {
  const res = await handlers.get('help')(request({
    body: { device: 'pager-a1', token: sendToken(env.iot.devices.get('pager-a1').authentication.symmetricKey.primaryKey), ask: { topic: 'pager', text: 'Geheimer Text' } },
    headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)' },
  }), log);
  assert.equal(res.jsonBody.requests.length, 1);
  const [r] = await list();
  assert.deepEqual([r.deviceId, r.circleName, r.firmware, r.connected, r.phone, r.status], ['pager-a1', 'Only One Coffee', 'v0.9.1', true, 'iPhone', 'open']);
  await op('help-answer', { id: r.id, text: 'Geheime Antwort' });
  assert.ok(![...log.logs, ...log.warnings, ...log.errors].some((l) => /Geheim/.test(l)));
});

test('everyone sees only their own requests, without the notes', async () => {
  await ask('Frage von Küche');
  await ask('Frage von nebenan', 'app-def456');
  const [r] = (await help()).jsonBody.requests;
  assert.equal((await help()).jsonBody.requests.length, 1);
  await op('help-note', { id: r.id, text: 'Nur für mich' });
  assert.ok(!JSON.stringify((await help()).jsonBody).includes('Nur für mich'));
  assert.equal(ACTIONS['help-list'], undefined, 'no moderator action');
});

test('an answer lights the dot until it was seen, and closes the request', async () => {
  await ask();
  const [r] = await list();
  assert.equal((await status()).helpNews, false);
  await op('help-answer', { id: r.id, text: 'Steck ihn kurz ab.' });
  assert.equal((await status()).helpNews, true);
  const [mine] = (await help()).jsonBody.requests;
  assert.deepEqual([mine.status, mine.answer], ['answered', 'Steck ihn kurz ab.']);
  await help({ seen: true });
  assert.equal((await status()).helpNews, false);
});

test('the history keeps every step, also the replaced answer', async (t) => {
  await ask('Wie geht das?');
  const { id } = (await list())[0];
  const step = async (name, extra = {}) => { t.mock.timers.tick(60_000); assert.equal((await op(name, { id, ...extra })).jsonBody.ok, true, name); };
  await step('help-answer', { text: 'So.' });
  await step('help-reopen');
  await step('help-note', { text: 'Nochmal prüfen' });
  await step('help-answer', { text: 'Besser so.' });
  await step('help-close');
  const { history } = (await op('help-history', { id })).jsonBody;
  assert.deepEqual(history.map((h) => [h.type, h.text]), [['asked', 'Wie geht das?'], ['answered', 'So.'], ['reopened', ''], ['note', 'Nochmal prüfen'], ['changed', 'Besser so.']]);
  const [r] = await list();
  assert.equal(r.answeredAt, new Date(NOON + 60_000).toISOString(), 'the first answer counts');
  assert.equal(r.status, 'answered');
});

test('a solved request survives its device; deleting takes the history along', async () => {
  await ask();
  const { id } = (await list())[0];
  await removeDevice('app-abc123');
  assert.equal((await op('help-answer', { id, text: 'Zu spät' })).jsonBody.ok, true, 'no error without the device');
  assert.equal(env.t('Devices').get('device', 'app-abc123') ?? null, null, 'and the device does not come back');
  const [r] = await list();
  assert.deepEqual([r.nickname, r.circleName], ['Küche', 'Only One Coffee']);
  await op('help-delete', { id });
  assert.equal(env.t('Support').all().length, 0);
  assert.equal((await op('help-answer', { id, text: 'x' })).status, 404);
});

test('an idea is a topic of its own (Patch 103)', async () => {
  const res = await help({ ask: { topic: 'idea', text: 'Ein Countdown bis Silvester wäre toll.' } });
  assert.equal(res.jsonBody.ok, true);
  assert.equal(res.jsonBody.topics.idea, 'Verbesserungsvorschlag');
  assert.equal(res.jsonBody.requests[0].topic, 'idea');
  assert.equal((await list())[0].topic, 'idea');
});

test('limits: three open, five a day, length and topic', async (t) => {
  assert.equal((await ask('kurz')).status, 400);
  assert.equal((await ask('x'.repeat(501))).status, 400);
  assert.equal((await help({ ask: { topic: 'constructor', text: 'Eine Frage' } })).status, 400);
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(1000); assert.equal((await ask()).jsonBody.ok, true); }
  assert.equal((await ask()).status, 429, 'the fourth open one');
  for (const r of await list()) await op('help-close', { id: r.id });
  for (let i = 0; i < 2; i++) { t.mock.timers.tick(1000); assert.equal((await ask()).jsonBody.ok, true); }
  for (const r of await list()) await op('help-close', { id: r.id });
  assert.equal((await ask()).status, 429, 'the sixth today');
  t.mock.timers.tick(25 * 60 * 60_000);
  assert.equal((await ask()).jsonBody.ok, true);
});

test('questions: suggestions, order, change, from an answer, delete', async (t) => {
  let faq = (await op('faq-suggest')).jsonBody.faq;
  assert.equal(faq.length, 5);
  assert.equal((await op('faq-suggest')).status, 400, 'only into an empty list');
  assert.deepEqual((await help()).jsonBody.faq.map((f) => f.q), faq.map((f) => f.q));
  faq = (await op('faq-up', { id: faq[4].id })).jsonBody.faq;
  assert.match(faq[3].q, /gespeichert/);
  await op('faq-save', { id: faq[0].id, q: 'Neu gefragt?', a: 'Neu beantwortet' });
  await ask();
  const { id } = (await list())[0];
  t.mock.timers.tick(1000);
  faq = (await op('faq-save', { q: 'Aus einer Anfrage?', a: 'Ja', requestId: id })).jsonBody.faq;
  assert.deepEqual([faq[0].q, faq[5].q], ['Neu gefragt?', 'Aus einer Anfrage?'], 'new ones go to the end');
  assert.equal((await op('help-history', { id })).jsonBody.history.at(-1).type, 'faq');
  assert.equal((await op('faq-delete', { id: faq[5].id })).jsonBody.faq.length, 5);
  assert.equal((await op('faq-save', { q: '', a: 'x' })).status, 400);
});
