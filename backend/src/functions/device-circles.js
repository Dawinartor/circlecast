// A device in more than one circle, by itself (Patch 115; pages: Patch 116). Its home circle stays
// what it is: Devices.circleId. The others are rows in Memberships (lib/memberships.js).
//   POST /api/device/join          { pin }                 -> { circle: { name, tag, color }, write }
//                                  { pin, confirm: true }  joins the circle of the PIN; also { circles }
//   POST /api/device/leave-circle  { circleId }            -> { circles }; leaves it again (never the home circle)
// The PIN is the one a moderator makes under "Gerät hinzufügen"; the circle needs the add-on
// "join" (lib/addons.js). Signed in like POST /api/send: app by its token, pager by its send
// token. Home Assistant and guests not (yet). Wrong PINs count against the same throttle as /api/claim.
const { app } = require('@azure/functions');
const { authenticateDevice } = require('../lib/auth');
const { getCircle, listCircles, circleOf } = require('../lib/circles');
const { allMemberships, membershipOf, joinProblem, withMember, setMember, dropMember, CAN_WRITE } = require('../lib/memberships');
const { circlesOf } = require('../lib/my-circles');
const { openPin, usePin } = require('../lib/pins');
const { cancelWaiting } = require('../lib/devices');
const { deviceRows } = require('../lib/delivery');
const channelsLib = require('../lib/channels');
const iotBudget = require('../lib/iot-budget');
const throttle = require('../lib/throttle');
const { isFull, FULL } = require('../lib/circle-size');

const NOT_IN_CIRCLE = { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };
const refuse = (status, error) => ({ status, jsonBody: { error } });

// The calling pager or app, or { answer }
async function caller(request, body, context) {
  const auth = await authenticateDevice(request, body, context);
  if (!auth) return { answer: NOT_IN_CIRCLE };
  if (!CAN_WRITE.includes(auth.sender.type || 'pager')) return { answer: refuse(403, 'Das geht nur mit Pager und App.') };
  return { device: { ...auth.sender, rowKey: auth.deviceId } };
}

app.http('device-join', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'device/join',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { device, answer } = await caller(request, body, context);
    if (answer) return answer;
    if (await throttle.blocked('claim', request)) return refuse(429, 'Zu viele Versuche. Bitte in einer Minute erneut probieren.');

    const pin = await openPin(body.pin);
    const circle = pin ? await getCircle(pin.circleId, { fresh: true }) : null;
    if (!circle) {
      await throttle.fail('claim', request);
      return refuse(403, 'PIN ungültig oder abgelaufen.');
    }
    if (!circle.joinAllowed) return refuse(403, 'Diesem Circle kann man gerade nicht zusätzlich beitreten.');
    if (circle.status === 'paused') return refuse(403, 'Dieser Circle ist gerade pausiert.');
    if (device.type === 'app' && !circle.appsAllowed) return refuse(403, 'In diesem Circle ist die App nicht freigeschaltet.');
    const rows = await allMemberships({ fresh: true });
    const problem = joinProblem(device, circle, rows);
    if (problem) return refuse(400, problem);
    const devices = await deviceRows();
    if (pin.write && await isFull(circle.id, { devices, memberships: rows })) return refuse(400, FULL);   // only reading along still works
    if (await iotBudget.tooMuch({
      circles: await listCircles(), devices, grants: await channelsLib.allGrants(),
      before: rows, after: withMember(rows, device.rowKey, circle.id, pin.write),
    })) return refuse(400, 'Dieser Circle ist gerade voll. Bitte den Moderator fragen.');

    const found = { circle: { id: circle.id, name: circle.name, tag: circle.tag, color: circle.color }, write: pin.write };
    if (body.confirm !== true) return { jsonBody: found };   // first look: which circle is it?
    if (!(await usePin(pin, device))) return refuse(403, 'PIN wurde bereits verwendet.');
    await setMember(device, circle.id, pin.write);
    context.log(`${device.rowKey} joined ${circle.id} with a PIN (${pin.write ? 'reads and writes' : 'reads'})`);
    return { jsonBody: { ok: true, ...found, circles: await circlesOf(device, { fresh: true }) } };
  },
});

app.http('device-leave-circle', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'device/leave-circle',
  handler: async (request, context) => {
    const body = await request.json().catch(() => ({}));
    const { device, answer } = await caller(request, body, context);
    if (answer) return answer;
    const circleId = String(body.circleId ?? '');
    if (circleId === circleOf(device)) return refuse(400, 'Deinen Heimat-Circle kannst du hier nicht verlassen.');
    if (circleId === '*' || !membershipOf(device, circleId, await allMemberships({ fresh: true }))) return refuse(404, 'In diesem Circle bist du nicht mehr.');
    await dropMember(device.rowKey, circleId);
    const cancelled = await cancelWaiting(device.rowKey, [circleId]);
    context.log(`${device.rowKey} left ${circleId} (not its home), cancelled ${cancelled} waiting message(s)`);
    return { jsonBody: { ok: true, cancelled, circles: await circlesOf(device, { fresh: true }) } };
  },
});
