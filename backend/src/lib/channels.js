// Message channels (Patch 76): content from outside the circle, e.g. a feed (Patch 77) or text
// written into it (type "manual"). Concept: claude/ideen-kanaele.md.
// Since Patch 78b a channel belongs to one circle: the operator only allows channels for a circle
// (Circles.channelsAllowed), its moderator creates and runs them.
//   Channels  PK "channel", RK "ch-<6 hex>": circleId, name, tag, color, type (manual / rss),
//             status (active/paused), perDay (0-10; > 0 = active, at most 5 active per circle);
//             rss (Patch 77): source (feed address, https) and rules (JSON: stripPrefixes,
//             stripSuffixes, include, exclude, see lib/feeds/condense.js)
// Channels without circleId and the table ChannelGrants are from before 78b: the daily cleanup
// deletes them (removeLegacy).
// Channel messages go to the circle's own devices that subscribed (no listeners, no guests,
// lib/channel-subs.js), marked with the channel's tag and colour, count against nothing of the
// circle and stay in its history like any message (RETENTION_DAYS). Delivery: lib/channel-publish.js.
const crypto = require('node:crypto');
const { odata } = require('@azure/data-tables');
const CircleLayout = require('../web/shared/circle-layout');
const { table, getOrNull } = require('./clients');
const { privateHost } = require('./feeds/fetch');

const MAX_PER_DAY = 10;      // per channel, circle and day
const MAX_ACTIVE = 5;        // active channels per circle
const MAX_CHANNELS = 10;     // channels per circle, active or not
const NAME_MAX = 30;
const TYPES = ['manual', 'rss'];
const RULE_KEYS = ['stripPrefixes', 'stripSuffixes', 'include', 'exclude'];
const RULE_MAX = 10;         // entries per list
const RULE_LEN = 40;         // characters per entry

function parseRules(raw) {
  let r = {};
  try { r = typeof raw === 'string' && raw ? JSON.parse(raw) : raw && typeof raw === 'object' ? raw : {}; } catch { r = {}; }
  return Object.fromEntries(RULE_KEYS.map((k) => [k, Array.isArray(r[k]) ? r[k].filter((x) => typeof x === 'string') : []]));
}

const fromRow = (row) => ({
  id: row.rowKey,
  circleId: row.circleId || null,
  perDay: Math.min(Math.max(Number(row.perDay) || 0, 0), MAX_PER_DAY),
  name: row.name,
  tag: row.tag || '',
  color: row.color || '',
  type: row.type || 'manual',
  status: row.status === 'paused' ? 'paused' : 'active',
  source: row.source || '',
  rules: parseRules(row.rules),
  createdAt: row.createdAt ?? null,
});

