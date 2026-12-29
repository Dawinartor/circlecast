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

test('the tile names the circles: off, none, some, all (Patch 106)', () => {
  const a = ADDONS.find((x) => x.key === 'images');
  const circles = (on) => ['A', 'B', 'C', 'D', 'E'].map((name) => ({ id: name, name, imagesGranted: on.includes(name) }));
  const line = (on, list) => { const w = where(a, on, circles(list)); return [w.shown.map((c) => c.name).join(','), w.rest]; };
  assert.deepEqual(line(false, 'AB'), ['', 'Aus']);
  assert.deepEqual(line(true, ''), ['', 'Noch kein Circle']);
  assert.deepEqual(line(true, 'ABC'), ['A,B,C', '']);
  assert.deepEqual(line(true, 'ABCDE'), ['A,B,C,D,E', '']);
  assert.deepEqual(where(a, true, []).rest, 'Noch kein Circle', 'no circle at all');
});

test('facts at a circle: pagers without the update stand out', () => {
  const images = ADDONS.find((x) => x.key === 'images');
  assert.deepEqual(images.fact({}, {}, () => 0), { text: 'alle Pager bereit' });
  assert.deepEqual(images.fact({}, {}, () => 2), { text: '2 Pager brauchen Update', warn: true });
});

test('the limit of the vault says what it means for the circle (Patch 141)', () => {
  const { explain } = ADDONS.find((x) => x.key === 'vault').steps;
  assert.deepEqual(explain({ players: 3, vaultPerDay: 1 }), { text: 'Jedes der 3 Geräte darf am Tag 1 geheime Nachricht senden, zusammen höchstens 3.' });
  assert.deepEqual(explain({ players: 6, vaultPerDay: 2 }), { text: 'Jedes der 6 Geräte darf am Tag 2 geheime Nachrichten senden, zusammen höchstens 12.' });
  for (const [players, says] of [[0, /noch kein Gerät/], [1, /nur 1 Gerät/], [9, /9 Geräte.*nur bis 8/]]) {
    assert.match(explain({ players, vaultPerDay: 2 }).text, says);
    assert.equal(explain({ players, vaultPerDay: 2 }).warn, true);
  }
});

test('the operator page loads the tiles', () => {
  const page = fs.readFileSync(src('web/operator.html'), 'utf8');
  assert.match(page, /addon-tiles\.js\?v=12/);
  assert.match(page, /id="addonList"/);
});

test('the tips are released in the window of "Tutorial", no longer under "System" (Patch 107)', () => {
  const page = fs.readFileSync(src('web/operator.html'), 'utf8');
  assert.doesNotMatch(page, /tipList|Tipps für Nutzer/);
  assert.ok(page.indexOf('/tips.js?') < page.indexOf('/addon-tiles.js?'), 'the tiles need the tips');
  const tiles = fs.readFileSync(src('web/shared/addon-tiles.js'), 'utf8');
  assert.match(tiles, /'tip-release'/);
});

test('released tips are behind one line, a row names only the tip (Patch 108)', () => {
  const tiles = fs.readFileSync(src('web/shared/addon-tiles.js'), 'utf8');
  assert.match(tiles, /shown \? 'Ausblenden' : 'Anzeigen'/);
  assert.match(tiles, /'Vorschau: ' \+ tip\.title/);
  assert.doesNotMatch(tiles, /tip\.patch|tip\.for/);
});

test('the operator page shows a circle as a tag with its colour everywhere (Patch 109)', () => {
  const page = fs.readFileSync(src('web/operator.html'), 'utf8');
  assert.ok(page.indexOf('/circle-tag.js?') > 0 && page.indexOf('/circle-tag.js?') < page.indexOf('/addon-tiles.js?'), 'the tiles need the tag');
  assert.doesNotMatch(page, /swatch/);
  for (const f of ['addon-tiles', 'help-desk']) assert.match(fs.readFileSync(src('web/shared/' + f + '.js'), 'utf8'), /CircleTag\.create/);
});

test('tips in two lists, for senders and for moderators (Patch 113)', () => {
  const { TIPS, GROUPS, groupOf } = require(src('web/shared/tips'));
  assert.deepEqual(GROUPS.map((g) => g.name), ['Sender-Tipps', 'Moderator-Tipps']);
  for (const t of TIPS) {
    assert.equal(groupOf(t).key, t.for.includes('mod') ? 'mod' : 'send', t.id);
    assert.ok(!t.for.includes('mod') || t.for.length === 1, t.id + ': belongs to one list only');
  }
});
