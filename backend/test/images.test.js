// Patch 93: pictures (add-on "images"): crop maths, sending, delivery, who may fetch, moderator
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require(src('web/shared/image-crop'));
const SendChoice = require(src('web/shared/send-choice'));
const images = require(src('lib/images'));
const { sendToken } = require(src('lib/rules'));
const { hashToken, newToken } = require(src('lib/auth'));
const { runDispatch } = require(src('lib/dispatcher'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle } = require(src('lib/circles'));
const handlers = loadFunctions('functions/send.js', 'functions/image.js', 'functions/device.js');

const JPEG = fs.readFileSync(path.join(__dirname, 'fixtures', 'picture.jpg'));
const IMAGE = JPEG.toString('base64');
const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin
let env;
let app;
const op = (name, body) => OPERATOR_ACTIONS[name]({ body, context: context() });
const mod = async (name, body, circleId) => ACTIONS[name]({ circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' });
const token = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const bearer = (id) => (id.startsWith('app') ? app : { authorization: `Bearer ${id}:${token(id)}` });
const call = (name, opts) => handlers.get(name)({ ...request(opts), query: opts.query ?? new URLSearchParams() }, context());
const post = (name, id, body = {}) => (id.startsWith('app')
  ? call(name, { body, headers: app }) : call(name, { body: { device: id, token: token(id), ...body } }));
const fetchImage = (id, ref) => call('device-image', { method: 'GET', headers: bearer(id), query: new URLSearchParams({ id: ref }) });
const lastMessage = (id) => env.iot.desired(id).lastMessage;

beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addCircle('c-tic', { name: 'The Inner Circle', tag: 'TIC', color: '#112233', maxPerDay: 5, maxWaiting: 3, imagesAllowed: true });
  env.addCircle('c-ogs', { name: "OG's", tag: 'OGS', maxPerDay: 5, maxWaiting: 3 });
  env.addDevice('pager-t1', { circleId: 'c-tic', connected: true });
  env.addDevice('pager-t2', { circleId: 'c-tic', connected: true });
  env.addDevice('pager-g1', { circleId: 'c-ogs', connected: true });
  const secret = newToken();
  env.addDevice('app-aaaa11', { type: 'app', circleId: 'c-tic', tokenHash: hashToken(secret) });
  app = { authorization: `Bearer app-aaaa11:${secret}` };
  await op('addon-set', { addon: 'images', on: true });
});

test('the crop always lies inside the photo; zooming keeps the point under the fingers', () => {
  for (const [w, h] of [[3024, 4032], [4032, 3024], [1000, 1000], [4096, 768], [90, 60]]) {
    let v = C.start(w, h);
    for (let i = 0; i < 500; i++) {
      v = i % 2 ? C.zoomAt(v, (i * 7) % 12, (i % 11) / 10, (i % 7) / 6, w, h) : C.fit({ zoom: v.zoom, x: v.x + ((i * 97) % w) - w / 2, y: v.y + ((i * 53) % h) - h / 2 }, w, h);
      const s = C.square(v, w, h);
      assert.ok(s.x >= -1e-6 && s.y >= -1e-6 && s.x + s.side <= w + 1e-6 && s.y + s.side <= h + 1e-6);
    }
  }
  const view = { zoom: 2, x: 2000, y: 2000 };
  const a = C.square(view, 4000, 4000);
  const b = C.square(C.zoomAt(view, 3, 0.3, 0.6, 4000, 4000), 4000, 4000);
  assert.ok(Math.abs(a.x + 0.3 * a.side - (b.x + 0.3 * b.side)) < 1e-6);
});

test('add-on: off at first, needs both switches; off means no new pictures', async () => {
  assert.equal((await post('status', 'pager-t1')).jsonBody.images, true);
  assert.equal((await post('status', 'pager-g1')).jsonBody.images, false, 'not allowed in this circle');
  assert.equal((await post('send', 'pager-g1', { image: IMAGE })).status, 403);
  await op('addon-set', { addon: 'images', on: false });
  assert.equal((await post('status', 'pager-t1')).jsonBody.images, false);
  assert.equal((await post('send', 'pager-t1', { image: IMAGE })).status, 403);
  assert.equal(env.t('Images').all().length, 0);
  assert.equal((await op('circle-update', { circleId: 'c-ogs', imagesAllowed: true })).jsonBody.circle.imagesGranted, true);
});

test('a picture goes through the queue like a text and counts for the daily limit', async () => {
  const res = await post('send', 'pager-t1', { image: IMAGE });
  assert.equal(res.status, 202);
  assert.equal(res.jsonBody.status.sentToday, 1);
  assert.deepEqual(res.jsonBody.status.waitingList.map(({ id, ...m }) => m), [{ position: 1, text: 'Bild', image: true }]);
  const [msg] = env.t('Messages').all();
  assert.deepEqual([msg.image, msg.text, msg.status], [true, 'Bild', 'queued']);
  const ref = `c-tic.${msg.rowKey}`;
  assert.equal((await fetchImage('pager-t2', ref)).status, 404, 'not before it went out');
  await runDispatch(context());
  assert.deepEqual([lastMessage('pager-t2').image, lastMessage('pager-t2').own, lastMessage('pager-t2').text], [ref, false, images.OLD_FIRMWARE]);
  assert.equal(lastMessage('pager-t1').own, true);
  for (const id of ['pager-t1', 'pager-t2', 'app-aaaa11']) {
    const got = await fetchImage(id, ref);
    assert.equal(got.headers['Content-Type'], 'image/jpeg');
    assert.ok(JPEG.equals(got.body), id);
  }
  const latest = (await call('device-latest', { method: 'GET', headers: app })).jsonBody.message;
  assert.deepEqual([latest.image, latest.text, latest.own], [ref, 'Bild', false]);
});

test('a text after a picture leaves no picture in the twin', async (t) => {
  await post('send', 'pager-t1', { image: IMAGE });
  await runDispatch(context());
  t.mock.timers.setTime(T10 + 2 * 3_600_000);
  await post('send', 'pager-t1', { text: 'Hallo' });
  await runDispatch(context());
  assert.equal(lastMessage('pager-t2').text, 'Hallo');
  assert.ok(!lastMessage('pager-t2').image);
});

test('who may fetch: the circle and devices reading along, nobody else', async () => {
  await post('send', 'pager-t1', { image: IMAGE });
  await runDispatch(context());
  const ref = lastMessage('pager-t2').image;
  assert.equal((await fetchImage('pager-g1', ref)).status, 404);
  await op('device-update', { deviceId: 'pager-g1', listen: ['c-tic'] });
  assert.ok((await fetchImage('pager-g1', ref)).body);
  assert.equal((await fetchImage('pager-t2', 'c-tic.nope')).status, 404);
  assert.equal((await call('device-image', { method: 'GET', headers: { authorization: `Bearer pager-t1:${token('pager-t2')}` }, query: new URLSearchParams({ id: ref }) })).status, 401);
  assert.equal((await call('device-image', { method: 'GET', headers: {}, query: new URLSearchParams({ id: ref }) })).status, 401);
});

test('anything but the CircleCast format is refused; guests and Home Assistant send none', async () => {
  const exif = Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 4, 1, 1]), JPEG.subarray(2)]);
  for (const image of ['', 'kein base64!', Buffer.from('no picture').toString('base64'), Buffer.concat([JPEG, Buffer.alloc(C.MAX_BYTES)]).toString('base64'), exif.toString('base64'), 5]) {
    assert.equal((await post('send', 'pager-t1', { image })).status, 400);
  }
  const secret = newToken();
  env.addDevice('ha-aaaa11', { type: 'ha', circleId: 'c-tic', tokenHash: hashToken(secret) });
  assert.equal((await call('send', { body: { image: IMAGE }, headers: { authorization: `Bearer ha-aaaa11:${secret}` } })).status, 403);
  assert.equal(env.t('Images').all().length, 0);
});

