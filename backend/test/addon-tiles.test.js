// Patch 102: the add-ons as tiles on the operator page (web/shared/addon-tiles.js)
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { ADDONS, ART, where } = require(src('web/shared/addon-tiles'));
const backend = require(src('lib/addons'));

test('every add-on of the backend has a tile with icon, picture and texts', () => {
  assert.deepEqual(ADDONS.map((a) => a.key).sort(), [...backend.ADDONS].sort());
  for (const a of ADDONS) {
    assert.ok(ART[a.key], a.key + ': picture');
    for (const f of ['name', 'icon', 'picture', 'text', 'hint', 'off', 'confirm']) assert.ok(a[f], a.key + ': ' + f);
    assert.equal(a.field, a.key + 'Allowed');
    assert.equal(a.granted, a.key + 'Granted');
  }
});

test('the tile names the circles: off, none, some, more than fit, all', () => {
  const a = ADDONS.find((x) => x.key === 'images');
  const circles = (on) => ['A', 'B', 'C', 'D', 'E'].map((name) => ({ id: name, name, imagesGranted: on.includes(name) }));
  const line = (on, list, max = 3) => { const w = where(a, on, circles(list), max); return [w.shown.map((c) => c.name).join(','), w.rest]; };
  assert.deepEqual(line(false, 'AB'), ['', 'Aus']);
  assert.deepEqual(line(true, ''), ['', 'Noch kein Circle']);
  assert.deepEqual(line(true, 'ABC'), ['A,B,C', '']);
  assert.deepEqual(line(true, 'ABC', 2), ['A,B', '+1']);
  assert.deepEqual(line(true, 'ABCDE'), ['', 'Alle 5 Circles']);
  assert.deepEqual(where(a, true, circles('A').slice(0, 1), 3).shown.length, 1, 'the only circle by its name');
  assert.deepEqual(where(a, true, [], 3).rest, 'Noch kein Circle', 'no circle at all');
});

test('facts at a circle: pagers without the update stand out', () => {
  const images = ADDONS.find((x) => x.key === 'images');
  assert.deepEqual(images.fact({}, {}, () => 0), { text: 'alle Pager bereit' });
  assert.deepEqual(images.fact({}, {}, () => 2), { text: '2 Pager brauchen Update', warn: true });
});

test('the operator page loads the tiles', () => {
  const page = fs.readFileSync(src('web/operator.html'), 'utf8');
  assert.match(page, /addon-tiles\.js\?v=1/);
  assert.match(page, /id="addonList"/);
});
