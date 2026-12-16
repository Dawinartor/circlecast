// RSS/Atom channels (Patch 77): every 30 minutes outside the quiet hours (functions/feeds.js) each
// active feed channel that some circle has active is fetched once. The first fetch only takes note
// of what is there (no flood of old entries); after that, of the new entries only the newest that
// condenses to something goes out (lib/channel-publish.js publish), the others count as seen.
// State "feed-<channelId>": etag, lastModified, seen (IDs of the last 200 entries, JSON), seeded,
// failures (in a row), lastError, lastRunAt, lastOkAt. 3 failures in a row: "Fehler" on the page.
// Logs never contain titles or texts.
const { table, getOrNull } = require('../clients');
const { listChannels } = require('../channels');
const { publish } = require('../channel-publish');
const { isQuiet } = require('../rules');
const { getCircle } = require('../circles');
const { getAddons } = require('../addons');
const { fetchFeed } = require('./fetch');
const { parseFeed } = require('./parse');
const { condense } = require('./condense');

const SEEN_MAX = 200;
const FAIL_AFTER = 3;
const key = (channelId) => `feed-${channelId}`;

async function readState(channelId) {
  const row = await getOrNull(await table('State'), 'state', key(channelId));
  let seen = [];
  try { seen = row?.seen ? JSON.parse(row.seen) : []; } catch {}
  return {
    etag: row?.etag || '', lastModified: row?.lastModified || '', seen: Array.isArray(seen) ? seen : [],
    seeded: row?.seeded === true, failures: Number(row?.failures) || 0, lastError: row?.lastError || '',
    lastRunAt: row?.lastRunAt || null, lastOkAt: row?.lastOkAt || null,
  };
}

async function writeState(channelId, s) {
  await (await table('State')).upsertEntity({
    partitionKey: 'state', rowKey: key(channelId), etag: s.etag, lastModified: s.lastModified, seen: JSON.stringify(s.seen.slice(0, SEEN_MAX)),
    seeded: s.seeded, failures: s.failures, lastError: s.lastError, lastRunAt: s.lastRunAt, lastOkAt: s.lastOkAt,
  }, 'Replace');
}

// For the operator page: { state: "new" | "ok" | "error", lastOkAt, lastError, failures }
async function feedStatus(channelId) {
  const s = await readState(channelId);
  return { state: s.failures >= FAIL_AFTER ? 'error' : s.lastOkAt ? 'ok' : 'new', lastOkAt: s.lastOkAt, lastError: s.lastError, failures: s.failures };
}

// One feed. Returns "seeded" | "published" | "nothing" | "unchanged" | "failed".
async function checkFeed(channel, context, now = new Date()) {
  const s = await readState(channel.id);
  s.lastRunAt = now.toISOString();
  try {
    const res = await fetchFeed(channel.source, s.seeded ? { etag: s.etag, lastModified: s.lastModified } : {});
    s.failures = 0;
    s.lastError = '';
    s.lastOkAt = now.toISOString();
    if (res.status === 'not-modified') {
      await writeState(channel.id, s);
      return 'unchanged';
    }
    const entries = parseFeed(res.body);
    s.etag = res.etag;
    s.lastModified = res.lastModified;
    if (!s.seeded) {
      s.seen = entries.map((e) => e.id);
      s.seeded = true;
      await writeState(channel.id, s);
      return 'seeded';
    }
    const known = new Set(s.seen);
    const fresh = entries.filter((e) => !known.has(e.id));
    s.seen = [...fresh.map((e) => e.id), ...s.seen];
    let text = null;
    for (const e of fresh) {   // newest first
      text = condense(e.title, channel.rules);
      if (text) break;
    }
    await writeState(channel.id, s);
    if (!text) return 'nothing';
    await publish(channel.id, { text }, context);
    return 'published';
  } catch (err) {
    s.failures++;
    s.lastError = err.message;
    await writeState(channel.id, s);
    const note = s.failures === FAIL_AFTER ? ', now shown as failing' : '';
    context.warn(`Feed of channel ${channel.id} failed (${s.failures} in a row): ${err.message}${note}`);
    return 'failed';
  }
}

// One run of the timer
async function runFeeds(context, { force = false } = {}) {
  if (isQuiet() && !force) return { checked: 0 };
  // Channels off for the platform (Patch 86): no fetching at all, also when forced
  if (!(await getAddons()).channels) return { checked: 0, off: true };
  const started = Date.now();
  const wanted = [];
  for (const c of await listChannels()) {
    if (c.type !== 'rss' || c.status !== 'active' || !c.source || !(c.perDay > 0)) continue;
    if (!(await getCircle(c.circleId))?.channelsAllowed) continue;   // its circle may not have channels (now)
    wanted.push(c);
  }
  const result = { checked: 0, seeded: 0, published: 0, nothing: 0, unchanged: 0, failed: 0 };
  for (const channel of wanted) {
    result[await checkFeed(channel, context)]++;
    result.checked++;
  }
  if (result.checked) {
    context.log(`Feeds run: ${result.checked} checked, ${result.published} published, ${result.seeded} seeded, ` +
      `${result.unchanged} unchanged, ${result.failed} failed in ${Date.now() - started} ms`);
  }
  return result;
}

// Preview for the operator page: the newest 5 entries of the address with these rules
async function previewFeed(source, rules) {
  const res = await fetchFeed(source);
  const entries = parseFeed(res.body).slice(0, 5);
  return entries.map((e) => ({ title: e.title.slice(0, 200), text: condense(e.title, rules) }));
}

module.exports = { runFeeds, checkFeed, feedStatus, previewFeed, readState, FAIL_AFTER };
