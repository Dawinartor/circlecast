// Patch 95: add-ons "tips" and "ui" per circle, the overview of the circles
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Overview = require(src('web/shared/overview'));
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
  assert.deepEqual((await status()).addons, { ui: false, help: false }, 'off at first');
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

test('overview: sent, waiting and free per circle', async () => {
  const day = berlinParts().day;
  env.addMessage({ from: 'app-abc123', circleId: 'c-ooc', status: 'sent', day });
  env.addMessage({ from: 'app-abc123', circleId: 'c-ooc', status: 'queued', day });
  let list = Overview.items(await status());
  assert.equal(list.length, 1, 'one circle, one line');
  assert.deepEqual([list[0].name, list[0].sent, list[0].waiting, list[0].free], ['Only One Coffee', 1, 1, 3]);
  await setAccess(env.t('Devices').get('device', 'app-abc123'), { write: ['c-tic'] });
  list = Overview.items(await status());
  assert.deepEqual(list.map((i) => [i.id, i.sent, i.waiting, i.free, i.home]), [['c-ooc', 1, 1, 3, true], ['c-tic', 0, 0, 3, false]]);
  assert.equal(list[1].color, '#5AA9E6');
});

test('overview: a message still waiting from yesterday takes nothing from today', async () => {
  env.addMessage({ from: 'app-abc123', circleId: 'c-ooc', status: 'queued', day: '2020-01-01' });
  const [i] = Overview.items(await status());
  assert.deepEqual([i.sent, i.waiting, i.free], [0, 1, 5]);
  assert.deepEqual(Overview.text(i), ['0 gesendet', '1 wartet', '5 frei']);
  assert.deepEqual(Overview.items(null), []);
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
