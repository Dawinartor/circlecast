// Patch 89c: turning a pager's display in 90° steps from the send page
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendToken } = require(src('lib/rules'));
const handlers = loadFunctions('functions/send.js');

let env;
beforeEach(() => {
  env = setup();
  env.addCircle('c-ooc', { name: 'Only One Coffee' });
  env.addDevice('pager-a1', { circleId: 'c-ooc' });
  env.addDevice('app-x1', { type: 'app', circleId: 'c-ooc' });
});
const tokenOf = (id) => sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey);
const call = (name, body) => handlers.get(name)(request({ body: { device: 'pager-a1', token: tokenOf('pager-a1'), ...body } }), context());

test('rotation: 0, 90, 180 or 270 into the twin and Devices; the status shows it', async () => {
  assert.equal((await call('status', { details: true })).jsonBody.settings.rotation, 0, 'default');
  const res = await call('rotation', { degrees: 180 });
  assert.deepEqual(res.jsonBody, { ok: true, rotation: 180 });
  assert.equal(env.iot.desired('pager-a1').rotation, 180);
  assert.equal(env.t('Devices').get('device', 'pager-a1').rotation, 180);
  assert.equal((await call('status', { details: true })).jsonBody.settings.rotation, 180);
});

test('rotation: other angles refused, only pagers', async () => {
  for (const degrees of [45, 360, -90, 'x']) assert.equal((await call('rotation', { degrees })).status, 400, String(degrees));
  assert.equal(env.iot.desired('pager-a1').rotation, undefined);
  const app = await handlers.get('rotation')(request({ body: { degrees: 90 }, headers: { authorization: 'Bearer app-x1:' + 'x'.repeat(43) } }), context());
  assert.ok(app.status >= 400);
});
