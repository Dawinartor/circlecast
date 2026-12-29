// Patch 130: the growth rings for phone and pager (lib/rings.js, GET /api/device/rings, web/shared/rings.js)
const { setup, request, context, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const handlers = loadFunctions('functions/rings.js');
const rings = require(src('lib/rings'));
const auth = require(src('lib/auth'));
const View = require(src('web/shared/rings'));

const NOW = Date.parse('2026-12-30T12:00:00Z');   // Wednesday
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  env = setup();
  env.addCircle('c-a', { ringsAllowed: true });
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', rings: true });
});
const day = (d, hours, id = 'c-a') => {
  const list = Array(24).fill(0);
  for (const [h, n] of Object.entries(hours)) list[h] = n;
  env.t('Rings').put({ partitionKey: id, rowKey: 'd-' + d, n: list.reduce((a, b) => a + b, 0), hours: JSON.stringify(list) });
};
const meta = (since, countedUntil = '2026-12-29') => env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'meta', since, countedUntil });
const year = (y, n) => env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'y-' + y, n });
const at = (iso) => Date.parse(iso);

test('week: a ring per day, the hour is the place, today is live', async () => {
  meta('2026-12-01');
  day('2026-12-28', { 7: 1, 14: 2 });   // quiet 22 to 7: 15 hours
  day('2026-12-29', { 21: 1 });
  env.addMessage({ rowKey: `${NOW - 3600e3}-aaaaaa`, from: 'pager-a1', circleId: 'c-a', status: 'sent', sentAt: '2026-12-30T11:00:00Z' });
  const r = await rings.ringsOf('c-a', 'week');
  assert.deepEqual([r.from, r.to, r.total, r.best, r.per, r.top], ['2026-12-28', '2027-01-03', 5, 0, 1, 7]);
  assert.deepEqual(r.rings.map((x) => x.n), [3, 1, 1, 0, 0, 0, 0]);
  const [first, two, half] = View.read(r.rings[0].at);
  assert.ok(first > 0 && first < 1 / 15, 'the end of the quiet hours is at the top');
  assert.ok(two > 7 / 15 && half < 8 / 15 && two < half, '14:00 is almost half around');
  assert.ok(View.read(r.rings[1].at)[0] > 14 / 15);
  assert.deepEqual(r, await rings.ringsOf('c-a', 'week'), 'the same pattern every time');
});

test('messages in the quiet hours stand at the end', async () => {
  meta('2026-12-01');
  day('2026-12-28', { 23: 1, 3: 1 });
  const r = await rings.ringsOf('c-a', 'week');
  for (const p of View.read(r.rings[0].at)) assert.ok(p > 14 / 15 && p < 1);
});

test('on the first day of a period the one that just ended, if there was one', async () => {
  meta('2026-11-01');
  day('2026-12-21', { 9: 2 });
  assert.equal((await rings.ringsOf('c-a', 'week', at('2026-12-28T10:00:00Z'))).from, '2026-12-21', 'Monday');
  assert.equal((await rings.ringsOf('c-a', 'week', at('2026-12-29T10:00:00Z'))).from, '2026-12-28', 'Tuesday');
  assert.deepEqual((({ from, to }) => [from, to])(await rings.ringsOf('c-a', 'month', at('2027-01-01T10:00:00Z'))), ['2026-12-01', '2026-12-31']);
  assert.equal((await rings.ringsOf('c-a', 'year', at('2027-01-01T10:00:00Z'))).from, '2026-01-01');
  assert.equal((await rings.ringsOf('c-a', 'year', at('2027-01-02T10:00:00Z'))).from, '2027-01-01');
  assert.equal((await rings.ringsOf('c-empty', 'week', at('2026-12-28T10:00:00Z'))).from, '2026-12-28', 'nothing before');
});

