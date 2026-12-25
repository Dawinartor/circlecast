// GET /api/device/image?id=<circleId>.<message>  The JPEG of a picture message (Patch 93).
//   pager     header "Authorization: Bearer <pagerId>:<send token>", the token every pager computes
//             from its key (the same as in its send QR)
//   app / ha  header "Authorization: Bearer <deviceId>:<token>" as for the other /api/device calls
// Only for devices of that circle or reading along in it, and only once the message went out;
// anything else is 404, so nobody learns what exists.
const { app } = require('@azure/functions');
const { authenticateDevice } = require('../lib/auth');
const { audienceCircles } = require('../lib/memberships');
const { getMessage } = require('../lib/messages');
const { parseRef, loadImage } = require('../lib/images');

const PAGER = /^Bearer (pager-[a-z0-9-]{1,40}):([A-Za-z0-9_-]{16})$/;

app.http('device-image', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'device/image',
  handler: async (request, context) => {
    const pager = String(request.headers.get('authorization') ?? '').match(PAGER);
    // authenticateDevice looks at the header first; a pager's token belongs in the body there
    const auth = pager
      ? await authenticateDevice({ headers: new Map() }, { device: pager[1], token: pager[2] }, context)
      : await authenticateDevice(request, {}, context);
    if (!auth) return { status: 401 };
    const ref = parseRef(request.query?.get?.('id'));
    if (!ref || !(await audienceCircles(auth.sender)).includes(ref.circleId)) return { status: 404 };
    const msg = await getMessage(ref.circleId, ref.rowKey);
    if (!msg?.image || msg.status !== 'sent') return { status: 404 };
    const bytes = await loadImage(ref.circleId, ref.rowKey);
    if (!bytes) return { status: 404 };
    context.log(`Picture ${ref.rowKey} (${bytes.length} bytes) for ${auth.deviceId}`);
    return {
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
      body: bytes,
    };
  },
});