test('into several circles: only where pictures are on, all or nothing', async () => {
  await op('device-update', { deviceId: 'pager-t1', write: ['c-ogs'] });
  const no = await post('send', 'pager-t1', { image: IMAGE, circles: ['c-tic', 'c-ogs'] });
  assert.equal(no.status, 403);
  assert.match(no.jsonBody.error, /OGS/);
  const { targets } = (await post('status', 'pager-t1')).jsonBody;
  assert.deepEqual(targets.map((x) => x.images), [true, false]);
  assert.match(SendChoice.blocked(['c-ogs'], targets, { image: true }), /OGS/);
  assert.equal(SendChoice.blocked(['c-ogs'], targets), null);
  await op('circle-update', { circleId: 'c-ogs', imagesAllowed: true });
  assert.equal((await post('send', 'pager-t1', { image: IMAGE, circles: ['c-tic', 'c-ogs'] })).status, 202);
  await runDispatch(context());
  assert.match(lastMessage('pager-g1').image, /^c-ogs\./);
  assert.ok((await fetchImage('pager-g1', lastMessage('pager-g1').image)).body);
});

test('moderator: sees and deletes a waiting picture, finds it in the history; only the own circle', async () => {
  await post('send', 'pager-t1', { image: IMAGE });
  await post('send', 'pager-t2', { image: IMAGE });
  const [first, second] = (await mod('overview', {}, 'c-tic')).jsonBody.queue;
  assert.equal(first.image, true);
  assert.equal((await mod('image', { rowKey: first.rowKey }, 'c-tic')).jsonBody.image, IMAGE);
  assert.equal((await mod('image', { rowKey: first.rowKey }, 'c-ogs')).status, 404);
  await mod('cancel', { rowKey: second.rowKey }, 'c-tic');
  assert.equal((await mod('image', { rowKey: second.rowKey }, 'c-tic')).status, 404);
  await mod('send-now', { rowKey: first.rowKey }, 'c-tic');
  const [sent] = (await mod('overview', {}, 'c-tic')).jsonBody.history;
  assert.deepEqual([sent.rowKey, sent.image], [first.rowKey, true]);
});

test('moving into a circle whose newest message is a picture', async () => {
  await post('send', 'pager-t1', { image: IMAGE });
  await runDispatch(context());
  await op('device-update', { deviceId: 'pager-g1', circleId: 'c-tic' });
  assert.match(lastMessage('pager-g1').image, /^c-tic\./);
  assert.ok((await fetchImage('pager-g1', lastMessage('pager-g1').image)).body);
});

test('cleanup: a picture goes with its message, a waiting one stays', async (t) => {
  await post('send', 'pager-t1', { image: IMAGE });
  await post('send', 'pager-t2', { image: IMAGE });
  const [a, b] = env.t('Messages').all();
  t.mock.timers.setTime(T10 + 2 * 3_600_000);
  assert.equal(await images.deleteOrphans(), 0);
  await mod('cancel', { rowKey: a.rowKey }, 'c-tic');
  assert.equal(await images.deleteOrphans(), 1);
  assert.deepEqual(env.t('Images').all().map((r) => r.rowKey), [b.rowKey]);
});
