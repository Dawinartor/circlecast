// GET /api/health  Is CircleCast up? Checks Table Storage, IoT Hub and the heartbeats of the
// timers dispatch and cleanup (lib/heartbeat.js). Answers 200 for ok and degraded and 503 for
// fail, so a check from outside (backend/scripts/smoke-test.mjs, an availability test) only
// needs the status code. Anonymous on purpose, for exactly those checks: the answer contains
// no device IDs, settings or error texts; details go to the log.
const { app } = require('@azure/functions');
const { table, registry } = require('../lib/clients');
const { lastBeat } = require('../lib/heartbeat');
const { isQuiet } = require('../lib/rules');
const { timerCheck, overall, RESUME_GRACE } = require('../lib/health');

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

async function timer(name, paused) {
  try {
    return timerCheck(name, await lastBeat(name), Date.now(), paused);
  } catch (err) {
    return { status: 'fail', error: err };
  }
}

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async (request, context) => {
    const now = Date.now();
    const dispatchPaused = isQuiet(new Date(now)) || isQuiet(new Date(now - RESUME_GRACE));
    const [tables, iothub, dispatch, cleanup] = await Promise.all([
      timed(checkTables),
      timed(checkIotHub),
      timer('dispatch', dispatchPaused),
      timer('cleanup', false),
    ]);
    const checks = { tables, iothub, dispatch, cleanup };

    // Error texts only into the log, never into the public answer
    for (const [name, check] of Object.entries(checks)) {
      if (check.error) {
        context.warn(`Health: ${name} failed: ${check.error.message}`);
        delete check.error;
      }
    }
    const status = overall(checks);
    if (status !== 'ok') context.warn(`Health: ${status} (${Object.entries(checks).filter(([, c]) => c.status !== 'ok').map(([n]) => n).join(', ')})`);

    return {
      status: status === 'fail' ? 503 : 200,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      jsonBody: { status, time: new Date(now).toISOString(), checks },
    };
  },
});
