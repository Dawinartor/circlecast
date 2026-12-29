// Patch 134: the vault on app and send page (web/shared/vault-view.js) and what it shares with others
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const V = require(src('web/shared/vault-view'));
const Layout = require(src('web/shared/circle-layout'));
const SendChoice = require(src('web/shared/send-choice'));
const Composer = require(src('web/shared/composer'));
const Orbits = require(src('web/shared/orbits'));
const Tips = require(src('web/shared/tips'));
const vault = require(src('lib/vault'));

const row = (over = {}) => ({
  partitionKey: 'c', rowKey: '1799139600000-abcdef', sender: 'pager-1', text: 'Käse zum Fest!', state: 'open', theme: 'math', until: '2027-01-06T09:00:00Z',
  players: JSON.stringify([1, 2, 3, 4].map((i) => ({ id: 'pager-' + i, at: i * 3 - 3, color: vault.COLORS[i - 1] }))),
  order: '[3,1,4,2]', riddles: JSON.stringify([1, 2, 3, 4].map((n) => ({ q: 'Zähle ' + n, a: String(n) }))), tries: '[]', ...over,
});
const item = (over, id = 'pager-1') => vault.itemFor(row(over), id);

test('letters: the cable that is in colours its letters, the backend\'s noise stays grey', () => {
  const it = item({ tries: '[{"seat":1,"socket":1}]' });
  const l = V.letters(it).filter((x) => x.ch !== ' ');
  assert.deepEqual([l[1], l[5]], [{ ch: 'ä', color: '#00B6E7' }, { ch: 'u', color: '#00B6E7' }]);
  assert.equal(l[0].color, '#8f8c82');
  assert.notEqual(l[0].ch + l[2].ch + l[3].ch, 'Kse');
  assert.ok(V.letters(item({ state: 'lost', tries: '[{"seat":1,"socket":1}]' })).every((x) => !x.color || x.color === '#8f8c82'));
});

test('sockets left: free ones on the side the hints say', () => {
  assert.deepEqual(V.openSockets(item()), [1, 2, 3, 4]);
  assert.deepEqual(V.openSockets(item({ tries: '[{"seat":0,"socket":1}]' })), [2, 3, 4], 'further right');
  assert.deepEqual(V.openSockets(item({ tries: '[{"seat":0,"socket":1},{"seat":2,"socket":4}]' })), [2, 3], 'one is taken');
  assert.deepEqual(V.openSockets(item({}, 'pager-9')), [1, 2, 3, 4]);
});

test('what the list says', () => {
  const say = (over, id) => V.statusOf(item(over, id)).text;
  assert.equal(say(), 'Dein Kabel fehlt');
  assert.equal(say({ tries: '[{"seat":0,"socket":3}]' }), 'Dein Kabel steckt');
  assert.equal(say({ tries: '[{"seat":0,"socket":1},{"seat":0,"socket":2}]' }), 'Durchgebrannt');
  assert.equal(say({}, 'pager-9'), 'Vor deiner Zeit');
  for (const [why, short, long] of [['reads', 'Du liest nur mit', /auch schreiben darf/], ['operator', 'Du liest nur mit', /selbst eine geheime Nachricht sendest/], ['late', 'Vor deiner Zeit', /noch nicht schreiben/]]) {
    const it = vault.itemFor(row({}), 'pager-9', why);
    assert.equal(V.statusOf(it).text, short);
    assert.match(V.hintFor(it).text, long);
  }
  assert.equal(say({ state: 'cracked' }), 'Geknackt');
  assert.equal(say({ state: 'lost' }), 'Kurzschluss');
  const now = Date.parse('2027-01-05T09:00:00Z');
  assert.deepEqual(['2027-01-06T09:00:00Z', '2027-01-05T11:59:00Z', '2027-01-05T09:20:00Z', '2027-01-05T08:00:00Z'].map((u) => V.leftText(u, now)), ['noch 24 Std.', 'noch 2 Std.', 'noch 20 Min.', 'noch 0 Min.']);
  assert.match(V.hintFor(item({ tries: '[{"seat":0,"socket":1}]' })).text, /Buchse 1 war falsch.*rechts/);
});

