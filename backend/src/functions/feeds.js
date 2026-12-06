// Timer "feeds" (Patch 77): fetches the RSS/Atom channels every 30 minutes, not during the quiet
// hours (lib/feeds/index.js). POST /api/manage/feeds-run (function key) runs it right away, also
// in the quiet hours, e.g. for testing.
const { app } = require('@azure/functions');
const { runFeeds } = require('../lib/feeds');

app.timer('feeds', {
  schedule: '0 */30 * * * *',
  handler: async (timer, context) => {
    await runFeeds(context);
  },
});

app.http('manage-feeds-run', {
  methods: ['POST'],
  authLevel: 'function',
  route: 'manage/feeds-run',
  handler: async (request, context) => ({ jsonBody: { ok: true, ...(await runFeeds(context, { force: true })) } }),
});
