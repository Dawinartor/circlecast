// Rough worst case of IoT Hub messages a day (free tier: 8,000), checked when a moderator turns
// a channel up (Patch 76). Per pager and message 1 unit with TWIN_ONLY, else 2 (measured, Patch 62).
//   circle messages  every circle's daily limit x pagers that get them (own and reading along)
//                    (devices of other circles that may write there send on top, Patch 91)
//   secret messages  each arrives and changes once per cable (Patch 133): players x daily limit x
//                    pagers x (players + 1)
//   channels         active perDay x the circle's own pagers
//   base             a few units per pager and day (connect, twin, reports)
// Home Assistant linked to IoT Hub (Patch 80) counts like a pager: one nudge per message.
const { circleOf } = require('./circles');
const { MIN_PLAYERS, MAX_PLAYERS } = require('./vault');
const { CAN_WRITE, allMemberships, listenersFor, writersFor, writingIn } = require('./memberships');

const LIMIT = 8000;
const WARN = 7500;
const BASE_PER_PAGER = 5;

const isPager = (d) => (d.type || 'pager') === 'pager' || (d.type === 'ha' && d.iot === true);
const units = () => (process.env.TWIN_ONLY === 'true' ? 1 : 2);

// Messages per day to the pagers of a circle for secret messages if everybody sends all they may
function vaultUnits(circle, pagers, devices, memberships) {
  if (!circle.vaultAllowed) return 0;
  const players = writingIn(circle.id, devices, memberships).filter((d) => CAN_WRITE.includes(d.type || 'pager')).length;
  return players < MIN_PLAYERS || players > MAX_PLAYERS ? 0 : players * circle.vaultPerDay * pagers * (players + 1);
}

// circles: listCircles(); devices: Devices rows; grants: allGrants(). override: { circleId, channelId, perDay }
// memberships: allMemberships(), or how they would be with a new member (Patch 115)
async function estimateDaily({ circles, devices, grants, override, memberships } = {}) {
  memberships ??= await allMemberships();
  const pagers = devices.filter(isPager);
  const homePagers = (id) => pagers.filter((d) => circleOf(d) === id).length;
  const u = units();
  let total = pagers.length * BASE_PER_PAGER;
  for (const c of circles) {
    const listening = listenersFor(c, devices, memberships).filter(isPager).length;
    total += c.maxPerDay * (homePagers(c.id) + listening) * u * (1 + writersFor(c.id, devices, memberships).length);
    total += vaultUnits(c, homePagers(c.id) + listening, devices, memberships) * u;
  }
  for (const g of grants) {
    const circle = circles.find((c) => c.id === g.circleId);
    if (!circle?.channelsAllowed) continue;
    const perDay = override && override.circleId === g.circleId && override.channelId === g.channelId ? override.perDay : g.perDay;
    total += perDay * homePagers(g.circleId) * u;
  }
  return Math.round(total);
}

// Whether a change of the memberships could bring more than the free tier has. Only what makes it
// more counts: an app that reads along costs nothing. args: { circles, devices, grants }
async function tooMuch({ before, after, ...args }) {
  const estimate = await estimateDaily({ ...args, memberships: after });
  return estimate > LIMIT && estimate > await estimateDaily({ ...args, memberships: before });
}

module.exports = { LIMIT, WARN, estimateDaily, tooMuch };
