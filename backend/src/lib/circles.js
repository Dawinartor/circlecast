// Circles: each circle has its own rules and queue settings (table Circles, one row per circle).
//
// Until a circle has a row, or for a value its row doesn't set, the app settings apply
// (RULES in rules.js), so changing MAX_PER_DAY etc. in the portal keeps working for every
// circle that never saved its own value. Quiet hours and retention stay global (rules.js).
//
// The circle that existed before there were several has the ID "inner". Since Patch 90 it is a
// circle like any other: it can be renamed, paused and deleted. The operator action migrate-inner
// (lib/migrate-inner.js) writes its row and the circleId of old devices once. Until it has run,
// "inner" exists without a row and can't be deleted; afterwards a circle exists only with its row.
const { table, getOrNull } = require('./clients');
const { RULES, checkText } = require('./rules');
const { getAddons } = require('./addons');
const CircleLayout = require('../web/shared/circle-layout');
const crypto = require('node:crypto');

const FIRST_CIRCLE = 'inner';
const FIRST_NAME = 'Innerer Kreis';
const MIGRATED = 'migrated-inner';   // State row, written when migrate-inner is done
const QUEUE_MODES = ['order', 'fair', 'random'];
const GAP_CHOICES = [15, 30, 45, 60];   // minutes

// Allowed ranges for the per-circle rules (inclusive)
const LIMITS = {
  maxLength: [10, 100],
  maxPerDay: [1, 50],
  maxWaiting: [1, 10],
};
const VAULT_PER_DAY = 2;            // secret messages per device and day (Patch 133), the operator sets it
const VAULT_LIMITS = [1, 10];

const CACHE_MS = 60_000;   // dispatch reads the circles every minute
const cache = new Map();   // circleId -> { value, at }

// Circle a device or message belongs to. Rows without circleId are from before circles existed;
// migrate-inner writes it into them, nothing new is stored without one.
const circleOf = (entity) => entity?.circleId || FIRST_CIRCLE;

// Has migrate-inner run? Never undone, so a yes is remembered.
let migrated = false;
async function isMigrated() {
  if (!migrated) migrated = !!(await getOrNull(await table('State'), 'state', MIGRATED));
  return migrated;
}
async function setMigrated() {
  await (await table('State')).upsertEntity({ partitionKey: 'state', rowKey: MIGRATED, at: new Date().toISOString() }, 'Replace');
  migrated = true;
  cache.clear();
}

const isInt = (v) => Number.isInteger(v);

// Add-ons as they are without any setting (lib/addons.js)
const ADDONS_ON = { channels: true, guests: true, images: false, tips: false, help: false, join: false, vault: false, rings: false };

