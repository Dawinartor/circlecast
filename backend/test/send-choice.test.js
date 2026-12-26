// Patch 89: the "@" choice of an operator pager's send page (web/shared/send-choice.js)
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const C = require(src('web/shared/send-choice'));

const T = [
  { id: 'c-tic', name: 'The Inner Circle', tag: 'TIC', home: true, waiting: 0, sentToday: 0, maxPerDay: 3, maxWaiting: 1, maxLength: 50 },
  { id: 'c-ooc', name: 'Only One Coffee', tag: 'OOC', home: false, waiting: 0, sentToday: 3, maxPerDay: 3, maxWaiting: 1, maxLength: 60 },
  { id: 'c-uni', name: 'Uni', tag: '', home: false, waiting: 1, sentToday: 0, maxPerDay: 5, maxWaiting: 1, maxLength: 40 },
];

test('"@" opens the list only as the very first character, and goes away', () => {
  assert.equal(C.opensList('@'), true);
  assert.equal(C.opensList('@Hallo'), true);
  assert.equal(C.opensList('Hallo @ihr'), false);
  assert.equal(C.opensList(' @'), false);
  assert.equal(C.withoutAt('@Hallo'), 'Hallo');
  assert.equal(C.withoutAt('Hallo @ihr'), 'Hallo @ihr');
});

test('choose: single circles toggle, "Alle anderen" without home, "Alle" with home', () => {
  assert.deepEqual(C.choose([], 'c-ooc', T), ['c-ooc'], 'one other circle, home not added');
  assert.deepEqual(C.choose(['c-ooc'], 'c-tic', T), ['c-tic', 'c-ooc'], 'in the order of the targets');
  assert.deepEqual(C.choose(['c-tic', 'c-ooc'], 'c-tic', T), ['c-ooc'], 'chip removed');
  assert.deepEqual(C.choose([], 'others', T), ['c-ooc', 'c-uni']);
  assert.deepEqual(C.choose(['c-ooc'], 'all', T), ['c-tic', 'c-ooc', 'c-uni']);
  assert.equal(C.shortcut(['c-ooc', 'c-uni'], T), 'others');
  assert.equal(C.shortcut(['c-tic', 'c-ooc', 'c-uni'], T), 'all');
  assert.equal(C.shortcut(['c-ooc'], T), null);
});

test('button text, tightest length, first blocked circle', () => {
  assert.equal(C.buttonText([], T), 'Senden');
  assert.equal(C.buttonText(['c-ooc'], T), 'An OOC senden');
  assert.equal(C.buttonText(['c-uni'], T), 'An Uni senden', 'name when there is no tag');
  assert.equal(C.buttonText(['c-tic', 'c-ooc'], T), 'An 2 Circles senden');
  assert.equal(C.maxLength(['c-tic', 'c-uni'], T), 40);
  assert.equal(C.blocked(['c-tic'], T), null);
  assert.equal(C.blocked(['c-tic', 'c-ooc'], T), 'In OOC hast du heute schon 3 von 3.');
  assert.equal(C.blocked(['c-uni'], T), 'In Uni wartet deine letzte Nachricht noch.');
});

test('status line and groups of the waiting copies', () => {
  const copies = [
    { id: '1-a', circleId: 'c-tic', tag: 'TIC', name: 'x', text: 'Hi', sendId: 's1', position: 2 },
    { id: '1-b', circleId: 'c-ooc', tag: 'OOC', name: 'y', text: 'Hi', sendId: 's1', position: null },
    { id: '2-a', circleId: 'c-tic', tag: 'TIC', name: 'x', text: 'Zwei', sendId: 's2', position: 3 },
  ];
  assert.equal(C.statusLine(copies, 's1'), 'TIC: Platz 2 · OOC: wartet');
  assert.deepEqual(C.groups(copies).map((g) => [g.sendId, g.copies.length]), [['s1', 2], ['s2', 1]]);
});

test('the send page loads it; a normal pager sees nothing of it without targets', () => {
  const page = fs.readFileSync(src('functions/page.js'), 'utf8');
  assert.match(page, /\/api\/assets\/send-choice\.js/);
  assert.match(page, /if \(targets\(\) && SendChoice\.opensList/);
});

test('new look: the home circle is a choice like the others (Patch 104)', () => {
  assert.deepEqual(C.chooseHome([], 'c-ooc', T), ['c-tic', 'c-ooc'], 'home stays when another one comes');
  assert.deepEqual(C.chooseHome(['c-tic', 'c-ooc'], 'c-tic', T), ['c-ooc'], 'home can go');
  assert.deepEqual(C.chooseHome(['c-tic', 'c-ooc'], 'c-ooc', T), [], 'only home again: the empty choice');
  assert.deepEqual(C.chooseHome([], 'c-tic', T), [], 'the last one stays');
  assert.deepEqual(C.chooseHome(['c-ooc'], 'c-ooc', T), ['c-ooc'], 'the last one stays');
  assert.deepEqual(C.chooseHome([], 'all', T), ['c-tic', 'c-ooc', 'c-uni']);
});
