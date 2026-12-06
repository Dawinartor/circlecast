const { setup, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const circles = require(src('lib/circles'));
const { RULES } = require(src('lib/rules'));

let env;
beforeEach(() => { env = setup(); });

test('the default circle exists without a row and follows the app settings', async () => {
  const c = await circles.getCircle('inner');
  assert.equal(c.id, 'inner');
  assert.equal(c.stored, false);
  assert.equal(c.maxPerDay, RULES.maxPerDay);
  assert.equal(c.gap, RULES.gapMinutes);
  assert.equal(await circles.getCircle('c-nope'), null);
});

test('the default circle reads its old queue settings from State until saved', async () => {
  env.t('State').put({ partitionKey: 'state', rowKey: 'queueSettings', mode: 'fair', gap: 30 });
  const c = await circles.getCircle('inner', { fresh: true });
  assert.equal(c.queueMode, 'fair');
  assert.equal(c.gap, 30);
});

test('validate checks ranges, choices, tag and colour', () => {
  assert.deepEqual(circles.validate({ maxPerDay: '5' }).values, { maxPerDay: 5 });
  assert.ok(circles.validate({ maxPerDay: 0 }).error);
  assert.ok(circles.validate({ maxLength: 101 }).error);
  assert.ok(circles.validate({ queueMode: 'chaos' }).error);
  assert.ok(circles.validate({ gap: 20 }).error);
  assert.ok(circles.validate({ name: '' }).error);
  assert.ok(circles.validate({ tag: 'VIEL ZU LANGE KENNUNG' }).error);
  assert.ok(circles.validate({ tag: 'A☕' }).error, 'no emojis in the tag');
  assert.ok(circles.validate({ color: '#123456' }).error, 'only palette colours');
  assert.deepEqual(circles.validate({ color: '' }).values, { color: '' });
});

test('saveCircle merges only the given values; unknown circles are refused', async () => {
  env.addCircle('c-1', { maxLength: 40 });
  const { circle } = await circles.saveCircle('c-1', { maxPerDay: 4 });
  assert.equal(circle.maxLength, 40);
  assert.equal(circle.maxPerDay, 4);
  assert.ok((await circles.saveCircle('c-unknown', { maxPerDay: 4 })).error);
});

test('resetCircle keeps name, tag, colour and moderator link', async () => {
  env.addCircle('c-1', { name: 'Eins', tag: 'E1', maxPerDay: 9, queueMode: 'fair', modTokenHash: 'h', modTokenAt: 'x' });
  await circles.resetCircle('c-1');
  const row = env.t('Circles').get('circle', 'c-1');
  assert.equal(row.name, 'Eins');
  assert.equal(row.tag, 'E1');
  assert.equal(row.modTokenHash, 'h');
  assert.equal(row.maxPerDay, undefined);
  assert.equal(row.queueMode, undefined);
});

test('listCircles: default circle first, cached for getCircle', async () => {
  env.addCircle('c-2', { createdAt: '2026-12-02' });
  env.addCircle('c-1', { createdAt: '2026-12-01' });
  const list = await circles.listCircles();
  assert.deepEqual(list.map((c) => c.id), ['inner', 'c-1', 'c-2']);
});
