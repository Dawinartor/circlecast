// Gemeinsame Clients für Table Storage und IoT Hub.
// Anmeldung über die Managed Identity der Function App (AZURE_CLIENT_ID), keine Schlüssel.
const { DefaultAzureCredential } = require('@azure/identity');
const { TableClient } = require('@azure/data-tables');
const { Registry } = require('azure-iothub');

const credential = new DefaultAzureCredential();
const tableCache = new Map();

// Liefert einen TableClient und legt die Tabelle beim ersten Zugriff an
async function table(name) {
  if (!tableCache.has(name)) {
    const client = new TableClient(process.env.TABLE_ENDPOINT, name, credential);
    await client.createTable(); // existiert sie schon, passiert nichts
    tableCache.set(name, client);
  }
  return tableCache.get(name);
}

const registry = Registry.fromTokenCredential(process.env.IOTHUB_HOST, credential);

// Fehler der Table-API mit Status 404 in null verwandeln
async function getOrNull(tableClient, partitionKey, rowKey) {
  try {
    return await tableClient.getEntity(partitionKey, rowKey);
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}

module.exports = { table, registry, getOrNull };
