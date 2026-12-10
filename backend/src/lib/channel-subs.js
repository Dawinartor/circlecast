// Which channels a device gets (Patch 78). The operator allows channels for a circle, its
// moderator runs them (lib/channels.js, Patch 78b), and every device of the circle decides itself:
// subscribed or not (nothing until it subscribes), and whether the channel is important.
// An important channel counts like the circle's own messages on the display (rank 2, 30 minutes
// protection), an unimportant one gives way (rank 1, lib/priority.js).
// Devices.channelSubs: JSON { "<channelId>": { important: bool } }, only subscribed channels.
// A channel the moderator turns off keeps its entry: once it is back, the old choice applies.

function subsOf(device) {
  try {
    const raw = device?.channelSubs ? JSON.parse(device.channelSubs) : null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).map(([id, v]) => [id, { important: Boolean(v && v.important) }]));
  } catch {
    return {};
  }
}

const isSubscribed = (device, channelId) => Boolean(channelId) && Object.hasOwn(subsOf(device), String(channelId));
const isImportant = (device, channelId) => Boolean(subsOf(device)[String(channelId)]?.important);

// The device's subscriptions with one channel changed: { subscribed, important } (important only
// counts while subscribed). Returns the new object.
function withChoice(subs, channelId, { subscribed, important }) {
  const next = { ...subs };
  if (subscribed) next[String(channelId)] = { important: Boolean(important) };
  else delete next[String(channelId)];
  return next;
}

module.exports = { subsOf, isSubscribed, isImportant, withChoice };
