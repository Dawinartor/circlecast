// Patch 95: add-ons "tips" and "ui" per circle, the orbits of the waiting messages (Patch 105)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Orbits = require(src('web/shared/orbits'));
const { hashToken } = require(src('lib/auth'));
const { getCircle, resetCircle } = require(src('lib/circles'));
const { setAccess } = require(src('lib/memberships'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { setReleased } = require(src('lib/tips'));
const { berlinParts } = require(src('lib/rules'));
const handlers = loadFunctions('functions/send.js');

const TOKEN = 'T'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', maxPerDay: 5, maxWaiting: 3 });
  env.addCircle('c-tic', { name: 'Tee', color: '#5AA9E6', maxPerDay: 3 });
  env.addDevice('app-abc123', { circleId: 'c-ooc', type: 'app', tokenHash: hashToken(TOKEN) });
});
const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
const status = async () => (await handlers.get('status')(request({ body: { details: true }, headers: { authorization: `Bearer app-abc123:${TOKEN}` } }), context())).jsonBody;

test('the new look needs both switches and stays when the circle is reset', async () => {
  assert.deepEqual((await status()).addons, { ui: false, help: false, join: false }, 'off at first');
  await op('addon-set', { addon: 'ui', on: true });
  assert.equal((await status()).addons.ui, false, 'not yet in this circle');
  await op('circle-update', { circleId: 'c-ooc', uiAllowed: true });
  assert.equal((await status()).addons.ui, true);
  assert.equal((await getCircle('c-tic')).uiAllowed, false, 'other circles keep the old one');
  await resetCircle('c-ooc');
  assert.equal((await getCircle('c-ooc')).uiAllowed, true);
  await op('addon-set', { addon: 'ui', on: false });
  assert.equal((await status()).addons.ui, false);
});

test('tips only in circles with the add-on; the release alone is not enough', async () => {
  await setReleased('newLook', true);
  assert.equal((await status()).tips, undefined);
  await op('addon-set', { addon: 'tips', on: true });
  await op('circle-update', { circleId: 'c-ooc', tipsAllowed: true });
  assert.deepEqual((await status()).tips.open, ['newLook']);
});

test('orbits: one circle, its waiting messages with their places (Patch 105)', async () => {
  env.addMessage({ from: 'app-abc123', circleId: 'c-ooc', status: 'queued', text: 'Eins', day: '2020-01-01' });
  const list = Orbits.items(await status());
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].name, list[0].free, list[0].mine.length], ['Only One Coffee', 5, 1], 'from yesterday: takes nothing from today');
  assert.deepEqual([list[0].mine[0].place, list[0].mine[0].text], [1, 'Eins']);
  assert.match(list[0].mine[0].id, /^\d{13}-/);
  assert.equal(Orbits.summary(list), 'Deine Nachricht kreist');
  assert.deepEqual(Orbits.items(null), []);
});

test('orbits: every circle its own queue, the ones with something waiting first', async () => {
  await setAccess(env.t('Devices').get('device', 'app-abc123'), { write: ['c-tic'] });
  env.addMessage({ from: 'pager-x', circleId: 'c-tic', status: 'queued', text: 'Fremd' });
  const res = await handlers.get('send')(request({ body: { text: 'Hallo', circles: ['c-tic'] }, headers: { authorization: `Bearer app-abc123:${TOKEN}` } }), context());
  assert.equal(res.status, 202);
  const list = Orbits.items(await status());
  assert.deepEqual(list.map((c) => [c.id, c.color, c.free, c.mine.map((m) => m.place)]), [['c-tic', '#5AA9E6', 2, [2]], ['c-ooc', '#1D9E75', 5, []]]);
});

test('orbits: the words and the places on the ring', () => {
  assert.deepEqual([1, 3, null].map((place) => Orbits.placeText({ place })), ['als Nächste', 'Platz 3', 'per Los']);
  const c = (...places) => ({ mine: places.map((place) => ({ place })) });
  assert.equal(Orbits.summary([c()]), '');
  assert.equal(Orbits.summary([c(1, 4)]), 'Deine Nachrichten kreisen');
  assert.equal(Orbits.summary([c(1), c(2)]), 'Du kreist in 2 Circles');
  for (const last of [1, 9, 10, 40]) assert.ok(last * Orbits.stepFor(last) <= 310, 'never past the start again');
  for (const n of [1, 2, 4, 5, 8]) {
    const g = Orbits.geometry(n);
    assert.ok(g.radius(n - 1) <= 168.01 || n > 4, 'inside'); assert.ok(g.radius(0) - g.display >= 20 && g.display >= 70, n + ' orbits');
    assert.ok(g.radius(n - 1) + g.dot <= 186, n + ' orbits stay inside the picture');
  }
});

test('one waiting message is taken back by its id, only the own one and only there (Patch 105)', async () => {
  const auth = { authorization: `Bearer app-abc123:${TOKEN}` };
  const back = (body) => handlers.get('withdraw')(request({ body, headers: auth }), context());
  await setAccess(env.t('Devices').get('device', 'app-abc123'), { write: ['c-tic'] });
  await handlers.get('send')(request({ body: { text: 'Hallo', circles: ['c-ooc', 'c-tic'] }, headers: auth }), context());
  env.addMessage({ from: 'pager-x', circleId: 'c-ooc', status: 'queued', text: 'Fremd' });
  const tic = (await status()).copies.find((m) => m.circleId === 'c-tic');
  let res = await back({ id: tic.id, circleId: 'c-tic' });
  assert.equal(res.jsonBody.withdrawn, 1);
  const queued = () => env.t('Messages').all().filter((m) => m.status === 'queued');
  assert.deepEqual(queued().map((m) => m.text).sort(), ['Fremd', 'Hallo'], 'the copy in the other circle stays');
  const strange = queued().find((m) => m.text === 'Fremd');
  res = await back({ id: strange.rowKey });
  assert.equal(res.jsonBody.withdrawn, 0, 'not its own');
  assert.equal((await back({ id: 'x' })).status, 400);
});

test('both pages and the app shell load the new files', () => {
  const sw = fs.readFileSync(src('web/app/sw.js'), 'utf8');
  const start = fs.readFileSync(src('web/app/start.html'), 'utf8');
  const page = fs.readFileSync(src('functions/page.js'), 'utf8');
  for (const [, file] of start.matchAll(/<script src="(\/api\/assets\/[^"]+)"/g)) {
    assert.ok(sw.includes(`'${file}'`), `${file} is not in the app shell`);
    assert.ok(page.includes(file), `${file}: the send page has another version`);
  }
});

test('the tip about the bar leads to where the bar is, not to "Mehr" (Patch 100)', () => {
  for (const file of ['web/app/app.js', 'functions/page.js']) {
    const action = fs.readFileSync(src(file), 'utf8').match(/newLook\(\) \{(.*)\},/)[1];
    assert.match(action, /show\('home'\)|selectTab\('pager'\)/, file);
    assert.match(action, /\.cc-gear, \.cc-bar button/, file);
  }
});