// Builds the circle from its row (may be null) plus the defaults.
// addons: the platform switches (lib/addons.js); channelsAllowed/guestsAllowed are what applies
// (platform and circle), channelsGranted/guestsGranted only the circle's own switch (operator page).
function fromRow(id, row, addons = ADDONS_ON) {
  const pick = (key, ok, fallback) => (ok(row?.[key]) ? row[key] : fallback);
  const inRange = (key) => (v) => isInt(v) && v >= LIMITS[key][0] && v <= LIMITS[key][1];
  return {
    id,
    name: typeof row?.name === 'string' && row.name ? row.name : (id === FIRST_CIRCLE ? FIRST_NAME : id),
    status: row?.status === 'paused' ? 'paused' : 'active',
    maxLength: pick('maxLength', inRange('maxLength'), RULES.maxLength),
    maxPerDay: pick('maxPerDay', inRange('maxPerDay'), RULES.maxPerDay),
    maxWaiting: pick('maxWaiting', inRange('maxWaiting'), RULES.maxWaiting),
    queueMode: pick('queueMode', (v) => QUEUE_MODES.includes(v), 'order'),
    gap: pick('gap', (v) => GAP_CHOICES.includes(v), RULES.gapMinutes),
    appsAllowed: row?.appsAllowed === true,
    private: row?.private === true,   // nobody reads along unseen (Patch 120, lib/memberships.js); only its moderator sets it
    channelsGranted: row?.channelsAllowed === true,   // the operator lets the circle have channels (Patch 76)
    channelsAllowed: row?.channelsAllowed === true && addons.channels,   // ... and channels are on at all (Patch 86)
    // Guest links (Patch 73): circles from before Patch 86 keep them, new ones start without (createCircle)
    guestsGranted: row?.guestsAllowed !== false,
    guestsAllowed: row?.guestsAllowed !== false && addons.guests,
    imagesGranted: row?.imagesAllowed === true,       // pictures (Patch 93)
    imagesAllowed: row?.imagesAllowed === true && addons.images,
    tipsGranted: row?.tipsAllowed === true,           // tips for new functions (Patch 95)
    tipsAllowed: row?.tipsAllowed === true && addons.tips,
    helpGranted: row?.helpAllowed === true,           // questions and answers, requests (Patch 96)
    helpAllowed: row?.helpAllowed === true && addons.help,
    joinGranted: row?.joinAllowed === true,           // devices of other circles may join with a PIN (Patch 115)
    joinAllowed: row?.joinAllowed === true && addons.join,
    vaultGranted: row?.vaultAllowed === true,         // secret messages (Patch 133)
    vaultAllowed: row?.vaultAllowed === true && addons.vault,
    ringsGranted: row?.ringsAllowed === true,         // growth rings (Patch 130)
    ringsAllowed: row?.ringsAllowed === true && addons.rings,
    vaultPerDay: pick('vaultPerDay', (v) => isInt(v) && v >= VAULT_LIMITS[0] && v <= VAULT_LIMITS[1], VAULT_PER_DAY),
    tag: typeof row?.tag === 'string' ? row.tag : '',
    color: typeof row?.color === 'string' ? row.color : '',
    welcomeText: typeof row?.welcomeText === 'string' ? row.welcomeText : '',   // first message of a new device ('' = none, Patch 73)
    // Countdown in the standby (Patch 74), set by the moderator: both or neither ('' = none)
    countdownLabel: typeof row?.countdownLabel === 'string' && row?.countdownDate ? row.countdownLabel : '',
    countdownDate: typeof row?.countdownDate === 'string' && row?.countdownLabel ? row.countdownDate : '',
    createdAt: row?.createdAt ?? null,
    stored: !!row,   // false: nothing saved for this circle yet, everything from the defaults
  };
}

async function readCircle(id) {
  const row = await getOrNull(await table('Circles'), 'circle', id);
  if (!row && (id !== FIRST_CIRCLE || await isMigrated())) return null;
  return fromRow(id, row, await getAddons());
}

// The circle, or null if it doesn't exist.
// fresh: skip the cache (after a change, or where it must be exact).
async function getCircle(id, { fresh = false } = {}) {
  if (!id) return null;
  const hit = cache.get(id);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await readCircle(id);
  cache.set(id, { value, at: Date.now() });
  return value;
}

// All circles, oldest first
async function listCircles() {
  const circles = await table('Circles');
  const rows = [];
  for await (const row of circles.listEntities({ queryOptions: { filter: "PartitionKey eq 'circle'" } })) rows.push(row);
  const list = [];
  const addons = await getAddons();
  for (const row of rows) {
    list.push(fromRow(row.rowKey, row, addons));
  }
  if (!list.some((c) => c.id === FIRST_CIRCLE) && !(await isMigrated())) list.push(fromRow(FIRST_CIRCLE, null, addons));
  for (const c of list) cache.set(c.id, { value: c, at: Date.now() });
  return list.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
}

