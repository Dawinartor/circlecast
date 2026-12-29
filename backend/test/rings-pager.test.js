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
const ON = { plans: Object.fromEntries(SPANS.map((s) => [s, { on: true }])) };
const count = (day, hours) => {
  const list = Array(24).fill(0);
  for (const [h, n] of Object.entries(hours)) list[h] = n;
  env.t('Rings').put({ partitionKey: 'c-a', rowKey: 'd-' + day, n: list.reduce((a, b) => a + b, 0), hours: JSON.stringify(list) });
};
const token = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const post = (name, body = {}, id = 'pager-a1') => handlers.get(name)(request({ body: { device: id, token: token(id), ...body } }), context());

test('rules for the pager: only what it can follow without knowing more', () => {
  const plan = planOf({});
  const all = withChange(plan, ON).plan;
  assert.deepEqual(Object.values(rulesFor(plan, '2026-05-01')), ['off', 'off', 'off', 'off'], 'off at first');
  assert.deepEqual(rulesFor(all, '2026-05-01'), { week: 'w6@night', month: 'ml@night', year: 'y12-31@night', total: 'y05-01@night' });
  assert.equal(rulesFor(all, '2028-02-29').total, 'y02-28@night', 'every year');
  const { plan: less } = withChange(all, { plans: { month: { on: false } } });
  assert.deepEqual(Object.values(rulesFor(less, '2026-05-01')).filter((r) => r === 'off').length, 1);
  // The firmware's tests read the same kind of text (firmware/test/test_rings_logic)
  for (const r of Object.values(rulesFor(all, null))) assert.match(r, /^(w[0-6]|m[1l]|y\d\d-\d\d)@night$/);
});

test('saving: twin and table; the twin only when the rules change', async () => {
  const res = await post('rings', { ...ON, lang: 'en' });
  assert.equal(res.jsonBody.ok, true, JSON.stringify(res.jsonBody));
  assert.deepEqual(planOf(env.t('Devices').get('device', 'pager-a1')), res.jsonBody.rings);
  assert.deepEqual(env.iot.twinUpdates.at(-1).patch.properties.desired.rings, { week: 'w6@night', month: 'ml@night', year: 'y12-31@night', total: 'y05-01@night' });
  const before = env.iot.twinUpdates.length;
  await post('rings', { lang: 'tr' });
  assert.equal(env.iot.twinUpdates.length, before, 'another language costs no IoT Hub message');
  await post('rings', { plans: { year: { on: false } } });
  assert.equal(env.iot.twinUpdates.length, before + 1);
  env.iot.failTwin.add('pager-a1');
  assert.equal((await post('rings', { plans: { week: { on: false } } })).status, 503);
  const plan = planOf(env.t('Devices').get('device', 'pager-a1'));
  assert.deepEqual([plan.lang, plan.plans.year.on, plan.plans.week.on], ['tr', false, true]);
});

test('who may: only pagers, only with the add-on, only sensible choices', async () => {
  assert.equal((await post('rings', ON, 'pager-b1')).status, 403);
  assert.equal((await post('rings', { plans: { week: { on: 'yes' } } })).status, 400);
  assert.equal((await post('rings', { lang: 'fr' })).status, 400);
  assert.equal((await post('rings', { plans: { day: { on: true } } })).status, 400);
  assert.equal((await post('rings', { plans: { week: true } })).status, 400);
  const t = newToken();
  env.addDevice('app-aaaaaa1', { circleId: 'c-a', type: 'app', tokenHash: hashToken(t) });
  const app = (name, body = ON) => handlers.get(name)(request({ body, headers: { authorization: `Bearer app-aaaaaa1:${t}` } }), context());
  assert.equal((await app('rings')).status, 400);
  assert.equal((await app('ringsPreview')).status, 400);
  // The style is for the phone too (Patch 132), and never touches a twin
  assert.deepEqual((await app('rings', { style: 'wave', lang: 'de' })).jsonBody, { ok: true, rings: { style: 'wave', lang: 'de' } });
  assert.equal(env.iot.twinUpdates.length, 0);
  assert.deepEqual((await app('status', { details: true })).jsonBody.settings.rings, { style: 'wave' });
  assert.equal((await handlers.get('rings')(request({ body: { device: 'pager-a1', token: 'x'.repeat(16) } }), context())).status, 401);
});

test('the status brings the setting, the start day and whether the firmware can', async () => {
  const status = async (id) => (await post('status', { details: true }, id)).jsonBody;
  const a = await status('pager-a1');
  assert.equal(a.addons.rings, true);
  assert.deepEqual([a.settings.rings.plans.week.on, a.settings.rings.since, a.settings.rings.ready], [false, '2026-05-01', true]);
  assert.equal((await status('pager-b1')).settings.rings, undefined, 'add-on off');
  assert.deepEqual(['v0.11.0', 'v0.11.2', 'v1.0.0', 'v0.10.1-6-gabc1234-dirty', 'v0.10.1', 'v0.9.0', null, 'Nov 30 2026'].map(ready), [true, true, true, true, false, false, false, false]);
});

