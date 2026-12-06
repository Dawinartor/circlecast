// Shared clients for Table Storage and IoT Hub.
// Authenticates with the Function App's managed identity (AZURE_CLIENT_ID), no keys.
// One credential for everything: it caches its token, so every client below shares it.
//
// Tests (NODE_ENV=test) swap in in-memory fakes with setClientsForTests (backend/test/fakes).
const { DefaultAzureCredential } = require('@azure/identity');
const { TableClient } = require('@azure/data-tables');
const { Registry, Client } = require('azure-iothub');

let credential = null;
const azureCredential = () => (credential ??= new DefaultAzureCredential());

const tableCache = new Map();
let overrides = null;   // { table(name), registry, iotClient() } in tests

// Returns a TableClient and creates the table on first access
async function table(name) {
  if (overrides?.table) return overrides.table(name);
  if (!tableCache.has(name)) {
    const client = new TableClient(process.env.TABLE_ENDPOINT, name, azureCredential());
    await client.createTable(); // no-op if it already exists
    tableCache.set(name, client);
  }
  return tableCache.get(name);
}

// IoT Hub registry (devices, twins, queries). Created on first use; the proxy lets the
// modules keep "const { registry } = require('./clients')" while tests replace it.
let realRegistry = null;
const currentRegistry = () => overrides?.registry
  ?? (realRegistry ??= Registry.fromTokenCredential(process.env.IOTHUB_HOST, azureCredential()));
const registry = new Proxy({}, {
  get(_, prop) {
    const r = currentRegistry();
    const value = r[prop];
    return typeof value === 'function' ? value.bind(r) : value;
  },
});

// IoT Hub service client for cloud-to-device messages and direct methods (open/close per use)
function iotClient() {
  if (overrides?.iotClient) return overrides.iotClient();
  return Client.fromTokenCredential(process.env.IOTHUB_HOST, azureCredential());
}

// Only for tests: in-memory tables and IoT Hub (backend/test/fakes)
function setClientsForTests(fakes) {
  if (process.env.NODE_ENV !== 'test') throw new Error('setClientsForTests is only for tests');
  overrides = fakes;
  tableCache.clear();
}

// Turn Table API errors with status 404 into null
async function getOrNull(tableClient, partitionKey, rowKey) {
  try {
    return await tableClient.getEntity(partitionKey, rowKey);
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

// Deletes every row the filter matches. Lists the keys first and deletes afterwards, so deleting
// doesn't disturb the paging.
// Returns how many there were. Used by the daily cleanup and the reset on the admin page.
async function deleteWhere(tableName, filter) {
  const client = await table(tableName);
  const keys = [];
  for await (const e of client.listEntities({ queryOptions: { filter, select: ['PartitionKey', 'RowKey'] } })) {
    keys.push([e.partitionKey, e.rowKey]);
  }
  for (const [pk, rk] of keys) {
    try {
      await client.deleteEntity(pk, rk);
    } catch (err) {
      if (err.statusCode !== 404) throw err;
    }
  }
  return keys.length;
}

module.exports = { table, registry, iotClient, azureCredential, getOrNull, deleteWhere, setClientsForTests };