test('month: calendar weeks, 4 to 6 rings, week 53', async () => {
  const keys = async (iso) => (await rings.ringsOf('c-a', 'month', at(iso))).rings.map((r) => r.key);
  assert.deepEqual(await keys('2026-12-15T10:00:00Z'), ['49', '50', '51', '52', '53']);
  assert.deepEqual(await keys('2027-02-10T10:00:00Z'), ['5', '6', '7', '8'], '1 February is a Monday');
  assert.equal((await keys('2026-08-10T10:00:00Z')).length, 6);
  assert.deepEqual(await keys('2027-01-10T10:00:00Z'), ['53', '1', '2', '3', '4']);
  meta('2026-12-01');
  day('2026-12-07', { 12: 1 });   // Monday
  day('2026-12-13', { 12: 1 });   // Sunday
  const r = await rings.ringsOf('c-a', 'month');
  const [mo, su] = View.read(r.rings[1].at);
  assert.ok(mo < 1 / 7 && su > 6 / 7);
  assert.equal(r.wave.length, 31);
  assert.deepEqual(r.wave[6], { n: 1, ring: 1 });
});

test('year: a ring per month, also in a leap year', async () => {
  meta('2028-01-01', '2028-02-29');
  day('2028-02-29', { 12: 4 });
  const r = await rings.ringsOf('c-a', 'year', at('2028-03-02T10:00:00Z'));
  assert.deepEqual(r.rings.map((x) => x.key), Array.from({ length: 12 }, (_, i) => `2028-${String(i + 1).padStart(2, '0')}`));
  assert.equal(r.rings[1].n, 4);
  assert.equal(r.best, 1);
  assert.ok(View.read(r.rings[1].at).every((p) => p > 28 / 31 && p < 29 / 31));
});

test('total: the last five years, but the number counts since the beginning', async () => {
  meta('2026-05-01', '2032-06-01');
  for (let y = 2026; y <= 2032; y++) year(y, 100);
  day('2030-03-03', { 10: 100 });
  const r = await rings.ringsOf('c-a', 'total', at('2032-06-02T10:00:00Z'));
  assert.deepEqual(r.rings.map((x) => x.key), ['2028', '2029', '2030', '2031', '2032']);
  assert.equal(r.total, 700);
  assert.equal(r.since, '2026-05-01');
  assert.equal(r.wave.length, 20, 'four quarters a year');
  assert.deepEqual((await rings.ringsOf('c-empty', 'total')).rings.map((x) => x.key), ['2026']);
});

test('many messages: one stroke stands for several, at most 240 in a ring', async () => {
  meta('2026-01-01');
  for (let d = 1; d <= 29; d++) day(`2026-12-${String(d).padStart(2, '0')}`, { 10: 30 });
  day('2026-11-05', { 10: 1 });
  const r = await rings.ringsOf('c-a', 'year');
  assert.equal(r.per, 5);
  assert.equal(View.read(r.rings[11].at).length, 174);
  assert.equal(View.read(r.rings[10].at).length, 1, 'a quiet month keeps its stroke');
  assert.equal(r.rings[11].n, 870);
});

test('nothing yet', async () => {
  for (const span of rings.SPANS) {
    const r = await rings.ringsOf('c-empty', span);
    assert.deepEqual([r.total, r.best, r.per], [0, -1, 1], span);
    assert.match(View.explain(r, 'rings'), /Noch keine/);
  }
});

const get = async (header, span = 'week') => {
  const req = request({ headers: { authorization: header } });
  req.query = new URLSearchParams(span ? { span } : {});
  return handlers.get('device-rings')(req, context());
};
test('who may see them: app and pager of the circle, not guests, only with the add-on', async () => {
  const token = 'x'.repeat(43);
  env.addDevice('app-aaaaaa1', { circleId: 'c-a', type: 'app', tokenHash: auth.hashToken(token) });
  const bearer = `Bearer app-aaaaaa1:${token}`;
  const ok = await get(bearer);
  assert.equal(ok.status, undefined, JSON.stringify(ok.jsonBody));
  assert.equal(ok.jsonBody.rings.length, 7);
  assert.equal(ok.headers['Cache-Control'], 'private, no-store');
  assert.equal((await get(bearer, 'day')).status, 400);
  assert.equal((await get('Bearer app-aaaaaa1:' + 'y'.repeat(43))).status, 401);
  assert.equal((await get('')).status, 401);
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', rings: false });
  require(src('lib/addons')).clearCache();
  require(src('lib/circles')).clearCache();
  assert.equal((await get(bearer)).status, 403);
});

