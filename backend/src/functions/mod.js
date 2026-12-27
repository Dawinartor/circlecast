// Moderator access: the same circle actions as the admin page, for one circle only.
//   GET  /api/mod            the moderator page (web/circle.html); it reads the link from "#"
//   POST /api/mod/{action}   header "x-circle-token: <circleId>.<secret>" (from the moderator link
//                            https://<host>/api/mod#<circleId>.<secret>, see lib/mod-token.js)
// Actions (lib/circle-admin.js): overview, cancel, send-now, broadcast, instant, queue-settings,
// move, park, unpark, reset-limit, remove, reset, pairing, pairing-status, circle-save, guest-revoke, writer-revoke, member-set, member-remove, pairing-kind, image,
// countdown, channel-set. Only here: tips-seen { ids } (tips the moderator need not see again, Patch 112).
// All POST, also the overview, so the token never has to go into a URL.
//   401  link wrong, renewed or removed       (counts against the throttle per IP, lib/throttle.js)
//   423  the operator paused the circle
//   429  too many wrong links from this address in this minute
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');
const { ACTIONS } = require('../lib/circle-admin');
const { getCircle } = require('../lib/circles');
const { markModSeen } = require('../lib/tips');
const { verifyModToken, touchModerator } = require('../lib/mod-token');
const throttle = require('../lib/throttle');
const { htmlHeaders } = require('../lib/security');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'web', 'circle.html'), 'utf8');
const PAGE_HEADERS = htmlHeaders(PAGE, { blobImages: true });

const MOD_ACTIONS = {
  ...ACTIONS,
  'tips-seen': async ({ circle, moderator, body }) => (await markModSeen(circle, moderator, body.ids) ? { jsonBody: { ok: true } } : { status: 400, jsonBody: { error: 'Diese Tipps gibt es nicht.' } }),
};

// Static page without data: everything comes from POST /api/mod/overview with the token
app.http('mod-page', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'mod',
  handler: async () => ({ headers: PAGE_HEADERS, body: PAGE }),
});

const NOT_VALID = { status: 401, jsonBody: { error: 'Dieser Moderator-Link gilt nicht (mehr). Bitte beim Betreiber einen neuen holen.' } };
const TOO_MANY = { status: 429, jsonBody: { error: 'Zu viele Versuche. Bitte in einer Minute erneut probieren.' } };

app.http('mod', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'mod/{action}',
  handler: async (request, context) => {
    const handler = Object.hasOwn(MOD_ACTIONS, request.params.action) ? MOD_ACTIONS[request.params.action] : null;
    if (!handler) return { status: 404, jsonBody: { error: 'Unbekannte Aktion.' } };
    if (await throttle.blocked('mod', request)) return TOO_MANY;

    const access = await verifyModToken(request.headers.get('x-circle-token'));
    if (!access) {
      const fails = await throttle.fail('mod', request);
      context.warn(`Invalid moderator link (${fails} from this address this minute)`);
      return NOT_VALID;
    }
    const circle = await getCircle(access.circleId, { fresh: true });
    if (!circle) return NOT_VALID;
    if (circle.status === 'paused') return { status: 423, jsonBody: { error: 'Dieser Circle ist pausiert.' } };

    await touchModerator(circle.id, access.moderator, context);

    // The circle comes from the link only; a circleId in the body is ignored
    const body = await request.json().catch(() => ({}));
    delete body.circleId;
    return handler({ circle, body, query: null, request, context, role: 'moderator', moderator: access.moderator });
  },
});
