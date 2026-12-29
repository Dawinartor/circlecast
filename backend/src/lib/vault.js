// The vault (Patch 133, add-on "vault", lib/addons.js): secret messages. Everybody gets one, but as
// noise, until enough of the circle plugged their cable into the right socket (played on the phone).
//
// A secret message is a normal message with vault: true and the text "Geheime Nachricht": queue, gap,
// quiet hours and the moderator's actions are the same as for any other, and nothing that reads the
// table Messages can give the text away. The text and the game are in the table Vaults: PK = circle,
// RK = the message's row key
//   sender, text      the text is put into the message once the vault is cracked, and gone once it is lost
//   state             waiting (in the queue) | open | cracked | lost
//   players           JSON [{ id, at, color }], one per cable: who has it, place and colour on the ring
//   order             JSON [socket per cable], from 1
//   theme, variation, riddles   JSON [{ q, a }], one per socket (lib/riddles.js)
//   tries             JSON [{ seat, socket }], every "Strom an" in order. The rest follows from it (game)
//   openedAt, until, doneAt, createdAt
//
// The rules: as many cables and sockets as players (2 to 8), each plugs exactly one. The first half
// that plays has half as many fuses as there are cables, everybody after that one. Two thirds of the
// cables open the message for all; it is lost once that can't be reached any more, or after 24 hours.
const crypto = require('node:crypto');
const { odata } = require('@azure/data-tables');
const { table, getOrNull, deleteWhere } = require('./clients');
const { CAN_WRITE, writingIn } = require('./memberships');
const { getMessage } = require('./messages');
const { riddlesOf, themes } = require('./riddles');
const { pagerContent } = require('./images');
const CircleLayout = require('../web/shared/circle-layout');

const LABEL = 'Geheime Nachricht';   // the text of a secret message, for lists, notifications and old pages
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const PLAY_MS = 24 * 60 * 60_000;    // from the moment it appears
const NOISE = 'XK7RQ4ZTWN9HVB3MJ5';
// Cable colours, as many as there are players at most
const COLORS = ['#EF9F27', '#00B6E7', '#FF699C', '#EFEFEF', '#94B200', '#B58AFF', '#F2553D', '#2FC7A0'];

// ---------- Rules ----------
const need = (n) => Math.ceil((2 * n) / 3);         // right cables that open it
const fatal = (n) => n - need(n) + 1;               // burnt cables that lose it
const half = (n) => Math.floor(n / 2);
const fusesFor = (n, started) => (started < half(n) ? half(n) : 1);   // started: how many played before

const list = (raw) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; } };

// Where the game stands: { n, need, fatal, order, players, seats: [{ tried, ok, burnt, fuses }], right, burnt, started }
// fuses: how many are left; for a seat that has not played how many it would get now
function game(row) {
  const players = list(row.players);
  const order = list(row.order);
  const n = players.length;
  const seats = players.map(() => ({ tried: [], ok: false, burnt: false, fuses: 0 }));
  let started = 0;
  for (const t of list(row.tries)) {
    const s = seats[t.seat];
    if (!s || s.ok || s.burnt) continue;
    if (!s.tried.length) s.fuses = fusesFor(n, started++);
    s.tried.push(t.socket);
    if (t.socket === order[t.seat]) s.ok = true;
    else if (--s.fuses === 0) s.burnt = true;
  }
  for (const s of seats) if (!s.tried.length) s.fuses = fusesFor(n, started);
  return {
    n, need: need(n), fatal: fatal(n), order, players, seats, started,
    right: seats.filter((s) => s.ok).length, burnt: seats.filter((s) => s.burnt).length,
  };
}

// ---------- The text ----------
const isSpace = (ch) => ch === ' ' || ch === '\n';

// The text with a letter of noise for each one that is not readable. The characters that are no space
// belong to the seats in turn (the i-th to seat i % n), readable(seat) says whose may be read. The
// noise depends on the message only, so it stays the same while cables are plugged.
function noise(text, key, n, readable = () => false) {
  const bytes = crypto.createHash('sha256').update(String(key)).digest();
  let i = 0;
  return [...text].map((ch) => {
    if (isSpace(ch)) return ch;
    const at = i++;
    return readable(at % n) ? ch : NOISE[(bytes[at % bytes.length] + at * 7) % NOISE.length];
  }).join('');
}

