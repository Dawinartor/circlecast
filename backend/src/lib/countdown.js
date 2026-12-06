// Countdown in the standby (Patch 74): the moderator sets a label and a date per circle
// (Circles.countdownLabel / countdownDate, lib/circles.js). The circle's own pagers get it as
// desired property "countdown" { label, date } (empty strings = none) and count the days
// themselves; the app reads it from /api/status. Only for the home circle, not for listeners.
// The twin is only written when it changes: when the moderator saves another countdown, when a
// pager is paired (functions/claim.js) or moved to another circle (lib/operator.js).
const CircleLayout = require('../web/shared/circle-layout');
const { table, registry } = require('./clients');
const { circleOf } = require('./circles');
const { mapLimit } = require('./concurrency');

const PARALLEL = 10;

// The desired property for the pagers: both strings, or both empty
const twinValue = (circle) => ({ label: circle?.countdownLabel || '', date: circle?.countdownDate || '' });

// For the send page and the app: { label, date, days } while it hasn't passed, else null
function countdownOf(circle, now = new Date()) {
  if (!circle?.countdownLabel || !circle?.countdownDate) return null;
  const days = CircleLayout.daysUntil(circle.countdownDate, now);
  return days === null || days < 0 ? null : { label: circle.countdownLabel, date: circle.countdownDate, days };
}

// Writes the circle's countdown into the twin of each of its pagers. Never throws; returns how many.
async function pushCountdown(circle, context) {
  const pagers = [];
  for await (const d of (await table('Devices')).listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    if ((d.type || 'pager') === 'pager' && circleOf(d) === circle.id) pagers.push(d.rowKey);
  }
  const countdown = twinValue(circle);
  let written = 0;
  await mapLimit(pagers, PARALLEL, async (deviceId) => {
    try {
      await registry.updateTwin(deviceId, { properties: { desired: { countdown } } }, '*');
      written++;
    } catch (err) {
      context?.warn?.(`Countdown for ${deviceId} not set: ${err.message}`);
    }
  });
  return written;
}

module.exports = { twinValue, countdownOf, pushCountdown };