// Checks the given values. Returns { values } with only the keys that were given, or { error } (German, for the pages).
// maxLength: the circle's current limit, for the welcome text (if the patch doesn't change it)
function validate(patch, { maxLength = RULES.maxLength } = {}) {
  const values = {};
  for (const key of Object.keys(LIMITS)) {
    if (patch[key] === undefined) continue;
    const v = Number(patch[key]);
    const [min, max] = LIMITS[key];
    if (!isInt(v) || v < min || v > max) return { error: `Ungültiger Wert für ${key} (${min}–${max}).` };
    values[key] = v;
  }
  if (patch.queueMode !== undefined) {
    if (!QUEUE_MODES.includes(patch.queueMode)) return { error: 'Ungültige Reihenfolge.' };
    values.queueMode = patch.queueMode;
  }
  if (patch.gap !== undefined) {
    const gap = Number(patch.gap);
    if (!GAP_CHOICES.includes(gap)) return { error: 'Ungültiger Abstand.' };
    values.gap = gap;
  }
  if (patch.status !== undefined) {
    if (!['active', 'paused'].includes(patch.status)) return { error: 'Ungültiger Status.' };
    values.status = patch.status;
  }
  if (patch.appsAllowed !== undefined) values.appsAllowed = patch.appsAllowed === true;
  if (patch.private !== undefined) values.private = patch.private === true;
  if (patch.channelsAllowed !== undefined) values.channelsAllowed = patch.channelsAllowed === true;
  if (patch.guestsAllowed !== undefined) values.guestsAllowed = patch.guestsAllowed === true;
  for (const key of ['imagesAllowed', 'tipsAllowed', 'helpAllowed', 'joinAllowed', 'vaultAllowed', 'ringsAllowed']) if (patch[key] !== undefined) values[key] = patch[key] === true;
  if (patch.vaultPerDay !== undefined) {
    const v = Number(patch.vaultPerDay);
    if (!isInt(v) || v < VAULT_LIMITS[0] || v > VAULT_LIMITS[1]) return { error: `Geheime Nachrichten am Tag: ${VAULT_LIMITS[0]} bis ${VAULT_LIMITS[1]}.` };
    values.vaultPerDay = v;
  }
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name || name.length > 40) return { error: 'Der Name braucht 1 bis 40 Zeichen.' };
    values.name = name;
  }
  if (patch.tag !== undefined) {
    // Shown under the message on operator pagers: one line, characters of the pager font, no emojis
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
  if (patch.countdownLabel !== undefined || patch.countdownDate !== undefined) {
    const { values: cd, error } = validateCountdown(patch.countdownLabel, patch.countdownDate);
    if (error) return { error };
    Object.assign(values, cd);
  }
  if (patch.welcomeText !== undefined) {
    // Like a message: the circle's length limit, characters the pager can show, fits the display. Empty: none.
    if (String(patch.welcomeText ?? '').trim() === '') values.welcomeText = '';
    else {
      const { text, error } = checkText(patch.welcomeText, { maxLength: values.maxLength ?? maxLength });
      if (error) return { error: `Willkommensnachricht: ${error}` };
      values.welcomeText = text;
    }
  }
  return { values };
}

// Countdown: label (one line, characters of the pager font, no emojis, at most COUNTDOWN_LABEL_MAX)
// and date ("YYYY-MM-DD", from today up to COUNTDOWN_MAX_DAYS ahead). Both empty: none.
function validateCountdown(rawLabel, rawDate, now = new Date()) {
  const label = CircleLayout.normalize(String(rawLabel ?? '')).replace(/\n/g, ' ').trim();
  const date = String(rawDate ?? '').trim();
  if (!label && !date) return { values: { countdownLabel: '', countdownDate: '' } };
  if (!label || !date) return { error: 'Der Countdown braucht eine Bezeichnung und ein Datum.' };
  const emojis = new Set(CircleLayout.EMOJIS.map((e) => e.char));
  if (CircleLayout.length(label) > CircleLayout.COUNTDOWN_LABEL_MAX) return { error: `Die Bezeichnung hat höchstens ${CircleLayout.COUNTDOWN_LABEL_MAX} Zeichen.` };
  if (CircleLayout.unsupported(label, { admin: true }).length || [...label].some((ch) => emojis.has(ch))) {
    return { error: CircleLayout.letterHint(CircleLayout.unsupported(label)) || 'Die Bezeichnung darf nur Buchstaben, Ziffern und Satzzeichen enthalten, keine Emojis.' };
  }
  const days = CircleLayout.daysUntil(date, now);
  const [y, m, d] = date.split('-').map(Number);
  const real = days !== null && new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
  if (!real) return { error: 'Ungültiges Datum.' };
  if (days < 0) return { error: 'Das Datum liegt in der Vergangenheit.' };
  if (days > CircleLayout.COUNTDOWN_MAX_DAYS) return { error: `Höchstens ${CircleLayout.COUNTDOWN_MAX_DAYS} Tage im Voraus.` };
  return { values: { countdownLabel: label, countdownDate: date } };
}

