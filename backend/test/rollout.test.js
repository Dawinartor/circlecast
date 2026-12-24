// Patch 89d: "Update verteilen" also to single pagers (e.g. a test pager before everyone)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// A release of its own in a temporary folder (lib/firmware.js FIRMWARE_DIR, read when it is
// loaded), never the real one
const DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cc-fw-'));
process.env.FIRMWARE_DIR = DIR;
const handlers = loadFunctions('functions/manage.js');
before(() => {
  fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify({ version: 'v0.8.1', builds: { esp32c3: { file: 'x.bin', size: 1, sha256: 'a', sig: 'b' } } }));
});
after(() => { delete process.env.FIRMWARE_DIR; fs.rmSync(DIR, { recursive: true, force: true }); });

const call = (body) => handlers.get('manage-rollout')({ ...request({ body }), url: 'https://cc.test/api/x' }, context());
let env;
beforeEach(() => {
  env = setup();
  for (const id of ['pager-a1', 'pager-b2']) {
    env.addDevice(id, { connected: true });
    env.iot.twins.get(id).reported = { firmware: 'v0.8.0', chip: 'esp32c3', channel: 'official' };
  }
});
const offered = (id) => env.iot.desired(id).ota?.version;

test('rollout to one pager only; the others keep what they have', async () => {
  const res = await call({ deviceIds: ['pager-a1'] });
  assert.equal(res.jsonBody.started, 1);
  assert.equal(offered('pager-a1'), 'v0.8.1');
  assert.equal(offered('pager-b2'), undefined);
});

test('rollout without deviceIds still goes to every official pager; an empty list is refused', async () => {
  assert.equal((await call({ deviceIds: [] })).status, 400);
  const res = await call({});
  assert.equal(res.jsonBody.started, 2);
  assert.equal(offered('pager-b2'), 'v0.8.1');
});
