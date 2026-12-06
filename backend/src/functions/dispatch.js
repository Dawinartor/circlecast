// Timer every minute: parked messages back, then the next message of every circle that is due.
// The logic is in lib/dispatcher.js (tested there). Once a minute is about 43,000 runs a month,
// well below the free grant. Don't rename the function: the quiet-hours runbook switches
// AzureWebJobs.dispatch.Disabled and the monitoring queries look for "dispatch".
const { app } = require('@azure/functions');
const { runDispatch } = require('../lib/dispatcher');

app.timer('dispatch', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => runDispatch(context),
});
