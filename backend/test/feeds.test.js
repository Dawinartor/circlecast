// Patch 77: RSS/Atom channels (parse, condense, fetch, timer, preview), fixtures without network
const { setup, context, src } = require('./helpers');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseFeed } = require(src('lib/feeds/parse'));
const { condense } = require(src('lib/feeds/condense'));
const { fetchFeed, setFetchForTests } = require(src('lib/feeds/fetch'));
const feeds = require(src('lib/feeds'));
const channels = require(src('lib/channels'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { getCircle } = require(src('lib/circles'));
const CircleLayout = require(src('web/shared/circle-layout'));

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'feeds', name), 'utf8');
const T10 = Date.parse('2026-12-06T09:00:00Z');   // 10:00 Berlin

// ---------- Parser ----------

test('RSS 2.0: CDATA, entities later, missing guid -> link, the same ID once, newest first', () => {
  const e = parseFeed(fixture('rss.xml'));
  assert.deepEqual(e.map((x) => x.id), ['a-1', 'https://example.org/b', 'c-3']);
  assert.equal(e[0].title, 'Eilmeldung: Neuer Rekord beim Stadtlauf');
  assert.equal(e[1].title, 'Wetter &amp; Verkehr: Glätte am Morgen', 'entities stay for condense');
});

test('Atom: id, alternate link, sorted by date', () => {
  const e = parseFeed(fixture('atom.xml'));
  assert.deepEqual(e.map((x) => [x.id, x.link]), [['urn:uuid:2', 'https://example.org/2'], ['urn:uuid:1', 'https://example.org/1']]);
});

test('broken XML or no feed: an error, no crash', () => {
  assert.throws(() => parseFeed(fixture('broken.xml')));
  assert.throws(() => parseFeed('<html><body>Hallo</body></html>'), /neither RSS nor Atom/);
  assert.throws(() => parseFeed(''));
});

// ---------- Condense ----------

test('condense: title shortened at a word with "…" so it fits with the tag at the bottom', () => {
  const long = 'Bundestag beschließt neues Gesetz zur Förderung von Solaranlagen auf Dächern, Balkonen und Garagen in ganz Deutschland';
  const out = condense(long);
  assert.ok(out.endsWith('…'));
  assert.ok(CircleLayout.fits(out, { announce: true }));
  assert.ok(CircleLayout.length(out) <= require(src('lib/rules')).RULES.maxLength);
  assert.ok(long.startsWith(out.slice(0, -1)), 'cut at a word, nothing invented');
});

test('condense: prefixes/suffixes, entities and HTML, emojis without a glyph, filters', () => {
  assert.equal(condense('Eilmeldung: Neuer Rekord | tagesschau.de', { stripPrefixes: ['Eilmeldung:'], stripSuffixes: ['tagesschau.de'] }), 'Neuer Rekord');
  assert.equal(condense('Wetter &amp; Verkehr: <b>Glätte</b>'), 'Wetter & Verkehr: Glätte');
  assert.equal(condense('Sonne 🌞 satt'), 'Sonne satt');
  assert.equal(condense('🌞🌞'), null, 'nothing left');
  assert.equal(condense('Sport: 3:1', { include: ['wetter'] }), null);
  assert.equal(condense('Wetter morgen', { include: ['WETTER'] }), 'Wetter morgen');
  assert.equal(condense('Anzeige: Kaufen!', { exclude: ['anzeige'] }), null);
});

// ---------- Fetch ----------

afterEach(() => setFetchForTests(null));
const response = (status, body = '', headers = {}) => new Response(status === 304 ? null : body, { status, headers });

test('fetch: only https, also after a redirect; 304 -> not modified', async () => {
  await assert.rejects(fetchFeed('http://example.org/feed'), /only https/);
  setFetchForTests(async (url) => (url.endsWith('/old') ? response(301, '', { location: 'http://example.org/feed' }) : response(200, 'x')));
  await assert.rejects(fetchFeed('https://example.org/old'), /only https/);
  // Patch 78b: nothing local or private, also not after a redirect
  await assert.rejects(fetchFeed('https://127.0.0.1/feed'), /local address/);
  setFetchForTests(async (url) => (url.endsWith('/old') ? response(301, '', { location: 'https://10.0.0.5/feed' }) : response(200, 'x')));
  await assert.rejects(fetchFeed('https://example.org/old'), /local address/);
  setFetchForTests(async (url) => (url.endsWith('/old') ? response(302, '', { location: '/new' }) : response(200, '<rss/>', { etag: '"e1"' })));
  const ok = await fetchFeed('https://example.org/old');
  assert.equal(ok.body, '<rss/>');
  assert.equal(ok.etag, '"e1"');
  setFetchForTests(async (url, opts) => (opts.headers['If-None-Match'] === '"e1"' ? response(304) : response(200, 'neu')));
  assert.deepEqual(await fetchFeed('https://example.org/feed', { etag: '"e1"' }), { status: 'not-modified' });
});

test('fetch: more than 1 MB and a timeout are errors', async () => {
  setFetchForTests(async () => response(200, 'x'.repeat(2000)));
  await assert.rejects(fetchFeed('https://example.org/big', {}, { maxBytes: 1000 }), /too large/);
  // The abort timer doesn't keep Node alive (unref): a longer timer here does, as a real request would
  setFetchForTests((url, { signal }) => new Promise((resolve, reject) => {
    const keep = setTimeout(() => reject(new Error('no abort')), 2000);
    signal.addEventListener('abort', () => { clearTimeout(keep); reject(signal.reason); });
  }));
  await assert.rejects(fetchFeed('https://example.org/slow', {}, { timeoutMs: 20 }), /timeout/);
});

