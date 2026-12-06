// Throttle for failed attempts (PIN on /api/claim, moderator link on /api/mod), per caller.
//
// Table Throttle, partition = kind ("claim" | "mod"), row "<UTC minute>-<IP hash>", field "fails".
// Per IP: MAX_PER_IP failures a minute, then 429 until the minute is over. So one person
// typing a wrong PIN no longer blocks pairing for everybody (before Patch 68 it was one
// counter for all). A global cap stays as a second line against many addresses at once.
// The IP is only kept as a short salted hash, never in plain text. The daily cleanup deletes
// rows whose minute is over (the row key starts with the minute).
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');

const MAX_PER_IP = 10;     // failed attempts per address and minute
const MAX_GLOBAL = 100;    // failed attempts per minute from all addresses together
const GLOBAL = 'all';

const minuteOf = (date = new Date()) => date.toISOString().slice(0, 16);   // e.g. 2026-12-05T18:05

// Caller's address: the last entry of X-Forwarded-For, without the port. The Azure front end
// appends the address it sees; everything before it the caller may have sent itself (a forged
// first entry would otherwise give every request a new address and dodge MAX_PER_IP).
// "1.2.3.4:5678" -> "1.2.3.4", "[2001:db8::1]:443" -> "2001:db8::1"
function clientIp(request) {
  const raw = String(request.headers?.get?.('x-forwarded-for') ?? '').split(',').pop().trim();
  if (!raw) return 'unknown';
  const v6 = raw.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (v6) return v6[1];
  const v4 = raw.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/);
  return v4 ? v4[1] : raw;
}

// Short hash of the address: enough to tell callers apart, useless to find out who it was.
// Salted with the Function App's name, so the hashes match nothing outside this table.
const SALT = process.env.WEBSITE_SITE_NAME || 'circlecast';
const ipKey = (request) => crypto.createHash('sha256').update(SALT + '|' + clientIp(request)).digest('hex').slice(0, 16);

const rowKeys = (request, minute) => [`${minute}-${ipKey(request)}`, `${minute}-${GLOBAL}`];

// true: too many failures from this caller (or overall) in the current minute
async function blocked(kind, request) {
  const throttle = await table('Throttle');
  const [mine, all] = rowKeys(request, minuteOf());
  const [a, b] = await Promise.all([getOrNull(throttle, kind, mine), getOrNull(throttle, kind, all)]);
  return (a?.fails ?? 0) >= MAX_PER_IP || (b?.fails ?? 0) >= MAX_GLOBAL;
}

// Counts a failure for this caller and overall; returns the caller's count this minute.
// Read-modify-write without ETag: under a burst it may count a little low, which only matters
// near the limit and the global cap catches the rest.
async function fail(kind, request) {
  const throttle = await table('Throttle');
  let mineCount = 0;
  for (const [i, rowKey] of rowKeys(request, minuteOf()).entries()) {
    const fails = ((await getOrNull(throttle, kind, rowKey))?.fails ?? 0) + 1;
    await throttle.upsertEntity({ partitionKey: kind, rowKey, fails }, 'Merge');
    if (i === 0) mineCount = fails;
  }
  return mineCount;
}

module.exports = { MAX_PER_IP, MAX_GLOBAL, clientIp, blocked, fail, minuteOf };