// Saves only the given values (Merge), the rest keeps following the defaults.
// Returns { circle } or { error }. Throws on storage errors.
async function saveCircle(id, patch) {
  const circles = await table('Circles');
  const existing = await getOrNull(circles, 'circle', id);
  if (!existing && (id !== FIRST_CIRCLE || await isMigrated())) return { error: 'Diesen Circle gibt es nicht.' };
  const { values, error } = validate(patch ?? {}, { maxLength: fromRow(id, existing).maxLength });
  if (error) return { error };
  const entity = { partitionKey: 'circle', rowKey: id, ...values };
  if (!existing) entity.createdAt = new Date().toISOString();
  await circles.upsertEntity(entity, 'Merge');
  cache.delete(id);
  return { circle: await getCircle(id, { fresh: true }) };
}

// A new circle "c-<6 hex>" with name, tag and colour; rules from the app settings.
// Returns { circle } or { error }.
async function createCircle(patch) {
  if (patch?.name === undefined) return { error: 'Der Name braucht 1 bis 40 Zeichen.' };
  const { values, error } = validate(patch);
  if (error) return { error };
  const circles = await table('Circles');
  for (let i = 0; i < 5; i++) {
    const id = `c-${crypto.randomBytes(3).toString('hex')}`;
    if (await getOrNull(circles, 'circle', id)) continue;
    // Add-ons start off in a new circle (Patch 86): the operator allows them on the tab "Add-Ons"
    await circles.createEntity({ partitionKey: 'circle', rowKey: id, guestsAllowed: false, ...values, createdAt: new Date().toISOString() });
    return { circle: await getCircle(id, { fresh: true }) };
  }
  throw new Error('No free circle ID');
}

// Deletes the circle's row (the caller checks that it may go and clears what belongs to it)
async function deleteCircleRow(id) {
  try {
    await (await table('Circles')).deleteEntity('circle', id);
  } catch (err) {
    if (err.statusCode !== 404) throw err;
  }
  cache.delete(id);
}

// What makes the circle itself and survives "Circle zurücksetzen": name, tag and colour (set by
// the operator), paused or not, the welcome text, which add-ons are allowed and the moderator link (mod-token.js)
const IDENTITY = ['name', 'tag', 'color', 'status', 'private', 'welcomeText', 'channelsAllowed', 'guestsAllowed', 'imagesAllowed', 'tipsAllowed', 'helpAllowed', 'joinAllowed', 'vaultAllowed', 'vaultPerDay', 'ringsAllowed', 'createdAt', 'modTokenHash', 'modTokenAt', 'modSeenAt', 'modTipsSeen'];

// Rules, queue settings and the app switch back to the defaults (used by "Circle zurücksetzen").
// The identity stays, and so does the row: without it the circle would be gone.
async function resetCircle(id) {
  const circles = await table('Circles');
  const row = await getOrNull(circles, 'circle', id);
  const keep = Object.fromEntries(IDENTITY.filter((k) => row?.[k] !== undefined).map((k) => [k, row[k]]));
  if (row) await circles.upsertEntity({ partitionKey: 'circle', rowKey: id, ...keep }, 'Replace');
  cache.delete(id);
}

// Forgets every cached circle (tests; a fresh instance starts empty anyway)
const clearCache = () => { cache.clear(); migrated = false; };

module.exports = {
  FIRST_CIRCLE, FIRST_NAME, QUEUE_MODES, GAP_CHOICES, LIMITS, VAULT_LIMITS, clearCache, isMigrated, setMigrated,
  circleOf, getCircle, listCircles, saveCircle, resetCircle, validate, validateCountdown, createCircle, deleteCircleRow,
};
