// Message channels (Patch 76): content from outside the circle, e.g. a feed (Patch 77) or text
// the operator writes (type "manual"). Concept: claude/ideen-kanaele.md.
//   Channels       PK "channel", RK "ch-<6 hex>": name, tag, color, type (manual / rss), status
//                  (active/paused); rss (Patch 77): source (feed address, https) and rules (JSON:
//                  stripPrefixes, stripSuffixes, include, exclude, see lib/feeds/condense.js)
//   ChannelGrants  PK <circleId>, RK <channelId>: maxPerDay (operator, 0-10), perDay (the circle's
//                  moderator, 0..maxPerDay; > 0 = active, at most 5 active per circle)
//   Circles.channelsAllowed  the operator lets the circle have channels at all
// Channel messages go to the circle's own devices only (no listeners, no guests), marked with the
// channel's tag and colour, count against nothing of the circle and stay in its history like any
// message (14 days). Delivery: lib/channel-publish.js.
const crypto = require('node:crypto');
const { odata } = require('@azure/data-tables');
const CircleLayout = require('../web/shared/circle-layout');
const { table, getOrNull } = require('./clients');

const MAX_PER_DAY = 10;      // per channel, circle and day
const MAX_ACTIVE = 5;        // active channels per circle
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
  name: row.name,
  tag: row.tag || '',
  color: row.color || '',
  type: row.type || 'manual',
  status: row.status === 'paused' ? 'paused' : 'active',
  source: row.source || '',
  rules: parseRules(row.rules),
  createdAt: row.createdAt ?? null,
});

async function listChannels() {
  const list = [];
  for await (const row of (await table('Channels')).listEntities({ queryOptions: { filter: "PartitionKey eq 'channel'" } })) list.push(fromRow(row));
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
      return { error: 'Die Kennung darf nur Buchstaben, Ziffern und Satzzeichen enthalten, keine Emojis.' };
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

async function createChannel(patch) {
  if (patch?.name === undefined) return { error: `Der Name braucht 1 bis ${NAME_MAX} Zeichen.` };
  const { values, error } = validate({ tag: '', color: '', type: 'manual', ...patch });
  if (error) return { error };
  if (values.type === 'rss' && !values.source) return { error: 'Bitte eine Feed-Adresse mit https:// angeben.' };
  if (values.type !== 'rss') { delete values.source; delete values.rules; }
  const channels = await table('Channels');
  for (let i = 0; i < 5; i++) {
    const id = `ch-${crypto.randomBytes(3).toString('hex')}`;
    if (await getOrNull(channels, 'channel', id)) continue;
    await channels.createEntity({ partitionKey: 'channel', rowKey: id, status: 'active', ...values, createdAt: new Date().toISOString() });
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

// The channel and every grant of it; its messages stay in the histories until they expire
async function deleteChannel(id) {
  const grants = await table('ChannelGrants');
  const rows = [];
  for await (const g of grants.listEntities({ queryOptions: { filter: odata`RowKey eq ${String(id)}` } })) rows.push(g);
  for (const g of rows) await grants.deleteEntity(g.partitionKey, g.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
  await (await table('Channels')).deleteEntity('channel', String(id)).catch((err) => { if (err.statusCode !== 404) throw err; });
  await (await table('State')).deleteEntity('state', `feed-${id}`).catch((err) => { if (err.statusCode !== 404) throw err; });
  return rows.length;
}

// ---------- Grants ----------

const grantFrom = (row) => ({
  circleId: row.partitionKey, channelId: row.rowKey,
  maxPerDay: Number(row.maxPerDay) || 0, perDay: Math.min(Number(row.perDay) || 0, Number(row.maxPerDay) || 0),
});

async function allGrants() {
  const list = [];
  for await (const row of (await table('ChannelGrants')).listEntities()) list.push(grantFrom(row));
  return list;
}

async function grantsFor(circleId) {
  const list = [];
  const filter = odata`PartitionKey eq ${circleId}`;
  for await (const row of (await table('ChannelGrants')).listEntities({ queryOptions: { filter } })) list.push(grantFrom(row));
  return list;
}

async function getGrant(circleId, channelId) {
  const row = await getOrNull(await table('ChannelGrants'), circleId, String(channelId));
  return row ? grantFrom(row) : null;
}

// Operator: how many of the channel's messages the circle may get a day (0 removes the grant).
// The moderator's choice is lowered with it.
async function setGrant(circleId, channelId, maxPerDay) {
  const n = Number(maxPerDay);
  if (!Number.isInteger(n) || n < 0 || n > MAX_PER_DAY) return { error: `Höchstens ${MAX_PER_DAY} Nachrichten pro Tag und Kanal.` };
  const grants = await table('ChannelGrants');
  if (n === 0) {
    await grants.deleteEntity(circleId, String(channelId)).catch((err) => { if (err.statusCode !== 404) throw err; });
    return { grant: null };
  }
  const old = await getGrant(circleId, channelId);
  const perDay = Math.min(old?.perDay ?? 0, n);
  await grants.upsertEntity({ partitionKey: circleId, rowKey: String(channelId), maxPerDay: n, perDay }, 'Replace');
  return { grant: { circleId, channelId: String(channelId), maxPerDay: n, perDay } };
}

// Moderator (or operator for the circle): how many the circle wants, 0..maxPerDay, at most 5 active
async function setPerDay(circleId, channelId, perDay) {
  const grant = await getGrant(circleId, channelId);
  if (!grant) return { error: 'Dieser Kanal ist für euren Circle nicht freigegeben.', status: 404 };
  const n = Number(perDay);
  if (!Number.isInteger(n) || n < 0 || n > grant.maxPerDay) return { error: `Zwischen 0 und ${grant.maxPerDay} Nachrichten pro Tag.` };
  if (n > 0 && grant.perDay === 0) {
    const active = (await grantsFor(circleId)).filter((g) => g.perDay > 0).length;
    if (active >= MAX_ACTIVE) return { error: `Höchstens ${MAX_ACTIVE} Kanäle gleichzeitig. Erst einen anderen auf 0 stellen.` };
  }
  await (await table('ChannelGrants')).updateEntity({ partitionKey: circleId, rowKey: grant.channelId, perDay: n }, 'Merge');
  return { grant: { ...grant, perDay: n } };
}

// The channels a device of the circle can subscribe to (Patch 78): granted, turned on by the
// moderator (perDay > 0), channels allowed for the circle. Paused channels too, so a device's
// choice doesn't vanish while the operator pauses one. [{ id, name, tag, color, type }]
async function activeChannelsFor(circle) {
  if (!circle?.channelsAllowed) return [];
  const list = [];
  for (const g of (await grantsFor(circle.id)).filter((x) => x.perDay > 0)) {
    const ch = await getChannel(g.channelId);
    if (ch) list.push({ id: ch.id, name: ch.name, tag: ch.tag, color: ch.color, type: ch.type });
  }
  return list;
}

async function removeCircleGrants(circleId) {
  const grants = await table('ChannelGrants');
  for (const g of await grantsFor(circleId)) await grants.deleteEntity(circleId, g.channelId).catch((err) => { if (err.statusCode !== 404) throw err; });
}

module.exports = {
  MAX_PER_DAY, MAX_ACTIVE, TYPES, RULE_KEYS, parseRules, validateSource,
  listChannels, getChannel, createChannel, updateChannel, deleteChannel,
  allGrants, grantsFor, getGrant, setGrant, setPerDay, removeCircleGrants, activeChannelsFor,
};
