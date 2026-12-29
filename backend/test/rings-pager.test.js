// Patch 131: the growth rings on the pager: when (lib/rings-plan.js), the words (lib/rings-pager.js),
// POST /api/rings and /api/rings/preview
const { setup, request, context, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const handlers = loadFunctions('functions/rings.js', 'functions/send.js');
const { sendToken } = require(src('lib/rules'));
const { ringsOf, SPANS } = require(src('lib/rings'));
const { planOf, rulesFor, withChange, ready } = require(src('lib/rings-plan'));
const { forPager } = require(src('lib/rings-pager'));
const { newToken, hashToken } = require(src('lib/auth'));

const NOW = Date.parse('2026-12-30T12:00:00Z');
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  env = setup();
  env.addCircle('c-a', { ringsAllowed: true });
  env.addCircle('c-b');
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', rings: true });
  env.addDevice('pager-a1', { circleId: 'c-a', connected: true, firmware: 'v0.11.0' });
  env.addDevice('pager-b1', { circleId: 'c-b', connected: true });
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'meta', since: '2026-05-01', countedUntil: '2026-12-29' });
});
const count = (day, hours) => {
  const list = Array(24).fill(0);
  for (const [h, n] of Object.entries(hours)) list[h] = n;
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'd-' + day, n: list.reduce((a, b) => a + b, 0), hours: JSON.stringify(list) });
};
const token = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const post = (name, body = {}, id = 'pager-a1') => handlers.get(name)(request({ body: { device: id, token: token(id), ...body } }), context());

test('rules for the pager: only what it can follow without knowing more', () => {
  const plan = planOf({});
  assert.deepEqual(Object.values(rulesFor(plan, '2026-05-01')), ['off', 'off', 'off', 'off'], 'off at first');
  assert.deepEqual(rulesFor({ ...plan, on: true }, '2026-05-01'), { week: 'w6@night', month: 'ml@night', year: 'y12-31@night', total: 'y05-01@night' });
  assert.equal(rulesFor({ ...plan, on: true }, '2028-02-29').total, 'y02-28@night', 'every year');
  const { plan: less } = withChange({ ...plan, on: true }, { plans: { month: { on: false } } });
  assert.deepEqual(Object.values(rulesFor(less, '2026-05-01')).filter((r) => r === 'off').length, 1);
  // The firmware's tests read the same kind of text (firmware/test/test_rings_logic)
  for (const r of Object.values(rulesFor({ ...plan, on: true }, null))) assert.match(r, /^(w[0-6]|m[1l]|y\d\d-\d\d)@night$/);
});

test('saving: twin and table; the twin only when the rules change', async () => {
  const res = await post('rings', { on: true, lang: 'en' });
  assert.equal(res.jsonBody.ok, true, JSON.stringify(res.jsonBody));
  assert.equal(res.jsonBody.rings.on, true);
  assert.deepEqual(planOf(env.t('Devices').get('device', 'pager-a1')), res.jsonBody.rings);
  assert.deepEqual(env.iot.twinUpdates.at(-1).patch.properties.desired.rings, { week: 'w6@night', month: 'ml@night', year: 'y12-31@night', total: 'y05-01@night' });
  const before = env.iot.twinUpdates.length;
  await post('rings', { lang: 'tr' });
  assert.equal(env.iot.twinUpdates.length, before, 'another language costs no IoT Hub message');
  await post('rings', { plans: { year: { on: false } } });
  assert.equal(env.iot.twinUpdates.length, before + 1);
  env.iot.failTwin.add('pager-a1');
  assert.equal((await post('rings', { on: false })).status, 503);
  const plan = planOf(env.t('Devices').get('device', 'pager-a1'));
  assert.deepEqual([plan.lang, plan.on, plan.plans.year.on, plan.plans.week.on], ['tr', true, false, true]);
});

test('who may: only pagers, only with the add-on, only sensible choices', async () => {
  assert.equal((await post('rings', { on: true }, 'pager-b1')).status, 403);
  assert.equal((await post('rings', { on: 'yes' })).status, 400);
  assert.equal((await post('rings', { lang: 'fr' })).status, 400);
  assert.equal((await post('rings', { plans: { day: { on: true } } })).status, 400);
  assert.equal((await post('rings', { plans: { week: true } })).status, 400);
  const t = newToken();
  env.addDevice('app-aaaaaa1', { circleId: 'c-a', type: 'app', tokenHash: hashToken(t) });
  const app = (name) => handlers.get(name)(request({ body: { on: true }, headers: { authorization: `Bearer app-aaaaaa1:${t}` } }), context());
  assert.equal((await app('rings')).status, 400);
  assert.equal((await app('ringsPreview')).status, 400);
  assert.equal((await handlers.get('rings')(request({ body: { device: 'pager-a1', token: 'x'.repeat(16) } }), context())).status, 401);
});

