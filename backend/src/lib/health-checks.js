// Runs the health checks for GET /api/health and the traffic light on the admin page:
// Table Storage, IoT Hub and the heartbeats of the timers dispatch and cleanup.
// Error texts go to the log only; the result never contains them (/api/health is public).
const { table, registry } = require('./clients');
const { lastBeat } = require('./heartbeat');
const { isQuiet } = require('./rules');
const { timerCheck, overall, RESUME_GRACE } = require('./health');

const PROBE_DEVICE = 'health-probe';   // never exists: "not found" from IoT Hub means reachable and allowed

async function timed(fn) {
  const start = Date.now();
  try {
    await fn();
    return { status: 'ok', ms: Date.now() - start };
  } catch (err) {
    return { status: 'fail', ms: Date.now() - start, error: err };
  }
}

async function checkTables() {
  const state = await table('State');
  await state.getEntity('state', 'lastSent').catch((err) => {
    if (err.statusCode !== 404) throw err;   // an empty table is fine
  });
}

async function checkIotHub() {
  try {
    await registry.get(PROBE_DEVICE);
  } catch (err) {
    if (err.name !== 'DeviceNotFoundError') throw err;
  }
}

async function timer(name, now, paused) {
  try {
    return timerCheck(name, await lastBeat(name), now, paused);
  } catch (err) {
    return { status: 'fail', error: err };
  }
}

// summary: log a warning line when the overall state is not ok. The admin page asks every
// minute while it is open, so it passes false to keep the log quiet; failed checks are always logged.
async function runHealthChecks(context, { summary = true } = {}) {
  const now = Date.now();
  const dispatchPaused = isQuiet(new Date(now)) || isQuiet(new Date(now - RESUME_GRACE));
  const [tables, iothub, dispatch, cleanup] = await Promise.all([
    timed(checkTables),
    timed(checkIotHub),
    timer('dispatch', now, dispatchPaused),
    timer('cleanup', now, false),
  ]);
  const checks = { tables, iothub, dispatch, cleanup };
  for (const [name, check] of Object.entries(checks)) {
    if (check.error) {
      context.warn(`Health: ${name} failed: ${check.error.message}`);
      delete check.error;
    }
  }
  const status = overall(checks);
  if (summary && status !== 'ok') {
    const bad = Object.entries(checks).filter(([, c]) => c.status !== 'ok').map(([n]) => n);
    context.warn(`Health: ${status} (${bad.join(', ')})`);
  }
  return { status, time: new Date(now).toISOString(), checks };
}

module.exports = { runHealthChecks };