test('the preview: a control message with the first span that is on', async () => {
  await post('rings', { plans: { month: { on: true }, year: { on: true } } });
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

test('a day and time of its own (Patch 132)', async () => {
  const own = (span, day, minute) => ({ plans: { [span]: { own: true, day, minute } } });
  const { plan } = withChange(withChange(planOf({}), ON).plan, { plans: { ...own('week', 4, 1140).plans, ...own('month', 1, 600).plans, ...own('year', 1, 1080).plans, ...own('total', 1, 1200).plans } });
  assert.deepEqual(rulesFor(plan, '2026-05-01'), { week: 'w4@1140', month: 'm1@600', year: 'y01-01@1080', total: 'y12-31@1200' });
  // Back to "before the quiet hours": the usual day, the chosen one is kept for later
  const { plan: night } = withChange(plan, { plans: { week: { own: false } } });
  assert.equal(rulesFor(night, '2026-05-01').week, 'w6@night');
  assert.equal(night.plans.week.day, 4);
  for (const [span, day, minute] of [['week', 7, 1140], ['month', 2, 1140], ['week', -1, 1140], ['week', 1.5, 1140], ['week', 1, 1141], ['week', 1, 1440], ['week', 1, -15], ['week', 1, '1140']]) {
    assert.equal((await post('rings', own(span, day, minute))).status, 400, `${span} ${day} ${minute}`);
  }
  assert.match((await post('rings', own('week', 1, 22 * 60))).jsonBody.error, /außerhalb der Nachtruhe/, 'quiet from 22 to 7');
  assert.equal((await post('rings', own('week', 1, 6 * 60 + 45))).status, 400);
  assert.equal((await post('rings', own('week', 1, 7 * 60))).jsonBody.ok, true);
  assert.equal((await post('rings', own('week', 1, 21 * 60 + 45))).jsonBody.ok, true);
});

test('the wave reaches the pager with its style', async () => {
  await post('rings', { style: 'wave' });
  assert.equal((await post('rings', { style: 'rays' })).status, 400);
  const req = request({ method: 'GET', headers: { authorization: `Bearer pager-a1:${token('pager-a1')}` }, query: { span: 'week', for: 'pager' } });
  assert.equal((await handlers.get('device-rings')(req, context())).jsonBody.style, 'wave');
});

test('the page: when in words, and only times outside the quiet hours', () => {
  const Setup = require(src('web/shared/rings-setup'));
  const setting = { ...withChange(planOf({}), ON).plan, since: '2026-05-01' };
  assert.deepEqual(SPANS.map((s) => Setup.whenText(s, setting)), ['Sonntag, vor der Nachtruhe', 'Letzter Tag, vor der Nachtruhe', '31. Dezember, vor der Nachtruhe', '1. Mai, vor der Nachtruhe']);
  setting.plans.week = { on: true, own: true, day: 4, minute: 1140 };
  assert.equal(Setup.whenText('week', setting), 'Freitag, 19:00 Uhr');
  setting.plans.month.on = false;
  assert.equal(Setup.summary(setting), 'Woche, Jahr, Gesamt');
  assert.equal(Setup.summary(planOf({})), 'Aus');
  assert.equal(Setup.summary({ style: 'wave' }), 'Welle');
  const night = { from: 22, until: 6 };
  assert.equal(Setup.step(night, 21 * 60 + 45, 15), null, 'nothing later on this day');
  assert.equal(Setup.step(night, 6 * 60, -15), null);
  assert.equal(Setup.step({ from: 1, until: 5 }, 45, 15), 300, 'jumps over the quiet hours');
  assert.equal(Setup.step({ from: 7, until: 7 }, 1425, 15), null);
  // The same rule as the backend's
  const { awake } = require(src('lib/rings-plan'));
  for (let m = 0; m < 1440; m += 15) assert.equal(awake(m), !Setup.isQuiet({ from: 22, until: 7 }, m), String(m));
});

test('no switch above the four periods any more (Patch 143)', async () => {
  // Saved before: switched off stays off, switched on keeps its periods
  const old = (on) => planOf({ rings: JSON.stringify({ on, style: 'wave', lang: 'tr', plans: { week: { on: true, own: true, day: 4, minute: 1140 }, month: { on: false, own: false, day: 0, minute: 1140 } } }) });
  assert.deepEqual(Object.values(rulesFor(old(false), '2026-05-01')), ['off', 'off', 'off', 'off']);
  assert.deepEqual([old(false).style, old(false).plans.week.minute], ['wave', 1140], 'the rest stays');
  assert.equal(rulesFor(old(true), '2026-05-01').week, 'w4@1140');
  await post('rings', { style: 'wave' });
  assert.equal(env.iot.twinUpdates.length, 0, 'the style alone never reaches the twin');
});
