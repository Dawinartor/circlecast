// Patch 104: the one line under the display of the new "Senden" (web/shared/composer.js)
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { noteFor } = require(src('web/shared/composer'));

const v = (x) => noteFor({ image: false, busy: false, error: '', n: 0, max: 75, unfit: '', block: '', left: 'Heute noch 2 Nachrichten', ...x });

test('text: the limit while empty, the characters while writing', () => {
  assert.deepEqual(v({}), { text: 'Heute noch 2 Nachrichten', tone: '' });
  assert.deepEqual(v({ n: 15 }), { text: '15 von 75 Zeichen', tone: '' });
  assert.equal(v({ n: 70 }).tone, 'warn');
  assert.equal(v({ n: 80 }).tone, 'bad');
});
test('what stops the message wins over the count', () => {
  assert.deepEqual(v({ n: 15, block: 'Für heute hast du alles gesendet' }), { text: 'Für heute hast du alles gesendet', tone: 'warn' });
  assert.equal(v({ n: 15, unfit: 'Passt so nicht' }).text, 'Passt so nicht');
});
test('photo: how to move it, errors first, the text does not matter', () => {
  assert.equal(v({ image: true, n: 99, unfit: 'x' }).text, 'Ziehen zum Verschieben');
  assert.equal(v({ image: true, busy: true }).text, 'Wird zugeschnitten …');
  assert.equal(v({ error: 'Dieses Foto kann der Browser nicht öffnen.' }).tone, 'bad');
});
