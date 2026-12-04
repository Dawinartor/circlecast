// Heartbeats of the timers: every run writes its time into the State table ("heartbeat-<name>").
// A timer that doesn't start at all throws no error, so GET /api/health checks how old the
// last beat is instead (see lib/health.js).
const { table, getOrNull } = require('./clients');

async function beat(name, context) {
  try {
    const state = await table('State');
    await state.upsertEntity({ partitionKey: 'state', rowKey: `heartbeat-${name}`, at: new Date().toISOString() }, 'Replace');
  } catch (err) {
    // A missing heartbeat must never break the timer itself
    context?.warn(`Heartbeat ${name} not written: ${err.message}`);
  }
}

// Time of the last beat in ms, or null if there was none yet
async function lastBeat(name) {
  const entry = await getOrNull(await table('State'), 'state', `heartbeat-${name}`);
  const ms = entry ? Date.parse(entry.at) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

module.exports = { beat, lastBeat };
