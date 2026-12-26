// Patch 98: the preview of the quiet hours on the round display of app and send page
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Just enough of a browser for pager-display.js
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 50 }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
const canvas = { width: 480, getContext: () => ctx, addEventListener: () => {} };
const page = require(src('web/shared/pager-display'));   // its "root": the page's globals
page.CircleLayout = { ...require(src('web/shared/circle-layout')), render: () => {} };
const { PagerDisplay } = page;

const DAY = { quietFrom: 22, quietUntil: 6 };
const input = (extra = {}) => ({ latest: { message: { text: 'Hallo' }, ...extra }, settings: DAY, standby: {} });

test('15 seconds of standby during the day, then the message again', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-26T11:00:00Z') });
  let draws = 0;
  let ended = 0;
  const display = PagerDisplay.create(canvas, { authHeader: () => '', onChange: () => { draws++; } });
  assert.equal(display.draw(input()), '');
  display.preview(15, () => { ended++; });
  assert.equal(display.draw(input()), 'Vorschau der Nachtruhe, noch 15 s');
  t.mock.timers.tick(5000);
  assert.equal(display.draw(input()), 'Vorschau der Nachtruhe, noch 10 s');
  assert.equal(draws, 6, 'drawn at once and every second');
  const announce = { text: 'Achtung', until: '2026-12-26T12:00:00Z' };
  assert.equal(display.draw(input({ announce })), '', 'an announcement goes first');
  t.mock.timers.tick(10_000);
  assert.equal(ended, 1);
  assert.equal(display.draw(input()), '');
  t.mock.timers.tick(60_000);
  assert.equal(ended, 1, 'only once');
});