// ---------- Timer ----------

let env;
let ch;
beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee', channelsAllowed: true });
  env.addDevice('pager-o1', { circleId: 'c-ooc', connected: true });
  ch = (await channels.createChannel('c-ooc', { name: 'News', tag: 'NEWS', type: 'rss', source: 'https://example.org/feed', rules: { stripPrefixes: ['Eilmeldung:'] } })).channel;
  await channels.setPerDay('c-ooc', ch.id, 3);
});

// An action of the circle's moderator page (lib/circle-admin.js)
async function mod(name, body) {
  return ACTIONS[name]({ circle: await getCircle('c-ooc', { fresh: true }), body, query: new URLSearchParams(), context: context(), role: 'moderator' });
}

const next = () => env.t('State').get('state', 'channel-next-c-ooc');

test('first run only takes note, the second publishes only the newest of the new entries', async () => {
  let body = fixture('rss.xml');
  let calls = 0;
  setFetchForTests(async () => { calls++; return response(200, body); });
  const ctx = context();
  const first = await feeds.runFeeds(ctx);
  assert.equal(first.seeded, 1);
  assert.equal(next(), undefined, 'nothing published from the first fetch');

  body = body.replace('<item>', `<item><title>Drei</title><guid>n3</guid><pubDate>Sun, 06 Dec 2026 09:30:00 GMT</pubDate></item>
    <item><title>Zwei</title><guid>n2</guid><pubDate>Sun, 06 Dec 2026 09:20:00 GMT</pubDate></item>
    <item><title>Eilmeldung: Eins</title><guid>n1</guid><pubDate>Sun, 06 Dec 2026 09:10:00 GMT</pubDate></item><item>`);
  const second = await feeds.runFeeds(context());
  assert.equal(second.published, 1);
  assert.equal(next().text, 'Drei');
  assert.equal(next().channelId, ch.id);
  assert.equal((await feeds.runFeeds(context())).published, 0, 'all three count as seen');
  assert.equal(calls, 3);
  assert.ok(ctx.logs.some((l) => l.startsWith('Feeds run:')) && !ctx.logs.some((l) => l.includes('Rekord')), 'no titles in the logs');
});

test('no fetch in the quiet hours or while the channel is off', async (t) => {
  let calls = 0;
  setFetchForTests(async () => { calls++; return response(200, fixture('rss.xml')); });
  t.mock.timers.setTime(Date.parse('2026-12-06T22:30:00Z'));
  assert.equal((await feeds.runFeeds(context())).checked, 0);
  t.mock.timers.setTime(T10);
  await channels.setPerDay('c-ooc', ch.id, 0);
  assert.equal((await feeds.runFeeds(context())).checked, 0);
  assert.equal(calls, 0);
});

test('3 failures in a row: status "error" on the moderator page, a success resets it', async () => {
  setFetchForTests(async () => response(500, 'kaputt'));
  for (let i = 0; i < 3; i++) await feeds.runFeeds(context());
  assert.equal((await feeds.feedStatus(ch.id)).state, 'error');
  assert.equal((await mod('overview', {})).jsonBody.channels[0].feed.state, 'error');
  setFetchForTests(async () => response(200, fixture('atom.xml')));
  await feeds.runFeeds(context());
  assert.equal((await feeds.feedStatus(ch.id)).state, 'ok');
});

test('a new feed address starts over (first fetch only takes note again)', async () => {
  setFetchForTests(async () => response(200, fixture('rss.xml')));
  await feeds.runFeeds(context());
  assert.equal((await feeds.readState(ch.id)).seeded, true);
  await channels.updateChannel(ch.id, { source: 'https://example.org/other' });
  assert.equal((await feeds.readState(ch.id)).seeded, false);
});

test('channels: rss needs a public https address, rules are limited', async () => {
  assert.match((await channels.createChannel('c-ooc', { name: 'X', type: 'rss', source: 'http://x.org' })).error, /https/);
  assert.match((await channels.createChannel('c-ooc', { name: 'X', type: 'rss' })).error, /https/);
  assert.match((await channels.createChannel('c-ooc', { name: 'X', type: 'rss', source: 'https://x.org', rules: { include: Array(11).fill('a') } })).error, /Höchstens 10/);
  for (const source of ['https://localhost/feed', 'https://192.168.1.10/rss', 'https://169.254.169.254/x', 'https://[::1]/x']) {
    assert.match((await channels.createChannel('c-ooc', { name: 'X', type: 'rss', source })).error, /öffentliche/, source);
  }
  assert.equal((await mod('channel-post', { channelId: ch.id, text: 'Hallo' })).status, 400, 'no writing into a feed');
});

test('preview: the newest 5 entries condensed with the rules, errors as text', async () => {
  setFetchForTests(async () => response(200, fixture('rss.xml')));
  const res = await mod('channel-preview', { source: 'https://example.org/feed', rules: { stripPrefixes: ['Eilmeldung:'] } });
  assert.deepEqual(res.jsonBody.entries.map((e) => e.text), ['Neuer Rekord beim Stadtlauf', 'Wetter & Verkehr: Glätte am Morgen', 'Ältere Meldung']);
  setFetchForTests(async () => response(404, ''));
  assert.match((await mod('channel-preview', { source: 'https://example.org/feed' })).jsonBody.error, /Feed nicht lesbar \(HTTP 404\)/);
  assert.equal((await mod('channel-preview', { source: 'ftp://x' })).status, 400);
});