// What everybody may read right now
function readableText(row, g = game(row)) {
  if (row.state === 'cracked') return row.text;
  return noise(row.text, row.rowKey, g.n, (seat) => row.state === 'open' && g.seats[seat].ok);
}

// For pagers and the round display of the pages: { state, seats: "2:00B6E7:1,4:FF699C:0" } with place,
// colour and 0 open, 1 right, 2 burnt for every cable, in the order the letters belong to them
function vaultView(row, g = game(row)) {
  const code = (s) => (s.ok ? 1 : s.burnt ? 2 : 0);
  return { state: row.state === 'waiting' ? 'open' : row.state, seats: g.players.map((p, i) => `${p.at}:${p.color.slice(1)}:${code(g.seats[i])}`).join(',') };
}

// ---------- Places and colours ----------
// Spread over the edge of the display: place 0 to 11, clockwise from the logo's amber dot at the top left
const spread = (n) => Array.from({ length: n }, (_, i) => ({ at: Math.round((i * 12) / n) % 12, color: COLORS[i] }));

// Who plays in the circle and with which cables: { ids, seats: [{ at, color }] } or null when it has too
// few or too many. Whose cable is whose is drawn anew for every message, so nobody can tell who wrote it.
// from: who sends it. An operator pager writes with its key wherever it wants (lib/send-targets.js) and
// only plays in another circle when it sent the message itself (Patch 144)
function cables(circle, devices, memberships, from) {
  const ids = writingIn(circle.id, devices, memberships).filter((d) => CAN_WRITE.includes(d.type || 'pager')).map((d) => d.rowKey);
  if (!ids.includes(from) && devices.some((d) => d.rowKey === from && d.operator === true && CAN_WRITE.includes(d.type || 'pager'))) ids.push(from);
  return ids.length < MIN_PLAYERS || ids.length > MAX_PLAYERS ? null : { ids, seats: spread(ids.length) };
}

function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Sending ----------
// Checks what the sender chose and builds the row without its keys: { row } or { error, status }.
// secret: { theme, variation, order: 'random' | [socket per cable] } (cables: as the status gave them)
function buildVault({ circle, text, secret, from, devices, memberships }) {
  const c = cables(circle, devices, memberships, from);
  if (!c) return { status: 409, error: `Für geheime Nachrichten braucht der Circle ${MIN_PLAYERS} bis ${MAX_PLAYERS} Geräte, die schreiben dürfen.` };
  const n = c.ids.length;
  const riddles = riddlesOf(secret?.theme, secret?.variation, n);
  if (!riddles) return { status: 400, error: 'Dieses Rätsel gibt es nicht.' };
  const sockets = Array.from({ length: n }, (_, i) => i + 1);
  let order = secret.order;
  if (order === 'random') order = shuffle(sockets);
  else if (!Array.isArray(order) || order.some((s) => !Number.isInteger(s))) return { status: 400, error: 'Bitte die Kabel stecken oder „Zufällig“ wählen.' };
  else if (order.length !== n) return { status: 409, error: 'Im Circle hat sich etwas geändert. Bitte die Kabel nochmal stecken.' };
  else if (new Set(order).size !== n || order.some((s) => !sockets.includes(s))) return { status: 400, error: 'Bitte die Kabel stecken oder „Zufällig“ wählen.' };
  if (!CircleLayout.fits(noise(text, '', n))) return { status: 400, error: 'Die Nachricht passt so nicht aufs Display. Bitte kürzer fassen oder weniger Zeilen.' };
  const ids = shuffle(c.ids);
  return {
    row: {
      sender: from, text, state: 'waiting', theme: secret.theme, variation: secret.variation,
      players: JSON.stringify(c.seats.map((s, i) => ({ id: ids[i], ...s }))),
      order: JSON.stringify(order), riddles: JSON.stringify(riddles), tries: '[]',
    },
  };
}

// Before its message is created, so the timer never finds a message without its vault
async function saveVault(circleId, rowKey, row) {
  await (await table('Vaults')).createEntity({ partitionKey: circleId, rowKey, ...row, createdAt: new Date().toISOString() });
}

