// Patch 74: countdown in the standby, the shared layout table, standby parts
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CircleLayout = require(src('web/shared/circle-layout'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle, saveCircle } = require(src('lib/circles'));
const { createPin } = require(src('lib/pins'));
const { sendToken } = require(src('lib/rules'));
const handlers = loadFunctions('functions/claim.js', 'functions/send.js', 'functions/manage.js');

const NOW = Date.parse('2026-12-06T12:00:00Z');
let env;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', appsAllowed: true });
  env.addCircle('c-two', { name: 'Zwei' });
  env.addDevice('pager-o1', { circleId: 'c-ooc' });
  env.addDevice('pager-o2', { circleId: 'c-ooc' });
  env.addDevice('app-o3abcd', { circleId: 'c-ooc', type: 'app' });
  env.addDevice('pager-t1', { circleId: 'c-two' });
});

async function act(name, { circleId = 'c-ooc', role = 'moderator', body = {} } = {}) {
  const c = { circle: await getCircle(circleId, { fresh: true }), body, query: new URLSearchParams(), context: context(), role };
  return ACTIONS[name](c);
}
const countdownWrites = (id) => env.iot.twinUpdates.filter((u) => u.deviceId === id && u.patch.properties.desired.countdown).length;

// ---------- Moderator ----------

test('countdown: the circle\'s pagers get it in the twin, other circles and apps not', async () => {
  const res = await act('countdown', { body: { label: 'Silvester', date: '2026-12-31' } });
  assert.deepEqual(res.jsonBody.countdown, { label: 'Silvester', date: '2026-12-31', running: true });
  assert.deepEqual(env.iot.desired('pager-o1').countdown, { label: 'Silvester', date: '2026-12-31' });
  assert.deepEqual(env.iot.desired('pager-o2').countdown, { label: 'Silvester', date: '2026-12-31' });
  assert.equal(env.iot.desired('pager-t1').countdown, undefined);
  assert.equal(countdownWrites('app-o3abcd'), 0);
});

test('countdown: saving the same again writes no twin, removing sends empty strings', async () => {
  await act('countdown', { body: { label: 'Silvester', date: '2026-12-31' } });
  await act('countdown', { body: { label: 'Silvester', date: '2026-12-31' } });
  assert.equal(countdownWrites('pager-o1'), 1, 'only on change');
  const res = await act('countdown', { body: { label: '', date: '' } });
  assert.equal(res.jsonBody.countdown, null);
  assert.deepEqual(env.iot.desired('pager-o1').countdown, { label: '', date: '' });
  assert.equal((await getCircle('c-ooc', { fresh: true })).countdownDate, '');
});

test('countdown: label and date are checked', async () => {
  const err = async (label, date) => (await act('countdown', { body: { label, date } })).jsonBody.error;
  assert.match(await err('Silvester', ''), /Bezeichnung und ein Datum/);
  assert.match(await err('Ein sehr langer Name', '2026-12-31'), /höchstens 12 Zeichen/);
  assert.match(await err('Party 🎉', '2026-12-31'), /keine Emojis/);
  assert.match(await err('Gestern', '2026-12-05'), /Vergangenheit/);
  assert.match(await err('Kaputt', '2026-02-30'), /Ungültiges Datum/);
  assert.match(await err('Weit weg', '2029-12-31'), /999 Tage/);
  assert.equal((await act('countdown', { body: { label: 'Heute', date: '2026-12-06' } })).jsonBody.ok, true, 'today is fine');
  assert.equal(countdownWrites('pager-o1'), 1, 'only the valid one went out');
});

test('countdown: the moderator only sets the own circle (circle from the link)', async () => {
  await act('countdown', { circleId: 'c-two', body: { label: 'Urlaub', date: '2027-07-01', circleId: 'c-ooc' } });
  assert.equal((await getCircle('c-two', { fresh: true })).countdownLabel, 'Urlaub');
  assert.equal((await getCircle('c-ooc', { fresh: true })).countdownLabel, '');
  assert.equal(env.iot.desired('pager-o1').countdown, undefined);
});