// Every channel of a circle (circleId given) or of all circles. Old ones without a circle never.
async function listChannels({ circleId } = {}) {
  const list = [];
  const filter = circleId ? odata`PartitionKey eq 'channel' and circleId eq ${circleId}` : "PartitionKey eq 'channel'";
  for await (const row of (await table('Channels')).listEntities({ queryOptions: { filter } })) {
    if (row.circleId) list.push(fromRow(row));
  }
  return list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

async function getChannel(id) {
  const row = id ? await getOrNull(await table('Channels'), 'channel', String(id)) : null;
  return row ? fromRow(row) : null;
}

// Name, tag and colour like a circle's (tag: characters of the pager font, no emojis)
function validate(patch) {
  const values = {};
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name || name.length > NAME_MAX) return { error: `Der Name braucht 1 bis ${NAME_MAX} Zeichen.` };
    values.name = name;
  }
  if (patch.tag !== undefined) {
    const tag = CircleLayout.normalize(String(patch.tag)).replace(/\n/g, ' ');
    const emojis = new Set(CircleLayout.EMOJIS.map((e) => e.char));
    if (CircleLayout.length(tag) > CircleLayout.TAG_MAX) return { error: `Die Kennung hat höchstens ${CircleLayout.TAG_MAX} Zeichen.` };
    if (CircleLayout.unsupported(tag, { admin: true }).length || [...tag].some((ch) => emojis.has(ch))) {
      return { error: CircleLayout.letterHint(CircleLayout.unsupported(tag)) || 'Die Kennung darf nur Buchstaben, Ziffern und Satzzeichen enthalten, keine Emojis.' };
    }
    values.tag = tag;
  }
  if (patch.color !== undefined) {
    const color = String(patch.color).toUpperCase();
    if (color && !CircleLayout.CIRCLE_COLORS.some((c) => c.color === color)) return { error: 'Diese Farbe gibt es nicht. Bitte eine aus der Auswahl nehmen.' };
    values.color = color;
  }
  if (patch.status !== undefined) {
    if (!['active', 'paused'].includes(patch.status)) return { error: 'Ungültiger Status.' };
    values.status = patch.status;
  }
  if (patch.type !== undefined) {
    if (!TYPES.includes(patch.type)) return { error: 'Unbekannte Art von Kanal.' };
    values.type = patch.type;
  }
  if (patch.source !== undefined) {
    const source = String(patch.source).trim();
    let url = null;
    try { url = new URL(source); } catch {}
    if (!url || url.protocol !== 'https:' || source.length > 500) return { error: 'Bitte eine Feed-Adresse mit https:// angeben.' };
    if (privateHost(url.hostname)) return { error: 'Bitte eine öffentliche Feed-Adresse angeben.' };
    values.source = url.href;
  }
  if (patch.rules !== undefined) {
    const rules = {};
    for (const k of RULE_KEYS) {
      const items = (Array.isArray(patch.rules?.[k]) ? patch.rules[k] : []).map((x) => String(x).trim()).filter(Boolean);
      if (items.length > RULE_MAX || items.some((x) => x.length > RULE_LEN)) return { error: `Höchstens ${RULE_MAX} Einträge mit je ${RULE_LEN} Zeichen pro Liste.` };
      rules[k] = items;
    }
    values.rules = JSON.stringify(rules);
  }
  return { values };
}

// Feed address and rules on their own (preview before saving): { values: { source, rules } } or { error }
function validateSource(source, rules) {
  const { values, error } = validate({ source: source ?? '', rules: rules ?? {} });
  return error ? { error } : { values: { source: values.source, rules: parseRules(values.rules) } };
}

// A new channel of the circle, off (perDay 0) until the moderator chooses how many a day
async function createChannel(circleId, patch) {
  if (!circleId) throw new Error('A channel needs a circle');
  if (patch?.name === undefined) return { error: `Der Name braucht 1 bis ${NAME_MAX} Zeichen.` };
  if ((await listChannels({ circleId })).length >= MAX_CHANNELS) return { error: `Höchstens ${MAX_CHANNELS} Kanäle pro Circle. Erst einen löschen.` };
  const { values, error } = validate({ tag: '', color: '', type: 'manual', ...patch });
  if (error) return { error };
  if (values.type === 'rss' && !values.source) return { error: 'Bitte eine Feed-Adresse mit https:// angeben.' };
  if (values.type !== 'rss') { delete values.source; delete values.rules; }
  const channels = await table('Channels');
  for (let i = 0; i < 5; i++) {
    const id = `ch-${crypto.randomBytes(3).toString('hex')}`;
    if (await getOrNull(channels, 'channel', id)) continue;
    await channels.createEntity({ partitionKey: 'channel', rowKey: id, circleId, perDay: 0, status: 'active', ...values, createdAt: new Date().toISOString() });
    return { channel: await getChannel(id) };
  }
  throw new Error('No free channel ID');
}

async function updateChannel(id, patch) {
  const existing = await getChannel(id);
  if (!existing) return { error: 'Diesen Kanal gibt es nicht.', status: 404 };
  const { values, error } = validate(patch);
  if (error) return { error };
  delete values.type;   // stays what it was created as
  if (existing.type !== 'rss') { delete values.source; delete values.rules; }
  await (await table('Channels')).updateEntity({ partitionKey: 'channel', rowKey: existing.id, ...values }, 'Merge');
  // Another feed: start over (the first fetch only takes note of what is there)
  if (values.source && values.source !== existing.source) {
    await (await table('State')).deleteEntity('state', `feed-${existing.id}`).catch((err) => { if (err.statusCode !== 404) throw err; });
  }
  return { channel: await getChannel(existing.id) };
}

