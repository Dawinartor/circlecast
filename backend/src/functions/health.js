// GET /api/health  Is CircleCast up? Checks Table Storage, IoT Hub and the heartbeats of the
// timers dispatch and cleanup (lib/health-checks.js). Answers 200 for ok and degraded and 503
// for fail, so a check from outside (backend/scripts/smoke-test.mjs, the availability test in
// Application Insights) only needs the status code. Anonymous on purpose, for exactly those
// checks: the answer contains no device IDs, settings or error texts; details go to the log.
// The admin page shows the same checks as a traffic light (manage/overview).
const { app } = require('@azure/functions');
const { runHealthChecks } = require('../lib/health-checks');

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async (request, context) => {
    const result = await runHealthChecks(context);
    return {
      status: result.status === 'fail' ? 503 : 200,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      jsonBody: result,
    };
  },
});
