// POST /api/invite   an invitation to moderate (lib/invites.js), from the moderator page
//   { invite }                 -> { circle: { name, color } }   what it is for, uses nothing up; { own: true }: a circle of their own
//   { invite, accept: true }   (own circle: also name, color)
//                              -> { key, circle }  the person's own access: https://<host>/api/mod#<key>,
//                              answered once. The invitation is used up.
//   401  used, expired, taken back or wrong (counts against the throttle per IP like wrong links)
const { app } = require('@azure/functions');
const { getCircle, createCircle } = require('../lib/circles');
const { getAddons } = require('../lib/addons');
const { readInvite, useInvite } = require('../lib/invites');
const { addModerator } = require('../lib/mod-token');
const throttle = require('../lib/throttle');

const NOT_VALID = { status: 401, jsonBody: { error: 'Diese Einladung gilt nicht mehr.' } };
// The circle of a new moderator (Patch 119). App and Home Assistant are allowed, so nobody needs a
// pager to start; tutorial and help come with it while they are on at all. The rest is up to the operator.
async function ownCircle({ name, color }) {
  const addons = await getAddons({ fresh: true });
  return createCircle({ name: name ?? '', color: color ?? '', appsAllowed: true, tipsAllowed: addons.tips, helpAllowed: addons.help });
}
const face = (c) => ({ name: c.name, color: c.color });

app.http('invite', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'invite',
  handler: async (request, context) => {
    if (await throttle.blocked('mod', request)) return { status: 429, jsonBody: { error: 'Zu viele Versuche. Bitte in einer Minute erneut probieren.' } };
    const body = await request.json().catch(() => ({}));
    const row = await readInvite(body.invite);
    const own = row?.circleId === '';
    const circle = row && !own ? await getCircle(row.circleId, { fresh: true }) : null;
    if (!own && !circle) {
      await throttle.fail('mod', request);
      return NOT_VALID;
    }
    if (body.accept !== true) return { jsonBody: own ? { own: true } : { circle: face(circle) } };

    const done = await useInvite(row, async () => {
      const made = own ? await ownCircle(body) : { circle };
      if (made.error) return made;
      const { id, secret } = await addModerator(made.circle.id, row.name);
      context.log(`Invitation ${row.rowKey} accepted: moderator ${id} of ${own ? 'the new circle ' : ''}${made.circle.id}`);
      return { circle: made.circle, secret };
    });
    if (!done) return NOT_VALID;
    if (done.error) return { status: 400, jsonBody: { error: done.error } };
    return { jsonBody: { key: `${done.circle.id}.${done.secret}`, circle: face(done.circle) } };
  },
});
