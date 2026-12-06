// In-memory stand-in for the IoT Hub parts CircleCast uses:
//   registry  list, get, create, delete, updateTwin, createQuery (projection queries, see lib/twins.js)
//   client    open, close, send (cloud-to-device), invokeDeviceMethod (remote reset)
const crypto = require('node:crypto');

class IotError extends Error {
  constructor(name, message) {
    super(message ?? name);
    this.name = name;
  }
}

// "a.b.c" of an object, undefined if missing
const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

// Merges a desired/reported patch like IoT Hub: null removes a property
function mergePatch(target, patch) {
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === null) delete target[k];
    else if (typeof v === 'object' && !Array.isArray(v)) target[k] = mergePatch(typeof target[k] === 'object' && target[k] ? target[k] : {}, v);
    else target[k] = v;
  }
  return target;
}

class FakeIot {
  constructor() {
    this.devices = new Map();   // deviceId -> { deviceId, status, connectionState, authentication }
    this.twins = new Map();     // deviceId -> { desired, reported }
    this.sent = [];             // cloud-to-device: { deviceId, payload, expiryTimeUtc }
    this.twinUpdates = [];      // { deviceId, patch }
    this.methods = [];          // direct methods: { deviceId, methodName }
    this.failSend = new Set();  // device IDs whose C2D send fails
    this.failTwin = new Set();  // device IDs whose twin update fails
    this.queries = [];          // SQL of every twin query
    this.registry = this.makeRegistry();
  }

  // Adds a device as if it had paired. connected: online now. reported: twin reported properties.
  addDevice(deviceId, { connected = false, status = 'enabled', reported = {} } = {}) {
    const primaryKey = crypto.randomBytes(32).toString('base64');
    this.devices.set(deviceId, {
      deviceId, status, connectionState: connected ? 'Connected' : 'Disconnected',
      authentication: { symmetricKey: { primaryKey } },
    });
    this.twins.set(deviceId, { desired: {}, reported: { ...reported } });
    return this.devices.get(deviceId);
  }

  desired(deviceId) { return this.twins.get(deviceId)?.desired; }
  sentTo(deviceId) { return this.sent.filter((s) => s.deviceId === deviceId).map((s) => JSON.parse(s.payload)); }

  makeRegistry() {
    const iot = this;
    const notFound = (id) => new IotError('DeviceNotFoundError', `Device ${id} not found`);
    return {
      async list() { return { responseBody: [...iot.devices.values()].map((d) => ({ ...d })) }; },
      async get(deviceId) {
        const d = iot.devices.get(deviceId);
        if (!d) throw notFound(deviceId);
        return { responseBody: JSON.parse(JSON.stringify(d)) };
      },
      async create({ deviceId, status = 'enabled' }) {
        if (iot.devices.has(deviceId)) throw new IotError('DeviceAlreadyExistsError');
        iot.addDevice(deviceId, { status });
        return this.get(deviceId);
      },
      async delete(deviceId) {
        if (!iot.devices.delete(deviceId)) throw notFound(deviceId);
        iot.twins.delete(deviceId);
      },
      async updateTwin(deviceId, patch) {
        if (!iot.devices.has(deviceId)) throw notFound(deviceId);
        if (iot.failTwin.has(deviceId)) throw new Error('twin update failed');
        iot.twinUpdates.push({ deviceId, patch: JSON.parse(JSON.stringify(patch)) });
        mergePatch(iot.twins.get(deviceId).desired, patch?.properties?.desired);
        return { responseBody: iot.twins.get(deviceId) };
      },
      // Projection queries: "SELECT deviceId, properties.reported.x AS y, ... FROM devices" (WHERE ignored)
      createQuery(sql) {
        iot.queries.push(sql);
        const select = sql.match(/SELECT\s+(.*?)\s+FROM/i)[1].split(',').map((s) => s.trim());
        const rows = [...iot.devices.keys()].map((deviceId) => {
          const doc = { deviceId, properties: iot.twins.get(deviceId) };
          const row = {};
          for (const item of select) {
            const [path, alias] = item.split(/\s+AS\s+/i);
            const value = pick(doc, path);
            if (value !== undefined) row[alias ?? path] = value;
          }
          return row;
        });
        let done = false;
        return {
          get hasMoreResults() { return !done; },
          async next() { done = true; return { result: rows }; },
        };
      },
    };
  }

  client() {
    const iot = this;
    return {
      async open() {},
      async close() {},
      async send(deviceId, message) {
        if (!iot.devices.has(deviceId)) throw new IotError('DeviceNotFoundError');
        if (iot.failSend.has(deviceId)) throw new Error('send failed');
        iot.sent.push({ deviceId, payload: String(message.data), expiryTimeUtc: message.expiryTimeUtc });
      },
      invokeDeviceMethod(deviceId, method, callback) {
        iot.methods.push({ deviceId, methodName: method.methodName });
        const d = iot.devices.get(deviceId);
        if (d?.connectionState === 'Connected') callback(null, { status: 200, payload: {} });
        else callback(new Error('device offline'));
      },
    };
  }
}

module.exports = { FakeIot, IotError };