test('the words fit the language and the span', async () => {
  meta('2026-05-01');
  day('2026-12-28', { 9: 3 });
  const week = await rings.ringsOf('c-a', 'week');
  assert.equal(View.ringName(week, 0, true), 'Montag');
  assert.match(View.explain(week, 'rings'), /oben ist 7 Uhr/);
  assert.match(View.explain(week, 'wave'), /Welle/);
  assert.match(View.explain({ ...week, per: 5 }, 'rings'), /Ein Strich steht hier für 5/);
  assert.equal(View.periodName(await rings.ringsOf('c-a', 'month')), 'Dezember 2026');
  assert.equal(View.ringName(await rings.ringsOf('c-a', 'month'), 4), 'KW 53');
  assert.equal(View.periodName(await rings.ringsOf('c-a', 'total')), 'Seit 1. Mai 2026');
});

test('every ring stays on the display and clear of the number', () => {
  for (const [span, counts] of [['week', [7]], ['month', [4, 5, 6]], ['year', [12]], ['total', [1, 2, 3, 4, 5]]]) {
    for (const n of counts) {
      let before = 0;
      for (let i = 0; i < n; i++) {
        const g = View.geometry(span, n, i);
        assert.ok(g.r - g.h > 52 && g.r + g.h < 119, `${span} ${n} ${i}`);
        assert.ok(g.r - g.h > before, 'rings do not touch');
        before = g.r + g.h;
      }
    }
  }
});

test('the wave: highest at the peak, never below its base', () => {
  const bars = [4, 6, 3, 9, 5, 7, 4];
  assert.equal(View.wave(bars, 3 / 7), 1);
  for (let i = 0; i < 100; i++) { const v = View.wave(bars, i / 100); assert.ok(v >= 0 && v <= 1); }
  assert.equal(View.wave([0, 0], 0.3), 0);
});

test('all circles the device is in, added up (Patch 142)', async () => {
  const token = 'x'.repeat(43);
  env.addDevice('app-aaaaaa1', { circleId: 'c-a', type: 'app', tokenHash: auth.hashToken(token) });
  for (const id of ['c-b', 'c-c', 'c-other']) env.addCircle(id);   // the add-on is only on at home
  env.addCircle('c-private', { private: true });
  const member = (id, role) => env.t('Memberships').put({ partitionKey: id, rowKey: 'app-aaaaaa1', role, createdAt: '2026-12-01T00:00:00Z' });
  member('c-b', 'member'); member('c-c', 'listen'); member('c-private', 'listen');
  require(src('lib/memberships')).clearCache();
  meta('2026-12-01');
  env.t('Rings').put({ partitionKey: 'c-b', rowKey: 'meta', since: '2026-03-01', countedUntil: '2026-12-29' });
  env.t('Rings').put({ partitionKey: 'c-b', rowKey: 'y-2026', n: 50 });
  year(2026, 3);
  day('2026-12-28', { 9: 3 });
  day('2026-12-28', { 9: 2, 14: 1 }, 'c-b');
  day('2026-12-29', { 9: 4 }, 'c-c');
  day('2026-12-29', { 9: 100 }, 'c-private');
  day('2026-12-29', { 9: 100 }, 'c-other');
  env.addMessage({ rowKey: `${NOW - 3600e3}-bbbbbb`, from: 'pager-a1', circleId: 'c-b', status: 'sent', sentAt: '2026-12-30T11:00:00Z' });
  const bearer = `Bearer app-aaaaaa1:${token}`;
  const week = (await get(bearer)).jsonBody;
  assert.deepEqual(week.rings.slice(0, 3).map((r) => r.n), [6, 4, 1]);
  assert.deepEqual([week.total, week.circles, week.since], [11, 3, '2026-03-01']);
  assert.equal((await get(bearer, 'total')).jsonBody.total, 54);
});
