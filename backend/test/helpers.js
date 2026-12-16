// Shared setup for the backend tests (node --test). Require this first in every test file:
// it sets the environment before any module reads it, puts in-memory fakes in place of Table
// Storage and IoT Hub (lib/clients.js) and loads Azure Functions handlers without a host.
process.env.NODE_ENV = 'test';
process.env.IOTHUB_HOST = 'hub.test.azure-devices.net';
process.env.TABLE_ENDPOINT = 'https://tables.test';
process.env.QUIET_FROM ??= '22';
process.env.QUIET_UNTIL ??= '7';
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.TWIN_ONLY;
delete process.env.APPS_ALLOWED;

const path = require('node:path');
const { FakeTables } = require('./fakes/tables');
const { FakeIot } = require('./fakes/iot');

// ---------- Azure Functions without the host ----------
// app.http / app.timer only record the handlers, so a test can call them directly.
const handlers = new Map();
const functionsPath = require.resolve('@azure/functions');
require.cache[functionsPath] = {
  id: functionsPath, filename: functionsPath, loaded: true,
  exports: {
    app: {
      http: (name, options) => handlers.set(name, options.handler),
      timer: (name, options) => handlers.set(name, options.handler),
      setup: () => {},
    },
  },
};

const src = (p) => path.join(__dirname, '..', 'src', p);

// Loads function files (e.g. 'functions/claim.js') and returns their handlers by name
function loadFunctions(...files) {
  for (const f of files) require(src(f));
  return handlers;
}

// ---------- Fakes ----------
const clients = require(src('lib/clients'));
const circles = require(src('lib/circles'));
const messages = require(src('lib/messages'));
const addons = require(src('lib/addons'));

// Fresh, empty tables and IoT Hub for one test
function setup() {
  const tables = new FakeTables();
  const iot = new FakeIot();
  clients.setClientsForTests({ table: async (name) => tables.table(name), registry: iot.registry, iotClient: () => iot.client() });
  circles.clearCache();
  messages.clearCache();
  addons.clearCache();
  const t = (name) => tables.table(name);
  return {
    tables, iot, t,
    // A paired device: row in Devices (+ IoT Hub for pagers)
    addDevice(deviceId, { circleId, type = 'pager', connected = false, firmware, ...fields } = {}) {
      if (type === 'pager') iot.addDevice(deviceId, { connected, reported: firmware ? { firmware } : {} });
      return t('Devices').put({ partitionKey: 'device', rowKey: deviceId, type, ...(circleId ? { circleId } : {}), createdAt: new Date().toISOString(), ...fields });
    },
    // A message by row key, whatever its partition
    message(rowKey) { return t('Messages').all().find((m) => m.rowKey === rowKey); },
    addCircle(id, fields = {}) {
      return t('Circles').put({ partitionKey: 'circle', rowKey: id, name: id, createdAt: new Date().toISOString(), ...fields });
    },
    // A message (status queued unless given) in its circle's partition; legacy: in the old
    // partition "msg" from before Patch 72a. rowKey from the time.
    addMessage({ rowKey, from, circleId, text = 'Hallo', status = 'queued', createdAt, legacy = false, ...fields }) {
      const now = Date.now();
      return t('Messages').put({
        partitionKey: legacy ? 'msg' : (circleId || 'inner'), rowKey: rowKey ?? `${now}-${Math.random().toString(16).slice(2, 8)}`,
        from, ...(circleId ? { circleId } : {}), text, status, createdAt: createdAt ?? new Date(now).toISOString(), ...fields,
      });
    },
  };
}

// Context like the Functions host passes; collects what was logged
function context() {
  const ctx = { logs: [], warnings: [], errors: [] };
  ctx.log = (...a) => ctx.logs.push(a.join(' '));
  ctx.warn = (...a) => ctx.warnings.push(a.join(' '));
  ctx.error = (...a) => ctx.errors.push(a.join(' '));
  return ctx;
}

// HTTP request like the Functions host passes
function request({ method = 'POST', body, headers = {}, query = {} } = {}) {
  return {
    method,
    headers: new Headers(headers),
    query: new URLSearchParams(query),
    json: async () => (body === undefined ? Promise.reject(new Error('no body')) : JSON.parse(JSON.stringify(body))),
  };
}

module.exports = { setup, context, request, loadFunctions, src };