test('the status brings the setting, the start day and whether the firmware can', async () => {
  const status = async (id) => (await post('status', { details: true }, id)).jsonBody;
  const a = await status('pager-a1');
  assert.equal(a.addons.rings, true);
  assert.deepEqual([a.settings.rings.on, a.settings.rings.since, a.settings.rings.ready], [false, '2026-05-01', true]);
  assert.equal((await status('pager-b1')).settings.rings, undefined, 'add-on off');
  assert.deepEqual(['v0.11.0', 'v0.11.2', 'v1.0.0', 'v0.10.1-6-gabc1234-dirty', 'v0.10.1', 'v0.9.0', null, 'Nov 30 2026'].map(ready), [true, true, true, true, false, false, false, false]);
});

test('the preview: a control message with the first span that is on', async () => {
  await post('rings', { on: true, plans: { week: { on: false } } });
  const res = await post('ringsPreview');
  assert.deepEqual(res.jsonBody, { ok: true, span: 'month', seconds: 15 });
  assert.deepEqual(JSON.parse(env.iot.sent[0].payload), { type: 'rings-preview', span: 'month', seconds: 15 });
  env.iot.devices.get('pager-a1').connectionState = 'Disconnected';
  assert.equal((await post('ringsPreview')).status, 409);
});

test('the pager gets everything ready to draw', async () => {
  count('2026-12-28', { 9: 3 });
  count('2026-12-29', { 9: 1200 });
  const req = request({ method: 'GET', headers: { authorization: `Bearer pager-a1:${token('pager-a1')}` }, query: { span: 'week', for: 'pager' } });
  const { jsonBody } = await handlers.get('device-rings')(req, context());
  assert.deepEqual(Object.keys(jsonBody), ['style', 'total', 'best', 'words', 'rings', 'bars']);
  assert.deepEqual(jsonBody.words, [['KW 53', 'eure Woche'], ['1.203', 'Nachrichten'], ['Di', 'am meisten']]);
  assert.equal(jsonBody.rings.length, 7);
  assert.deepEqual(jsonBody.bars, [3, 1200, 0, 0, 0, 0, 0]);
  assert.ok(JSON.stringify(jsonBody).length < 30 * 1024, 'what the pager takes at most');
});

test('the largest answer still fits the pager', async () => {
  for (let d = Date.parse('2026-01-01T12:00:00Z'); d < NOW - 86_400_000; d += 86_400_000) count(new Date(d).toISOString().slice(0, 10), { 9: 7 });
  const size = JSON.stringify(forPager(await ringsOf('c-a', 'year'), { lang: 'de', today: '2026-12-30' })).length;
  assert.ok(size > 5000 && size < 10_000, String(size));
});

// The fonts on the pager: Latin-1. The big line has room for 8 letters, the small one for 11
test('all words fit the pager, in every language, span and month', async () => {
  const days = Array.from({ length: 12 }, (_, m) => `2026-${String(m + 1).padStart(2, '0')}-17`);
  for (const day of days) count(day, { 9: 4 });
  count('2026-12-29', { 9: 123456 });
  const seen = new Set();
  for (const lang of ['de', 'en', 'tr']) {
    for (const span of SPANS) {
      for (const day of [...days, '2026-12-30', '2027-01-01', '2026-06-01']) {
        const data = await ringsOf('c-a', span, Date.parse(day + 'T10:00:00Z'));
        for (let best = 0; best < data.rings.length; best++) {
          for (const [big, small] of forPager({ ...data, best }, { lang, today: day }).words) {
            seen.add(big); seen.add(small);
            assert.ok(big && small && big.length <= 8 && small.length <= 11, `${lang} ${span} ${day}: ${big} / ${small}`);
            assert.match(big + small, /^[\x20-\x7e\xa1-\xff]+$/, `${lang}: ${big} / ${small}`);
          }
        }
      }
    }
  }
  for (const w of ['KW 51', 'Week 51', '51. hf.', 'Dez', 'Dec', '12.2026', 'Mär', 'Çar', 'bu hafta', 'geçen ay', 'seit 2026']) assert.ok(seen.has(w), w);
  // The big font (32 px) was made for exactly these letters
  const font = fs.readFileSync(src('../../firmware/include/fonts/JetBrainsMonoRings32.h'), 'utf8');
  const bytes = Buffer.from([...font.matchAll(/0x([0-9a-f]{2})/g)].map((m) => parseInt(m[1], 16)));
  const has = new Set(Array.from({ length: bytes.readInt32BE(0) }, (_, i) => String.fromCodePoint(bytes.readInt32BE(24 + i * 28))));
  for (const w of seen) if (w.length <= 5) for (const c of w) assert.ok(has.has(c) || c === "'", `font: ${c} in ${w}`);
});