test('overview: countdown as saved, running until its date has passed', async (t) => {
  await act('countdown', { body: { label: 'Silvester', date: '2026-12-31' } });
  assert.deepEqual((await act('overview')).jsonBody.countdown, { label: 'Silvester', date: '2026-12-31', running: true });
  t.mock.timers.setTime(Date.parse('2027-01-01T12:00:00Z'));
  assert.equal((await act('overview')).jsonBody.countdown.running, false);
});

// ---------- Pairing, moving, send page ----------

test('a new pager gets the circle\'s countdown at pairing', async () => {
  await saveCircle('c-ooc', { countdownLabel: 'Silvester', countdownDate: '2026-12-31' });
  const { pin, deviceId } = await createPin('c-ooc');
  await handlers.get('claim')(request({ body: { pin, type: 'pager' }, headers: { 'x-forwarded-for': '1.2.3.4' } }), context());
  assert.deepEqual(env.iot.desired(deviceId).countdown, { label: 'Silvester', date: '2026-12-31' });
});

test('a moved pager gets the new circle\'s countdown, empty if it has none', async () => {
  await saveCircle('c-ooc', { countdownLabel: 'Silvester', countdownDate: '2026-12-31' });
  const move = (deviceId, circleId) => handlers.get('manage-device-update')(request({ body: { deviceId, circleId } }), context());
  await move('pager-t1', 'c-ooc');
  assert.deepEqual(env.iot.desired('pager-t1').countdown, { label: 'Silvester', date: '2026-12-31' });
  await move('pager-t1', 'c-two');
  assert.deepEqual(env.iot.desired('pager-t1').countdown, { label: '', date: '' });
});

test('send page: status carries the running countdown, the standby takes "countdown"', async () => {
  await saveCircle('c-ooc', { countdownLabel: 'Silvester', countdownDate: '2026-12-31' });
  const token = sendToken(env.iot.devices.get('pager-o1').authentication.symmetricKey.primaryKey);
  const status = await handlers.get('status')(request({ body: { device: 'pager-o1', token, details: true } }), context());
  assert.deepEqual(status.jsonBody.countdown, { label: 'Silvester', date: '2026-12-31', days: 25 });
  assert.equal(status.jsonBody.device.circle, 'Only One Coffee', 'Geräteinfo shows the circle (Patch 83)');
  const standby = await handlers.get('standby')(request({ body: { device: 'pager-o1', token, parts: ['countdown', 'logo'], clock: '24h', date: 'short', brightness: 20 } }), context());
  assert.deepEqual(standby.jsonBody.standby.parts, ['logo', 'countdown']);
  assert.deepEqual(env.iot.desired('pager-o1').standby.parts, ['logo', 'countdown']);
});

// ---------- Shared layout (circle-layout.js, firmware) ----------

test('countdown days and value line in Europe/Berlin', () => {
  assert.equal(CircleLayout.daysUntil('2026-12-31', new Date('2026-12-06T22:59:00Z')), 25, '23:59 in Berlin');
  assert.equal(CircleLayout.daysUntil('2026-12-31', new Date('2026-12-06T23:00:00Z')), 24, 'midnight in Berlin');
  assert.equal(CircleLayout.daysUntil('2026-03-30', new Date('2026-03-29T12:00:00Z')), 1, 'across the clock change');
  assert.equal(CircleLayout.daysUntil('31.12.2026'), null);
  assert.equal(CircleLayout.countdownText(0), 'heute');
  assert.equal(CircleLayout.countdownText(1), 'noch 1 Tag');
  assert.equal(CircleLayout.countdownText(25), 'noch 25 Tage');
  assert.equal(CircleLayout.countdownText(-1), null);
});

