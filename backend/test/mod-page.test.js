// Patch 110: the moderator page in the look of the app (web/circle.html, web/shared/mod-view.js)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const View = require(src('web/shared/mod-view'));
const { hashToken } = require(src('lib/auth'));
const handlers = loadFunctions('functions/mod.js', 'functions/assets.js');

const PAGE = fs.readFileSync(src('web/circle.html'), 'utf8');
const SECRET = 'M'.repeat(43);
let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', maxPerDay: 3, modTokenHash: hashToken(SECRET) });
  env.addDevice('pager-aaa111', { circleId: 'c-ooc', connected: true, nickname: 'Lena' });
  env.addDevice('pager-bbb222', { circleId: 'c-ooc', connected: false });
});
async function overview() {
  const req = request({ body: {}, headers: { 'x-circle-token': 'c-ooc.' + SECRET } });
  req.params = { action: 'overview' };
  const res = await handlers.get('mod')(req, context());
  return JSON.parse(JSON.stringify(res.jsonBody));
}

test('the page: valid script, every element it asks for, every file it loads', () => {
  const [, js] = PAGE.match(/<script>([\s\S]*?)<\/script>/);
  assert.doesNotThrow(() => new Function(js));
  const ids = new Set([...PAGE.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
  for (const [, id] of js.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(id), '#' + id);
  for (const [, file] of PAGE.matchAll(/<script src="\/api\/assets\/([\w.-]+)\?v=\d+">/g)) assert.ok(fs.existsSync(src('web/shared/' + file)), file);
  assert.doesNotMatch(js, /\b(?:alert|confirm)\(/, 'questions come in our own window');
});

test('the same file versions as the app', () => {
  const sw = fs.readFileSync(src('web/app/sw.js'), 'utf8');
  const page = fs.readFileSync(src('functions/page.js'), 'utf8');
  for (const [, f] of PAGE.matchAll(/src="\/api\/assets\/((?:circle-layout|pager-display|orbits|shell|tips|tip-sheet)\.js\?v=\d+)"/g)) {
    assert.ok(sw.includes(f) && page.includes(f), f);
  }
});

test('nicknames in queue and history, the ID without one', async () => {
  env.addMessage({ from: 'pager-aaa111', circleId: 'c-ooc', text: 'Eins' });
  const data = await overview();
  assert.equal(View.nameOf(data, data.queue[0].from), 'Lena');
  assert.equal(View.nameOf(data, 'pager-bbb222'), 'pager-bbb222');
  assert.equal(View.nameOf(data, 'pager-gone'), 'pager-gone', 'a removed device keeps its ID');
});

test('the queue: a place and a time each; by chance only the earliest time', async () => {
  env.addMessage({ rowKey: '1000000000001-a', from: 'pager-aaa111', circleId: 'c-ooc', text: 'Eins' });
  env.addMessage({ rowKey: '1000000000002-b', from: 'pager-bbb222', circleId: 'c-ooc', text: 'Zwei' });
  const data = { ...(await overview()), quietNow: false };
  assert.deepEqual(View.dots(data).map((d) => [d.place, d.hollow]), [[1, false], [2, true]]);
  assert.equal(View.line(data), '2 Nachrichten warten');
  assert.match(View.timeOf(data, 1), /\d\d:\d\d$/);
  data.queueSettings.mode = 'random';
  assert.deepEqual(View.dots(data).map((d) => d.place), [null, null]);
  assert.equal(View.line(data), '2 Nachrichten warten, ausgelost');
  assert.match(View.timeOf(data, 0), /^nächste frühestens /);
  assert.equal(View.timeOf(data, 1), '');
  assert.equal(View.line({ ...data, quietNow: true }), 'Nachtruhe bis 7 Uhr · 2 Nachrichten warten, ausgelost');
  assert.equal(View.dots({ ...data, queue: Array(50).fill(data.queue[0]) }).length, 12);
});

test('the display: announcement for 3 minutes, quiet hours, newest message, logo', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const at = (min) => new Date(now - min * 60_000).toISOString();
  const base = { quietNow: false, history: [] };
  assert.equal(View.onDisplay(base, now).kind, 'logo');
  const text = { text: 'Hallo', sentAt: at(10) };
  const channel = { text: 'Feed', sentAt: at(5), channel: { name: 'News' } };
  const call = (min) => ({ text: 'Essen!', sentAt: at(min), instant: true });
  assert.equal(View.onDisplay({ ...base, history: [call(4), channel, text] }, now).message, text, 'over, and channels are not for everyone');
  assert.equal(View.onDisplay({ quietNow: true, history: [text] }, now).kind, 'standby');
  assert.equal(View.onDisplay({ quietNow: true, history: [call(1), text] }, now).kind, 'announce', 'also in the quiet hours');
});

test('what needs the moderator, and how many devices got a message', async () => {
  for (let i = 0; i < 3; i++) env.addMessage({ from: 'pager-aaa111', circleId: 'c-ooc', status: 'sent', sentAt: new Date().toISOString(), day: require(src('lib/rules')).berlinParts().day });
  const data = await overview();
  assert.deepEqual(View.attention({ ...data, health: { status: 'ok' } }), [{ text: 'Lena hat das Tageslimit erreicht', deviceId: 'pager-aaa111' }]);
  assert.match(View.attention({ ...data, devices: [], health: { status: 'fail' } })[0].text, /gestört/);
  assert.deepEqual(View.delivery({ delivered: 2, recipients: 3 }), { text: 'an 2 von 3 Geräten', warn: true });
  const until = '2026-12-27T12:05:00Z';
  assert.deepEqual(View.delivery({ delivered: 3, recipients: 5, held: 2, heldUntil: until }, Date.parse(until) - 1), { text: 'an 3 von 5 Geräten (2 warten wegen einer Durchsage bis 13:05)', warn: false });
  assert.equal(View.delivery({ delivered: null }).text, '');
});

test('Patch 111: the limits of the plus and minus buttons are what the server takes', async () => {
  const limits = [...PAGE.matchAll(/\{ key: '(\w+)', label: '[^']+', min: (\d+), max: (\d+), step: \d+ \}/g)];
  assert.equal(limits.length, 3);
  for (const [, key, min, max] of limits) {
    for (const [value, status] of [[+min, 200], [+max, 200], [+min - 1, 400], [+max + 1, 400]]) {
      const req = request({ body: { [key]: value }, headers: { 'x-circle-token': 'c-ooc.' + SECRET } });
      req.params = { action: 'circle-save' };
      assert.equal((await handlers.get('mod')(req, context())).status ?? 200, status, key + ' ' + value);
    }
  }
});

test('Patch 111: the danger zone asks for the words the server checks', () => {
  const admin = fs.readFileSync(src('lib/circle-admin.js'), 'utf8');
  for (const word of ['ENTFERNEN', 'ZURÜCKSETZEN']) assert.ok(PAGE.includes(`'${word}'`) && admin.includes(`'${word}'`), word);
});

test('Patch 114: "Später" takes no room from the display, the date line only turns invisible', () => {
  assert.match(PAGE, /class="later off" id="later"/);
  assert.match(PAGE, /\.later\.off\{visibility:hidden\}/);
  assert.doesNotMatch(PAGE, /show\('later'/);
});
