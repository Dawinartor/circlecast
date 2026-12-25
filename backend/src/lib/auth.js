// Who is calling: a pager's send page or a device without hardware.
//   pager     { device, token } in the body: the send token from the pager's QR code (rules.js)
//   app / ha  header "Authorization: Bearer <deviceId>:<token>": the token from POST /api/claim,
//             stored only as SHA-256 hash in Devices (column tokenHash). Removing the device
//             deletes the row, so the token stops working at once.
//             Since Patch 92 also as header "Authorization: Bearer <pagerId>:<send token>", for
//             calls without a body (the send page's "Pager" tab: latest, picture, push)
//   guest     { device, token } in the body like a pager: the guest send link (lib/guests.js,
//             Patch 73), token only as SHA-256 hash, valid until expiresAt (at most 3 days)
// App and Home Assistant devices exist only in the Devices table, not in IoT Hub.
const crypto = require('node:crypto');
const { table, getOrNull } = require('./clients');
const { verifySender } = require('./rules');

const TOKEN_TYPES = ['app', 'ha'];
const TOKEN_ID = /^(app|ha)-[a-z0-9]{6,40}$/;
const GUEST_ID = /^guest-[0-9a-f]{6}$/;
const PAGER_HEADER = /^Bearer\s+(pager-[a-z0-9-]{1,40}):([A-Za-z0-9_-]{16})$/;
const SEEN_EVERY_MS = 10 * 60_000;   // lastSeen is written at most this often (Home Assistant polls every minute)

const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// { deviceId, token } from the Authorization header, or null
function bearer(request) {
  const header = request.headers?.get?.('authorization') || '';
  const m = header.match(/^Bearer\s+([a-z0-9-]{1,50}):([A-Za-z0-9_-]{20,100})$/);
  return m ? { deviceId: m[1], token: m[2] } : null;
}

// Devices row of an app or Home Assistant device with this token, or null
async function verifyTokenDevice(deviceId, token) {
  if (!TOKEN_ID.test(deviceId)) return null;
  const entry = await getOrNull(await table('Devices'), 'device', deviceId);
  if (!entry || !TOKEN_TYPES.includes(entry.type) || typeof entry.tokenHash !== 'string') return null;
  const expected = Buffer.from(entry.tokenHash, 'hex');
  const given = Buffer.from(hashToken(token), 'hex');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return entry;
}

// Devices row of a guest link with this token that hasn't expired yet, or null
// (wrong token, revoked = row deleted, or past expiresAt)
async function verifyGuest(deviceId, token, now = Date.now()) {
  if (typeof deviceId !== 'string' || typeof token !== 'string' || !GUEST_ID.test(deviceId)) return null;
  const entry = await getOrNull(await table('Devices'), 'device', deviceId);
  if (!entry || entry.type !== 'guest' || typeof entry.tokenHash !== 'string') return null;
  if (!(Date.parse(entry.expiresAt) > now)) return null;
  const expected = Buffer.from(entry.tokenHash, 'hex');
  const given = Buffer.from(hashToken(token), 'hex');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  entry.connected = null;
  return entry;
}

// Notes that an app or Home Assistant device was here (its "online" state). Never throws.
async function touch(entry, context) {
  if (Date.now() - (Date.parse(entry.lastSeen) || 0) < SEEN_EVERY_MS) return;
  try {
    const now = new Date().toISOString();
    await (await table('Devices')).updateEntity({ partitionKey: 'device', rowKey: entry.rowKey, lastSeen: now }, 'Merge');
    entry.lastSeen = now;
  } catch (err) {
    context?.warn?.(`lastSeen of ${entry.rowKey} not written: ${err.message}`);
  }
}

// The calling device: { deviceId, sender } (sender = its Devices row with "type" set), or null.
// body: the parsed JSON body (pagers send device and token there).
async function authenticateDevice(request, body = {}, context) {
  // A pager's send token in the header (16 characters, the app's tokens are longer)
  const pager = String(request.headers?.get?.('authorization') ?? '').match(PAGER_HEADER);
  if (pager) body = { device: pager[1], token: pager[2] };
  const auth = pager ? null : bearer(request);
  if (auth) {
    const entry = await verifyTokenDevice(auth.deviceId, auth.token);
    if (!entry) return null;
    entry.connected = null;   // no online state like IoT Hub's; lastSeen is it
    await touch(entry, context);
    return { deviceId: auth.deviceId, sender: entry };
  }
  if (GUEST_ID.test(String(body.device ?? ''))) {
    const guest = await verifyGuest(body.device, body.token);
    return guest ? { deviceId: body.device, sender: guest } : null;
  }
  const entry = await verifySender(body.device, body.token);
  if (!entry) return null;
  entry.type = entry.type || 'pager';
  return { deviceId: body.device, sender: entry };
}

module.exports = { TOKEN_TYPES, GUEST_ID, newToken, hashToken, bearer, verifyTokenDevice, verifyGuest, authenticateDevice };
