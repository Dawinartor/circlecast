// POST /api/invite   an invitation to moderate (lib/invites.js), from the moderator page
//   { invite }                 -> { circle: { name, color } }   what it is for, uses nothing up
//   { invite, accept: true }   -> { key, circle }  the person's own access: https://<host>/api/mod#<key>,
//                              answered once. The invitation is used up.
//   401  used, expired, taken back or wrong (counts against the throttle per IP like wrong links)
const { app } = require('@azure/functions');
const { getCircle } = require('../lib/circles');
const { readInvite, useInvite } = require('../lib/invites');
const { addModerator } = require('../lib/mod-token');
const throttle = require('../lib/throttle');

const NOT_VALID = { status: 401, jsonBody: { error: 'Diese Einladung gilt nicht mehr.' } };
const face = (c) => ({ name: c.name, color: c.color });

app.http('invite', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'invite',
  handler: async (request, context) => {
    if (await throttle.blocked('mod', request)) return { status: 429, jsonBody: { error: 'Zu viele Versuche. Bitte in einer Minute erneut probieren.' } };
    const body = await request.json().catch(() => ({}));
    const row = await readInvite(body.invite);
    const circle = row ? await getCircle(row.circleId, { fresh: true }) : null;
    if (!row || !circle) {
      await throttle.fail('mod', request);
      return NOT_VALID;
    }
    if (body.accept !== true) return { jsonBody: { circle: face(circle) } };

    const done = await useInvite(row, async () => {
      const { id, secret } = await addModerator(circle.id, row.name);
      context.log(`Invitation ${row.rowKey} accepted: moderator ${id} of ${circle.id}`);
      return { circle, secret };
    });
    if (!done) return NOT_VALID;
    return { jsonBody: { key: `${done.circle.id}.${done.secret}`, circle: face(done.circle) } };
  },
});