// Text boxes of one row: width as the widest text it can hold, height of the font
const FONT_H = { 48: 50, 32: 34, 20: 27, 14: 20 };
function boxes(row) {
  const out = [];
  if (row.clock) out.push({ name: 'clock', y: row.clock, w: 156, h: FONT_H[row.clockFont] });   // MAX_W_BOTH in standby.cpp
  if (row.date) out.push({ name: 'date', y: row.date, w: 12 * 12, h: FONT_H[20] });              // "Do, 24. Dez."
  if (row.value) out.push({ name: 'value', y: row.value, w: 13 * 12, h: FONT_H[20] });           // "noch 999 Tage"
  if (row.label) out.push({ name: 'label', y: row.label, w: CircleLayout.COUNTDOWN_LABEL_MAX * 8, h: FONT_H[14] });
  return out;
}

test('standby layout: all 15 combinations fit inside the logo ring, in order, without overlap', () => {
  const texts = ['clock', 'date', 'countdown'];
  let combos = 0;
  for (let bits = 0; bits < 16; bits++) {
    const parts = ['logo', ...texts].filter((_, i) => bits & (1 << i));
    if (!parts.length) continue;
    combos++;
    const row = CircleLayout.standbyLayout(parts);
    if (!parts.some((p) => texts.includes(p))) { assert.equal(row, null, 'logo alone: nothing in the middle'); continue; }
    const list = boxes(row);
    assert.deepEqual(list.map((b) => b.name).filter((n) => n !== 'label'), texts.filter((p) => parts.includes(p)).map((p) => (p === 'countdown' ? 'value' : p)));
    for (const b of list) {
      for (const y of [b.y - b.h / 2, b.y + b.h / 2]) {
        assert.ok(Math.hypot(b.w / 2, y - 120) <= 92, `${parts.join('+')}: ${b.name} inside the ring (radius 92)`);
      }
    }
    for (let i = 1; i < list.length; i++) {
      assert.ok(list[i - 1].y + list[i - 1].h / 2 <= list[i].y - list[i].h / 2 + 1, `${parts.join('+')}: ${list[i - 1].name} above ${list[i].name}`);
    }
  }
  assert.equal(combos, 15);
});

test('firmware layout header is generated from the same table', () => {
  const header = fs.readFileSync(path.join(__dirname, '..', '..', 'firmware', 'lib', 'standby_logic', 'standby_layout_data.h'), 'utf8');
  const rows = [...header.matchAll(/\{(-?\d+), (-?\d+), (-?\d+), (-?\d+), (\d+)\},\s+\/\/ (\d)/g)];
  assert.equal(rows.length, 8);
  for (const m of rows) {
    const row = CircleLayout.STANDBY_LAYOUT[m[6]] || {};
    const want = ['clock', 'date', 'value', 'label'].map((k) => row[k] ?? -1);
    assert.deepEqual(m.slice(1, 5).map(Number), want, `row ${m[6]}: run firmware/tools/standby_layout.py`);
    assert.equal(Number(m[5]), row.clockFont ?? 0);
  }
});

// Patch 79: the feed symbol of channel messages is the same on the pages and the pager
test('feed symbol: circle-layout.js FEED_ICON matches firmware/lib/display_logic/feed_icon.h', () => {
  const header = fs.readFileSync(path.join(__dirname, '..', '..', 'firmware', 'lib', 'display_logic', 'feed_icon.h'), 'utf8');
  const num = (name) => Number(new RegExp(`\\b${name}\\s*=\\s*([\\d.]+)f?\\b`).exec(header)?.[1]);
  const icon = CircleLayout.FEED_ICON;
  assert.equal(num('SIZE'), icon.size);
  assert.equal(num('GAP'), icon.gap);
  assert.deepEqual([num('DOT_X'), num('DOT_Y'), num('DOT_R')], [icon.dot.x, icon.dot.y, icon.dot.r]);
  assert.deepEqual([[num('ARC1_IN'), num('ARC1_OUT')], [num('ARC2_IN'), num('ARC2_OUT')]], icon.arcs);
});
