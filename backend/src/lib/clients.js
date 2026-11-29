// Shared clients for Table Storage and IoT Hub.
// Authenticates with the Function App's managed identity (AZURE_CLIENT_ID), no keys.
const { DefaultAzureCredential } = require('@azure/identity');
const { TableClient } = require('@azure/data-tables');
const { Registry } = require('azure-iothub');

const credential = new DefaultAzureCredential();
const tableCache = new Map();

// Returns a TableClient and creates the table on first access
async function table(name) {
  if (!tableCache.has(name)) {
    const client = new TableClient(process.env.TABLE_ENDPOINT, name, credential);
    await client.createTable(); // no-op if it already exists
    tableCache.set(name, client);
  }
  return tableCache.get(name);
}

const registry = Registry.fromTokenCredential(process.env.IOTHUB_HOST, credential);

// Turn Table API errors with status 404 into null
async function getOrNull(tableClient, partitionKey, rowKey) {
  try {
    return await tableClient.getEntity(partitionKey, rowKey);
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

module.exports = { table, registry, getOrNull };
