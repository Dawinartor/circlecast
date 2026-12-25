// Pictures in the circle (Patch 93, add-on "images", lib/addons.js).
//
// A picture is a normal message with image: true and the text "Bild": queue, gap, quiet hours, daily
// limit, priority and the moderator's actions are the same as for text. The JPEG itself is in the
// table Images: PK = circle, RK = the message's row key, data (at most 30 KB; a table field takes
// 64 KB, so no blob container), createdAt. It lives as long as its message (deleteOrphans, daily).
//
// Pagers, apps and Home Assistant get a reference "<circleId>.<rowKey>" with the message and fetch
// the picture themselves: GET /api/device/image?id= (functions/image.js). Pagers from firmware
// v0.9.0 on show it; older ones ignore "image" and show the text OLD_FIRMWARE.
//
// The browser crops the photo to the CircleCast format (web/shared/image-crop.js): 240 x 240,
// baseline JPEG, no metadata. Anything else is refused here.
const { table, getOrNull } = require('./clients');
const { getMessage } = require('./messages');
const { SIZE, MAX_BYTES, readJpeg } = require('../web/shared/image-crop');

const LABEL = 'Bild';                                      // the text of a picture message, for lists
const PUSH_TEXT = 'Neues Bild';                            // in the app's notification
const OLD_FIRMWARE = 'Neues Bild. Dein Pager braucht ein Update.';
const FIRMWARE_FROM = '0.9.0';
const REF = /^([a-z0-9-]{1,40})\.(\d{10,16}-[0-9a-f]{6})$/;
const WRONG = 'Das Bild hat nicht das richtige Format (240 × 240 Pixel, JPEG, höchstens 30 KB).';

const imageRef = (circleId, rowKey) => `${circleId}.${rowKey}`;
function parseRef(ref) {
  const m = String(ref ?? '').match(REF);
  return m ? { circleId: m[1], rowKey: m[2] } : null;
}

// Why bytes are not in the CircleCast format, or null (for the log)
function wrongFormat(bytes) {
  if (bytes.length > MAX_BYTES) return `${bytes.length} bytes, at most ${MAX_BYTES}`;
  const jpeg = readJpeg(bytes);
  if (!jpeg) return 'no JPEG';
  if (jpeg.width !== SIZE || jpeg.height !== SIZE) return `${jpeg.width} x ${jpeg.height} pixels, not ${SIZE} x ${SIZE}`;
  if (jpeg.metadata) return 'with metadata';   // may hold the place it was taken
  return jpeg.progressive ? 'progressive JPEG' : null;
}

// The base64 picture of a request body: { bytes } or { error } (German, for the page)
function readImage(raw) {
  const max = Math.ceil(MAX_BYTES / 3) * 4;
  if (typeof raw !== 'string' || !raw || raw.length > max || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return { error: WRONG };
  const bytes = Buffer.from(raw, 'base64');
  return wrongFormat(bytes) ? { error: WRONG } : { bytes };
}

// Before its message is created, so the timer never finds a message without its picture
async function saveImage(circleId, rowKey, bytes) {
  await (await table('Images')).createEntity({ partitionKey: circleId, rowKey, data: new Uint8Array(bytes), createdAt: new Date().toISOString() });
}

// The JPEG as Buffer, or null
async function loadImage(circleId, rowKey) {
  const row = await getOrNull(await table('Images'), circleId, rowKey);
  return row?.data ? Buffer.from(row.data) : null;
}

// What a pager gets of a message: { text } or, for a picture, { text for old firmware, image }
const pagerContent = (msg, circleId) => (msg.image ? { text: OLD_FIRMWARE, image: imageRef(circleId, msg.rowKey) } : { text: msg.text });
// ... and the app or Home Assistant
const appContent = (msg, circleId) => (msg.image ? { text: LABEL, image: imageRef(circleId, msg.rowKey) } : { text: msg.text });

// Daily cleanup: pictures whose message is gone or was cancelled. Returns how many.
async function deleteOrphans() {
  const images = await table('Images');
  const keys = [];
  for await (const r of images.listEntities({ queryOptions: { select: ['PartitionKey', 'RowKey', 'createdAt'] } })) keys.push(r);
  let deleted = 0;
  for (const r of keys) {
    if (Date.now() - Date.parse(r.createdAt) < 60 * 60_000) continue;   // its message may just be on its way
    const msg = await getMessage(r.partitionKey, r.rowKey);
    if (msg && msg.status !== 'cancelled') continue;
    await images.deleteEntity(r.partitionKey, r.rowKey).catch((err) => { if (err.statusCode !== 404) throw err; });
    deleted++;
  }
  return deleted;
}

module.exports = {
  LABEL, PUSH_TEXT, OLD_FIRMWARE, FIRMWARE_FROM, imageRef, parseRef, wrongFormat, readImage, saveImage, loadImage, pagerContent, appContent, deleteOrphans,
};