test('the display reads the cables of the backend', () => {
  const view = vault.vaultView(row({ tries: '[{"seat":0,"socket":3}]' }));
  assert.deepEqual(Layout.vaultSeats(view)[0], { at: 0, color: '#EF9F27', plug: 1 });
  assert.equal(Layout.vaultSeats(view).length, 4);
  assert.deepEqual(Layout.vaultSeats({ seats: 'x<svg>' }), []);
});

test('every cable has a line on the edge: full once it is in, else only its start', () => {
  const cables = Layout.vaultSeats({ seats: '4:EF9F27:1,0:00B6E7:0,8:FF699C:2' });
  assert.deepEqual(Layout.vaultArcs(cables), [
    { from: 395, to: 505, color: '#EF9F27' }, { from: 275, to: 285, color: '#00B6E7' }, { from: 515, to: 525, color: '#5c5a52' },
  ]);
  assert.ok(Layout.vaultArcs(cables, { lost: true }).every((a) => a.to - a.from === 10 && a.color === '#5c5a52'), 'lost: all of them short and grey');
  for (let n = 2; n <= vault.MAX_PLAYERS; n++) {
    const all = Layout.vaultArcs(Array.from({ length: n }, (_, at) => ({ at, color: '#EF9F27', plug: 1 })));
    assert.ok(all.every((a, i) => Math.abs((all[i + 1] ? all[i + 1].from : all[0].from + 360) - a.to - 10) < 1e-6), n + ' cables');
  }
  assert.deepEqual(Layout.vaultArcs([]), []);
});

test('composer, limits, orbit and tips', () => {
  assert.equal(Composer.noteFor({ n: 5, max: 75, left: 'x', secret: 'Verschlossen' }).text, 'Verschlossen');
  assert.equal(Composer.noteFor({ n: 80, max: 75, left: 'x', secret: 'Verschlossen' }).tone, 'bad', 'too long still says so');
  const t = [{ id: 'a', name: 'A', sentToday: 2, maxPerDay: 2, waiting: 0, maxWaiting: 1 }];
  assert.ok(SendChoice.blocked(['a'], t));
  assert.equal(SendChoice.blocked(['a'], t, { secret: true }), null, 'its own limit');
  assert.ok(SendChoice.blocked(['a'], [{ ...t[0], waiting: 1 }], { secret: true }));
  const list = Orbits.items({ rules: {}, remainingToday: 1, waitingList: [{ id: '1', position: 1, text: 'Geheime Nachricht', vault: true }] });
  assert.equal(list[0].mine[0].text, 'Geheime Nachricht');
  assert.deepEqual(Tips.usable(['vault', 'vaultRing'], { vault: true, secret: false }).map((x) => x.id), ['vaultRing']);
});

test('app and send page load it and have its three parts', () => {
  for (const f of ['web/app/start.html', 'functions/page.js']) {
    const page = fs.readFileSync(src(f), 'utf8');
    for (const part of ['vault', 'vault-play', 'vault-setup']) assert.ok(page.includes(`data-part="${part}"`), f + ' ' + part);
    assert.ok(page.indexOf('/vault-view.js?') > page.indexOf('/circle-layout.js?'));
  }
  assert.ok(fs.readFileSync(src('web/app/sw.js'), 'utf8').includes('/api/assets/vault-view.js?v=3'));
});

test('the pager draws it like the preview (firmware/lib/display_logic/vault_marks.h, Patch 140)', () => {
  const h = fs.readFileSync(src('../../firmware/lib/display_logic/vault_marks.h'), 'utf8');
  const js = fs.readFileSync(src('web/shared/circle-layout.js'), 'utf8');
  const [, noise, ash, r, width, gap, stub] = js.match(/VAULT = \{ noise: '#(\w{6})', ash: '#(\w{6})', r: (\d+), width: (\d+), gap: (\d+), stub: (\d+)/);
  for (const [name, value] of Object.entries({ LINE_R: r, LINE_WIDTH: width, GAP: gap, STUB: stub })) assert.match(h, new RegExp(`${name} = ${value};`));
  assert.match(h, new RegExp(`NOISE = 0x${noise.toUpperCase()};`));
  assert.match(h, new RegExp(`ASH = 0x${ash.toUpperCase()};`));
  assert.match(h, new RegExp(`MAX_CABLES = ${vault.MAX_PLAYERS};`));
});