// ---------- Reading and changing ----------
const getVault = async (circleId, rowKey) => getOrNull(await table('Vaults'), circleId, rowKey);

async function patchVault(row, patch) {
  await (await table('Vaults')).updateEntity({ partitionKey: row.partitionKey, rowKey: row.rowKey, ...patch }, 'Merge', { etag: row.etag });
}

// Its message goes out now: the 24 hours start. A second try after a failed delivery keeps nothing of the first
async function openVault(circleId, rowKey, now = Date.now()) {
  const row = await getVault(circleId, rowKey);
  if (!row || !['waiting', 'open'].includes(row.state)) return;
  await patchVault(row, { state: 'open', openedAt: new Date(now).toISOString(), until: new Date(now + PLAY_MS).toISOString() });
}

// What a pager gets of a message right now, whatever kind it is: text, a picture's reference or the vault
async function contentOf(msg, circleId) {
  if (!msg.vault) return pagerContent(msg, circleId);
  const row = await getVault(circleId, msg.rowKey);
  if (!row) return { text: msg.text };   // over and cleaned up: the label, or the text once it was cracked
  const g = game(row);
  return { text: readableText(row, g), vault: vaultView(row, g) };
}

const isOver = (row, now = Date.now()) => row.state !== 'open' || !(Date.parse(row.until) > now);

// The vaults of a circle that appeared in the last 24 hours, newest first
async function vaultsOf(circleId, now = Date.now()) {
  const rows = [];
  const filter = odata`PartitionKey eq ${circleId} and until gt ${new Date(now).toISOString()}`;
  for await (const r of (await table('Vaults')).listEntities({ queryOptions: { filter } })) if (r.state !== 'waiting') rows.push(r);
  return rows.sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));
}

// Open ones whose 24 hours are over, in every circle (dispatch loses them)
async function expiredVaults(now = Date.now()) {
  const rows = [];
  const filter = odata`state eq 'open' and until le ${new Date(now).toISOString()}`;
  for await (const r of (await table('Vaults')).listEntities({ queryOptions: { filter } })) rows.push(r);
  return rows;
}

const hasCable = (row, deviceId) => list(row.players).some((p) => p.id === deviceId);

// Does this device still have to plug its cable?
function isMissing(row, deviceId, g = game(row)) {
  const seat = g.players.findIndex((p) => p.id === deviceId);
  return row.state === 'open' && seat >= 0 && !g.seats[seat].ok && !g.seats[seat].burnt;
}

// What a device sees of a vault. Never in it while the game runs: the text, the order, the solutions,
// who has which cable and what others tried in vain. why: the reason if it has no cable (Patch 144):
// reads (only reads along) | operator (an operator pager, somebody else sent it) | late (may write since then)
function itemFor(row, deviceId, why = 'late') {
  const g = game(row);
  const over = row.state !== 'open';
  const riddles = list(row.riddles);
  const seat = g.players.findIndex((p) => p.id === deviceId);
  const mine = seat >= 0 ? g.seats[seat] : null;
  return {
    id: row.rowKey, circleId: row.partitionKey, state: row.state, text: readableText(row, g), at: row.openedAt, until: row.until,
    own: row.sender === deviceId, need: g.need, fatal: g.fatal, right: g.right, burnt: g.burnt,
    theme: themes().find((t) => t.id === row.theme)?.name ?? '',
    seats: g.players.map((p, i) => ({
      at: p.at, color: p.color, state: g.seats[i].ok ? 'right' : g.seats[i].burnt ? 'burnt' : 'open',
      socket: g.seats[i].ok ? g.order[i] : null, ...(over ? { solution: g.order[i] } : {}),
    })),
    ...(mine ? {} : { why }),
    me: mine && {
      seat, fuses: mine.fuses, tried: mine.tried.filter((s) => s !== g.order[seat]).map((s) => ({ socket: s, hint: g.order[seat] > s ? 'right' : 'left' })),
      riddle: riddles[g.order[seat] - 1]?.q ?? '', ...(over ? { solution: { socket: g.order[seat], text: riddles[g.order[seat] - 1]?.a ?? '' } } : {}),
    },
  };
}