// The channel and its feed state; its messages stay in the history until they expire
async function deleteChannel(id) {
  await (await table('Channels')).deleteEntity('channel', String(id)).catch((err) => { if (err.statusCode !== 404) throw err; });
  await (await table('State')).deleteEntity('state', `feed-${id}`).catch((err) => { if (err.statusCode !== 404) throw err; });
}

// ---------- How many a day ----------
// The places that ask "is the channel active in this circle, how many a day" take a grant
// { circleId, channelId, maxPerDay, perDay } (until 78b the operator's grant per circle and channel)

const grantOf = (ch) => ({ circleId: ch.circleId, channelId: ch.id, maxPerDay: MAX_PER_DAY, perDay: ch.perDay });

async function allGrants() {
  return (await listChannels()).map(grantOf);
}

async function grantsFor(circleId) {
  return (await listChannels({ circleId })).map(grantOf);
}

// The channel's grant if it belongs to the circle, else null
async function getGrant(circleId, channelId) {
  const ch = await getChannel(channelId);
  return ch && ch.circleId === circleId ? grantOf(ch) : null;
}

// Moderator (or operator for the circle): how many a day, 0-10, at most 5 active
async function setPerDay(circleId, channelId, perDay) {
  const grant = await getGrant(circleId, channelId);
  if (!grant) return { error: 'Diesen Kanal gibt es in eurem Circle nicht.', status: 404 };
  const n = Number(perDay);
  if (!Number.isInteger(n) || n < 0 || n > MAX_PER_DAY) return { error: `Zwischen 0 und ${MAX_PER_DAY} Nachrichten pro Tag.` };
  if (n > 0 && grant.perDay === 0) {
    const active = (await grantsFor(circleId)).filter((g) => g.perDay > 0).length;
    if (active >= MAX_ACTIVE) return { error: `Höchstens ${MAX_ACTIVE} Kanäle gleichzeitig. Erst einen anderen auf 0 stellen.` };
  }
  await (await table('Channels')).updateEntity({ partitionKey: 'channel', rowKey: grant.channelId, perDay: n }, 'Merge');
  return { grant: { ...grant, perDay: n } };
}

// Every channel of a circle, when the circle goes
async function removeCircleChannels(circleId) {
  for (const ch of await listChannels({ circleId })) await deleteChannel(ch.id);
}

// Channels from before Patch 78b (operator's, no circle) and the old table ChannelGrants. Run by
// the daily cleanup (and POST /api/manage/cleanup). Returns how many rows went.
async function removeLegacy() {
  let removed = 0;
  const legacy = [];
  for await (const row of (await table('Channels')).listEntities({ queryOptions: { filter: "PartitionKey eq 'channel'" } })) {
    if (!row.circleId) legacy.push(row.rowKey);
  }
  for (const id of legacy) { await deleteChannel(id); removed++; }
  const grants = await table('ChannelGrants');
  const rows = [];
  try {
    for await (const g of grants.listEntities()) rows.push(g);
  } catch (err) {
    if (err.statusCode !== 404) throw err;   // table gone already
  }
  for (const g of rows) {
    await grants.deleteEntity(g.partitionKey, g.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
    removed++;
  }
  return removed;
}

// The channels a device of the circle can subscribe to (Patch 78): channels allowed for the
// circle, perDay > 0. Paused channels too, so a device's choice doesn't vanish while the
// moderator pauses one. [{ id, name, tag, color, type }]
async function activeChannelsFor(circle) {
  if (!circle?.channelsAllowed) return [];
  return (await listChannels({ circleId: circle.id })).filter((c) => c.perDay > 0)
    .map((c) => ({ id: c.id, name: c.name, tag: c.tag, color: c.color, type: c.type }));
}

module.exports = {
  MAX_PER_DAY, MAX_ACTIVE, MAX_CHANNELS, TYPES, RULE_KEYS, parseRules, validateSource,
  listChannels, getChannel, createChannel, updateChannel, deleteChannel,
  allGrants, grantsFor, getGrant, setPerDay, removeCircleChannels, removeLegacy, activeChannelsFor,
};
