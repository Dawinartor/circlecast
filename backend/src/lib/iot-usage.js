// Own estimate of the IoT Hub units each circle causes, per UTC day (the free tier's 8,000 a day
// reset at 00:00 UTC). Counted where messages and twin updates for the pagers leave lib/delivery.js:
// cloud-to-device messages and twin updates, one unit per started 0.5 KB.
// Not counted: reconnects, twin reads and queries, direct methods and other twin updates (send
// page settings, OTA offers, cleanup). The real total stays the IoT Hub metric "Total number of
// messages used"; these rows show which circle the deliveries came from.
//
// Table Throttle, partition "iot", row "<YYYY-MM-DD>-<bucket>", field "units".
// bucket = a circle ID, or "system" for what belongs to no circle. The cleanup deletes old days.
const { odata } = require('@azure/data-tables');
const { table, getOrNull } = require('./clients');

const PARTITION = 'iot';
const SYSTEM = 'system';
const BLOCK_BYTES = 512;
const RETRIES = 3;

const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);
const unitsFor = (bytes) => Math.max(1, Math.ceil(bytes / BLOCK_BYTES));

// Adds units to a bucket. Never throws: counting must not break a delivery.
async function count(bucket, units, context) {
  if (!units) return;
  const rowKey = `${utcDay()}-${bucket || SYSTEM}`;
  try {
    const throttle = await table('Throttle');
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      const row = await getOrNull(throttle, PARTITION, rowKey);
      try {
        if (!row) await throttle.createEntity({ partitionKey: PARTITION, rowKey, units });
        else await throttle.updateEntity({ partitionKey: PARTITION, rowKey, units: (row.units ?? 0) + units }, 'Merge', { etag: row.etag });
        return;
      } catch (err) {
        if (err.statusCode !== 409 && err.statusCode !== 412) throw err;   // someone else counted meanwhile: read again
      }
    }
    throw new Error('too many concurrent updates');
  } catch (err) {
    context?.warn?.(`IoT usage for ${bucket} not counted: ${err.message}`);
  }
}

// Units per bucket for one UTC day: { "<bucket>": units }
async function usage(day = utcDay()) {
  const throttle = await table('Throttle');
  const result = {};
  const filter = odata`PartitionKey eq ${PARTITION} and RowKey ge ${`${day}-`} and RowKey lt ${`${day}.`}`;
  for await (const row of throttle.listEntities({ queryOptions: { filter } })) {
    result[row.rowKey.slice(day.length + 1)] = row.units ?? 0;
  }
  return result;
}

module.exports = { SYSTEM, PARTITION, utcDay, unitsFor, count, usage };