// A device plugs its cable into a socket and turns the power on. ETag: two at the same time both count.
// Returns { row, outcome: 'right' | 'wrong' | 'burnt' } or { error, status, row? } (nothing used up then)
async function plug(circleId, rowKey, deviceId, socket, now = Date.now()) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await getVault(circleId, rowKey);
    if (!row || row.state === 'waiting') return { status: 404, error: 'Diese Nachricht gibt es nicht mehr.' };
    if (isOver(row, now)) return { status: 409, error: 'Dieses Spiel ist schon vorbei.', row };
    const g = game(row);
    const seat = g.players.findIndex((p) => p.id === deviceId);
    if (seat < 0) return { status: 403, error: 'Bei dieser Nachricht hast du kein Kabel.' };
    const s = g.seats[seat];
    if (s.ok || s.burnt) return { status: 409, error: s.ok ? 'Dein Kabel steckt schon.' : 'Dein Kabel ist durchgebrannt.', row };
    if (!Number.isInteger(socket) || socket < 1 || socket > g.n) return { status: 400, error: 'Bitte eine Buchse wählen.', row };
    if (s.tried.includes(socket)) return { status: 409, error: 'Hier hattest du schon einen Kurzschluss.', row };
    if (g.seats.some((x, i) => x.ok && g.order[i] === socket)) return { status: 409, error: 'In dieser Buchse steckt schon ein Kabel.', row };

    const next = { ...row, tries: JSON.stringify([...list(row.tries), { seat, socket }]) };
    const after = game(next);
    if (after.right >= after.need) next.state = 'cracked';
    else if (after.burnt >= after.fatal) next.state = 'lost';
    const patch = { tries: next.tries, ...ending(row, next.state, now) };
    try {
      await patchVault(row, patch);
    } catch (err) {
      if (err.statusCode === 412) continue;   // somebody else was faster: look again
      throw err;
    }
    return { row: { ...next, ...patch }, outcome: after.seats[seat].ok ? 'right' : after.seats[seat].burnt ? 'burnt' : 'wrong' };
  }
  return { status: 503, error: 'Gerade stecken viele gleichzeitig. Bitte nochmal versuchen.' };
}

// Fields when a game ends. A lost text is gone for good, only its noise stays
function ending(row, state, now) {
  if (state === 'open') return {};
  return { state, doneAt: new Date(now).toISOString(), ...(state === 'lost' ? { text: noise(row.text, row.rowKey, list(row.players).length) } : {}) };
}

// The 24 hours are over: lost. Returns the row as it is then, or null (somebody just plugged)
async function expire(row, now = Date.now()) {
  const patch = ending(row, 'lost', now);
  try {
    await patchVault(row, patch);
  } catch (err) {
    if (err.statusCode === 412 || err.statusCode === 404) return null;
    throw err;
  }
  return { ...row, ...patch };
}

// Daily cleanup: a day after its 24 hours, or when its message is gone or was cancelled. Returns how many.
async function deleteOldVaults(now = Date.now()) {
  const vaults = await table('Vaults');
  const rows = [];
  for await (const r of vaults.listEntities({ queryOptions: { select: ['PartitionKey', 'RowKey', 'createdAt', 'until'] } })) rows.push(r);
  let deleted = 0;
  for (const r of rows) {
    if (now - Date.parse(r.createdAt) < 60 * 60_000) continue;   // its message may just be on its way
    if (!(r.until && Date.parse(r.until) + PLAY_MS < now)) {
      const msg = await getMessage(r.partitionKey, r.rowKey);
      if (msg && msg.status !== 'cancelled') continue;
    }
    await vaults.deleteEntity(r.partitionKey, r.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
    deleted++;
  }
  return deleted;
}

const deleteCircleVaults = (circleId) => deleteWhere('Vaults', odata`PartitionKey eq ${circleId}`);

module.exports = {
  LABEL, MIN_PLAYERS, MAX_PLAYERS, PLAY_MS, COLORS,
  need, fatal, fusesFor, game, noise, readableText, vaultView, cables, buildVault, saveVault, getVault, openVault, contentOf,
  vaultsOf, expiredVaults, hasCable, isMissing, itemFor, plug, expire, deleteOldVaults, deleteCircleVaults,
};
